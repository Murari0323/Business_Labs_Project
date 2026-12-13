import asyncio
import hashlib
import uuid
from typing import Optional
import httpx

from app.config import settings
from app.db import KnowledgeDB, utc_now_iso
from ingestion.parser import parse_article_html
from ingestion.sitemap import SitemapEntry, fetch_sitemap
from multimodal.vision import describe_article_image
from retrieval.chunker import chunk_article
from retrieval.embeddings import encode_texts, serialize_vector


def _url_id(url: str) -> str:
    return hashlib.sha256(url.encode("utf-8")).hexdigest()[:24]


async def _fetch_with_retries(
    client: httpx.AsyncClient,
    url: str,
    max_retries: int,
) -> str:
    delay = 1.0
    for attempt in range(1, max_retries + 1):
        try:
            resp = await client.get(url)
            if resp.status_code in {404, 410}:
                resp.raise_for_status()
            if resp.status_code >= 500 or resp.status_code == 429:
                raise httpx.HTTPStatusError("Transient error", request=resp.request, response=resp)
            resp.raise_for_status()
            return resp.content.decode("utf-8", errors="replace")
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code in {400, 401, 403, 404, 410} or attempt == max_retries:
                raise
        except httpx.RequestError:
            if attempt == max_retries:
                raise
        await asyncio.sleep(delay)
        delay *= 2.0
    raise RuntimeError(f"Exhausted retries for {url}")


async def run_ingestion_job(
    db: KnowledgeDB,
    max_pages: Optional[int] = None,
    process_images: bool = True,
    force_reprocess: bool = False,
    sitemap_url: Optional[str] = None,
) -> str:
    """Run a polite, resumable, incremental ingestion job from the configured or custom sitemap."""
    job_id = f"job_{uuid.uuid4().hex[:12]}"
    started_at = utc_now_iso()
    with db.connect() as conn:
        conn.execute(
            "INSERT INTO ingestion_jobs (job_id, status, started_at) VALUES (?, 'running', ?)",
            (job_id, started_at),
        )

    added = updated = unchanged = removed = failed = 0
    try:
        target_sitemap = (sitemap_url or settings.sitemap_url).strip()
        entries: list[SitemapEntry] = await fetch_sitemap(
            target_sitemap,
            timeout=settings.request_timeout_seconds,
        )
        # Filter to solution articles when possible, otherwise keep all
        article_entries = [e for e in entries if "/articles/" in e.url] or entries
        total_sitemap_urls = len(article_entries)

        if max_pages is not None:
            article_entries = article_entries[:max_pages]

        sitemap_url_set = {e.url for e in entries}
        with db.connect() as conn:
            existing_rows = conn.execute("SELECT id, url, last_modified, content_hash, crawl_status, status FROM articles").fetchall()
        existing_by_url = {row["url"]: dict(row) for row in existing_rows}

        # Deactivate removed articles (only when running full sitemap without max_pages cap)
        if max_pages is None:
            for url, row in existing_by_url.items():
                if url not in sitemap_url_set and row["status"] == "active":
                    db.deactivate_article(row["id"])
                    removed += 1

        semaphore = asyncio.Semaphore(settings.crawl_concurrency)
        async with httpx.AsyncClient(
            timeout=settings.request_timeout_seconds,
            follow_redirects=True,
            headers={"User-Agent": "BusinessLabs-KnowledgeBrain/1.0 (polite-crawler)"},
        ) as client:

            async def process_entry(entry: SitemapEntry) -> str:
                nonlocal added, updated, unchanged, failed
                async with semaphore:
                    await asyncio.sleep(settings.crawl_delay_seconds)
                    existing = existing_by_url.get(entry.url)
                    if (
                        existing
                        and not force_reprocess
                        and existing["crawl_status"] == "done"
                        and existing["status"] == "active"
                        and entry.last_modified
                        and existing["last_modified"] == entry.last_modified
                    ):
                        unchanged += 1
                        return "unchanged"

                    art_id = existing["id"] if existing else _url_id(entry.url)
                    try:
                        html = await _fetch_with_retries(client, entry.url, settings.crawl_max_retries)
                        parsed = parse_article_html(entry.url, html)

                        if (
                            existing
                            and not force_reprocess
                            and existing["crawl_status"] == "done"
                            and existing["status"] == "active"
                            and existing["content_hash"] == parsed.content_hash
                        ):
                            with db.connect() as conn:
                                conn.execute(
                                    "UPDATE articles SET last_modified = ?, updated_at = ? WHERE id = ?",
                                    (entry.last_modified, utc_now_iso(), art_id),
                                )
                            unchanged += 1
                            return "unchanged"

                        is_new = existing is None
                        version = 1 if is_new else int(existing.get("version", 1)) + 1
                        now = utc_now_iso()
                        with db.connect() as conn:
                            conn.execute(
                                """
                                INSERT INTO articles (id, url, title, category, folder, last_modified, content_hash, body_markdown, raw_text, status, crawl_status, attempts, last_error, version, updated_at)
                                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 'done', 1, '', ?, ?)
                                ON CONFLICT(url) DO UPDATE SET
                                    title=excluded.title,
                                    category=excluded.category,
                                    folder=excluded.folder,
                                    last_modified=excluded.last_modified,
                                    content_hash=excluded.content_hash,
                                    body_markdown=excluded.body_markdown,
                                    raw_text=excluded.raw_text,
                                    status='active',
                                    crawl_status='done',
                                    attempts=articles.attempts + 1,
                                    last_error='',
                                    version=excluded.version,
                                    updated_at=excluded.updated_at
                                """,
                                (
                                    art_id,
                                    parsed.url,
                                    parsed.title,
                                    parsed.category,
                                    parsed.folder,
                                    entry.last_modified,
                                    parsed.content_hash,
                                    parsed.body_markdown,
                                    parsed.raw_text,
                                    version,
                                    now,
                                ),
                            )

                        # Process screenshots / images
                        image_descriptions: dict[str, str] = {}
                        if process_images and parsed.images:
                            with db.connect() as conn:
                                conn.execute("DELETE FROM article_images WHERE article_id = ?", (art_id,))
                            for img in parsed.images[:8]:
                                img_id = _url_id(f"{art_id}:{img.image_url}")
                                desc, conf_note, local_path = await describe_article_image(
                                    client=client,
                                    image_url=img.image_url,
                                    article_title=parsed.title,
                                    nearby_text=img.nearby_text,
                                    alt_text=img.alt_text,
                                )
                                image_descriptions[img.image_url] = desc
                                with db.connect() as conn:
                                    conn.execute(
                                        """
                                        INSERT INTO article_images (id, article_id, image_url, local_path, alt_text, nearby_text, vision_description, confidence_note, status, updated_at)
                                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'done', ?)
                                        """,
                                        (
                                            img_id,
                                            art_id,
                                            img.image_url,
                                            local_path,
                                            img.alt_text,
                                            img.nearby_text,
                                            desc,
                                            conf_note,
                                            utc_now_iso(),
                                        ),
                                    )

                        # Chunk & embed
                        chunks = chunk_article(
                            article_id=art_id,
                            title=parsed.title,
                            url=parsed.url,
                            body_markdown=parsed.body_markdown,
                            image_descriptions=image_descriptions,
                            max_chars=settings.chunk_max_chars,
                            overlap_chars=settings.chunk_overlap_chars,
                        )
                        if chunks:
                            vectors = encode_texts([c["content"] for c in chunks])
                            for c, vec in zip(chunks, vectors):
                                c["embedding_blob"] = serialize_vector(vec)
                        db.upsert_article_chunks(art_id, parsed.title, chunks)

                        if is_new:
                            added += 1
                            return "added"
                        else:
                            updated += 1
                            return "updated"
                    except Exception as exc:
                        failed += 1
                        with db.connect() as conn:
                            conn.execute(
                                """
                                INSERT INTO articles (id, url, title, last_modified, status, crawl_status, attempts, last_error, updated_at)
                                VALUES (?, ?, ?, ?, 'active', 'failed', 1, ?, ?)
                                ON CONFLICT(url) DO UPDATE SET
                                    crawl_status='failed',
                                    attempts=articles.attempts + 1,
                                    last_error=excluded.last_error,
                                    updated_at=excluded.updated_at
                                """,
                                (art_id, entry.url, entry.url, entry.last_modified, str(exc)[:500], utc_now_iso()),
                            )
                        return "failed"

            await asyncio.gather(*(process_entry(e) for e in article_entries))

        with db.connect() as conn:
            conn.execute(
                """
                UPDATE ingestion_jobs
                SET status = 'completed', finished_at = ?, total_sitemap_urls = ?,
                    added = ?, updated = ?, unchanged = ?, removed = ?, failed = ?
                WHERE job_id = ?
                """,
                (utc_now_iso(), total_sitemap_urls, added, updated, unchanged, removed, failed, job_id),
            )
    except Exception as exc:
        with db.connect() as conn:
            conn.execute(
                "UPDATE ingestion_jobs SET status = 'failed', finished_at = ?, error = ? WHERE job_id = ?",
                (utc_now_iso(), str(exc)[:500], job_id),
            )
        raise
    return job_id

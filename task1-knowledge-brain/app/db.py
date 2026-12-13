import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator, Optional

from app.config import settings


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class KnowledgeDB:
    """SQLite + FTS5 persistence for articles, chunks, images, jobs, escalations, and audit logs."""

    def __init__(self, db_path: Optional[str] = None) -> None:
        self.db_path = Path(db_path or settings.task1_db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(str(self.db_path), timeout=30.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA foreign_keys=ON;")
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def _init_schema(self) -> None:
        with self.connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS ingestion_jobs (
                    job_id TEXT PRIMARY KEY,
                    status TEXT NOT NULL,
                    started_at TEXT NOT NULL,
                    finished_at TEXT,
                    total_sitemap_urls INTEGER DEFAULT 0,
                    added INTEGER DEFAULT 0,
                    updated INTEGER DEFAULT 0,
                    unchanged INTEGER DEFAULT 0,
                    removed INTEGER DEFAULT 0,
                    failed INTEGER DEFAULT 0,
                    error TEXT
                );

                CREATE TABLE IF NOT EXISTS articles (
                    id TEXT PRIMARY KEY,
                    url TEXT UNIQUE NOT NULL,
                    title TEXT NOT NULL DEFAULT '',
                    category TEXT NOT NULL DEFAULT '',
                    folder TEXT NOT NULL DEFAULT '',
                    last_modified TEXT DEFAULT '',
                    content_hash TEXT DEFAULT '',
                    body_markdown TEXT NOT NULL DEFAULT '',
                    raw_text TEXT NOT NULL DEFAULT '',
                    status TEXT NOT NULL DEFAULT 'active',
                    crawl_status TEXT NOT NULL DEFAULT 'pending',
                    attempts INTEGER NOT NULL DEFAULT 0,
                    last_error TEXT DEFAULT '',
                    version INTEGER NOT NULL DEFAULT 1,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS article_images (
                    id TEXT PRIMARY KEY,
                    article_id TEXT NOT NULL,
                    image_url TEXT NOT NULL,
                    local_path TEXT DEFAULT '',
                    alt_text TEXT DEFAULT '',
                    nearby_text TEXT DEFAULT '',
                    vision_description TEXT DEFAULT '',
                    confidence_note TEXT DEFAULT '',
                    status TEXT NOT NULL DEFAULT 'pending',
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY (article_id) REFERENCES articles(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS chunks (
                    id TEXT PRIMARY KEY,
                    article_id TEXT NOT NULL,
                    chunk_index INTEGER NOT NULL,
                    heading TEXT NOT NULL DEFAULT '',
                    content TEXT NOT NULL,
                    image_refs_json TEXT NOT NULL DEFAULT '[]',
                    embedding_blob BLOB,
                    token_count INTEGER NOT NULL DEFAULT 0,
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY (article_id) REFERENCES articles(id) ON DELETE CASCADE
                );

                CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
                    chunk_id UNINDEXED,
                    article_id UNINDEXED,
                    title,
                    heading,
                    content
                );

                CREATE TABLE IF NOT EXISTS escalations (
                    id TEXT PRIMARY KEY,
                    question TEXT NOT NULL,
                    context_json TEXT NOT NULL DEFAULT '{}',
                    reason TEXT NOT NULL DEFAULT 'insufficient_evidence',
                    status TEXT NOT NULL DEFAULT 'open',
                    expert_answer TEXT,
                    supporting_urls_json TEXT NOT NULL DEFAULT '[]',
                    reviewer TEXT,
                    expires_at TEXT,
                    created_at TEXT NOT NULL,
                    resolved_at TEXT
                );

                CREATE TABLE IF NOT EXISTS audit_logs (
                    id TEXT PRIMARY KEY,
                    request_id TEXT NOT NULL,
                    endpoint TEXT NOT NULL,
                    caller TEXT DEFAULT '',
                    model TEXT DEFAULT '',
                    latency_ms INTEGER DEFAULT 0,
                    input_tokens INTEGER DEFAULT 0,
                    output_tokens INTEGER DEFAULT 0,
                    cost_usd REAL DEFAULT 0.0,
                    status TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                """
            )

    def get_counts(self) -> dict[str, int]:
        with self.connect() as conn:
            active_articles = conn.execute(
                "SELECT COUNT(*) FROM articles WHERE status = 'active' AND crawl_status = 'done'"
            ).fetchone()[0]
            total_chunks = conn.execute(
                "SELECT COUNT(*) FROM chunks c JOIN articles a ON c.article_id = a.id WHERE a.status = 'active'"
            ).fetchone()[0]
            total_images = conn.execute(
                "SELECT COUNT(*) FROM article_images i JOIN articles a ON i.article_id = a.id WHERE a.status = 'active'"
            ).fetchone()[0]
            open_escalations = conn.execute(
                "SELECT COUNT(*) FROM escalations WHERE status = 'open'"
            ).fetchone()[0]
        return {
            "active_articles": int(active_articles),
            "total_chunks": int(total_chunks),
            "total_images": int(total_images),
            "open_escalations": int(open_escalations),
        }

    def upsert_article_chunks(
        self,
        article_id: str,
        title: str,
        chunks_data: list[dict],
    ) -> None:
        """Replace chunks and FTS index entries for an article atomically."""
        now = utc_now_iso()
        with self.connect() as conn:
            conn.execute("DELETE FROM chunks WHERE article_id = ?", (article_id,))
            conn.execute("DELETE FROM chunks_fts WHERE article_id = ?", (article_id,))
            for ch in chunks_data:
                conn.execute(
                    """
                    INSERT INTO chunks (id, article_id, chunk_index, heading, content, image_refs_json, embedding_blob, token_count, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        ch["id"],
                        article_id,
                        ch["chunk_index"],
                        ch["heading"],
                        ch["content"],
                        json.dumps(ch.get("image_refs", [])),
                        ch.get("embedding_blob"),
                        ch.get("token_count", len(ch["content"]) // 4),
                        now,
                    ),
                )
                conn.execute(
                    "INSERT INTO chunks_fts (chunk_id, article_id, title, heading, content) VALUES (?, ?, ?, ?, ?)",
                    (ch["id"], article_id, title, ch["heading"], ch["content"]),
                )

    def deactivate_article(self, article_id: str) -> None:
        now = utc_now_iso()
        with self.connect() as conn:
            conn.execute(
                "UPDATE articles SET status = 'removed', updated_at = ? WHERE id = ?",
                (now, article_id),
            )
            conn.execute("DELETE FROM chunks WHERE article_id = ?", (article_id,))
            conn.execute("DELETE FROM chunks_fts WHERE article_id = ?", (article_id,))

    def log_audit(
        self,
        log_id: str,
        request_id: str,
        endpoint: str,
        caller: str,
        model: str,
        latency_ms: int,
        input_tokens: int,
        output_tokens: int,
        cost_usd: float,
        status: str,
    ) -> None:
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO audit_logs (id, request_id, endpoint, caller, model, latency_ms, input_tokens, output_tokens, cost_usd, status, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    log_id,
                    request_id,
                    endpoint,
                    caller,
                    model,
                    latency_ms,
                    input_tokens,
                    output_tokens,
                    cost_usd,
                    status,
                    utc_now_iso(),
                ),
            )

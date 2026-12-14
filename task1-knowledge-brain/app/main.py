import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import uuid
from apscheduler.schedulers.asyncio import AsyncIOScheduler
from fastapi import BackgroundTasks, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings
from app.db import KnowledgeDB, utc_now_iso
from app.llm import resolve_provider
from app.models import (
    EscalationCreateRequest,
    EscalationRecord,
    EscalationResolveRequest,
    HealthResponse,
    IngestionRunRequest,
    IngestionStatusResponse,
    QueryRequest,
    QueryResponse,
)
from app.rag import answer_question
from ingestion.crawler import run_ingestion_job
from pydantic import BaseModel, Field
from retrieval.chunker import chunk_article
from retrieval.embeddings import encode_texts, serialize_vector
import hashlib


db = KnowledgeDB()
scheduler = AsyncIOScheduler()
_active_ingestion_task: asyncio.Task | None = None


async def _daily_sync_job() -> None:
    await run_ingestion_job(db=db, max_pages=None, process_images=True, force_reprocess=False)


def _seed_if_empty() -> None:
    """Auto-seed core Brilliant Directories articles on cold start (e.g., ephemeral cloud disk)."""
    counts = db.get_counts()
    if counts["active_articles"] > 0:
        return
    seed_path = Path(__file__).resolve().parents[1] / "data" / "seed_articles.json"
    if not seed_path.exists():
        return
    items = json.loads(seed_path.read_text(encoding="utf-8"))
    now = utc_now_iso()
    for item in items:
        art_id = hashlib.sha256(item["url"].encode("utf-8")).hexdigest()[:24]
        content_hash = hashlib.sha256(f"{item['title']}\n{item['content']}".encode("utf-8")).hexdigest()
        with db.connect() as conn:
            conn.execute(
                """
                INSERT OR IGNORE INTO articles (id, url, title, category, folder, last_modified, content_hash, body_markdown, raw_text, status, crawl_status, attempts, last_error, version, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 'done', 1, '', 1, ?)
                """,
                (
                    art_id,
                    item["url"],
                    item["title"],
                    item.get("category", ""),
                    item.get("folder", ""),
                    now,
                    content_hash,
                    item["content"],
                    item["content"],
                    now,
                ),
            )
        chunks = chunk_article(art_id, item["title"], item["url"], item["content"])
        if chunks:
            vecs = encode_texts([c["content"] for c in chunks])
            for c, v in zip(chunks, vecs):
                c["embedding_blob"] = serialize_vector(v)
        db.upsert_article_chunks(art_id, item["title"], chunks)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Pre-warm local embedding model and ensure baseline articles exist on ephemeral cloud storage
    try:
        encode_texts(["warmup"])
        _seed_if_empty()
    except Exception:
        pass
    scheduler.add_job(_daily_sync_job, "interval", hours=24, id="daily_sitemap_sync", replace_existing=True)
    scheduler.start()
    try:
        yield
    finally:
        scheduler.shutdown(wait=False)


app = FastAPI(
    title="AI Tech Consultant — Task 1: Knowledge Brain API",
    version="1.0.0",
    description="Shared RAG, multimodal screenshot indexing, daily sitemap sync, and human escalation API.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health", response_model=HealthResponse)
async def health() -> HealthResponse:
    counts = db.get_counts()
    provider, _ = resolve_provider()
    api_ok = provider != "none"
    return HealthResponse(
        status="ok",
        active_articles=counts["active_articles"],
        total_chunks=counts["total_chunks"],
        open_escalations=counts["open_escalations"],
        anthropic_configured=api_ok,
    )


@app.post("/query", response_model=QueryResponse)
async def query_knowledge(req: QueryRequest) -> QueryResponse:
    return await answer_question(db, req)


@app.post("/ingestion/run")
async def start_ingestion(req: IngestionRunRequest, background_tasks: BackgroundTasks) -> dict:
    global _active_ingestion_task
    if _active_ingestion_task and not _active_ingestion_task.done():
        return {"status": "already_running", "message": "An ingestion job is already in progress."}

    async def _runner() -> None:
        await run_ingestion_job(
            db=db,
            max_pages=req.max_pages,
            process_images=req.process_images,
            force_reprocess=req.force_reprocess,
            sitemap_url=req.sitemap_url,
        )

    _active_ingestion_task = asyncio.create_task(_runner())
    return {"status": "started", "max_pages": req.max_pages, "process_images": req.process_images}


@app.get("/ingestion/status", response_model=IngestionStatusResponse)
async def ingestion_status() -> IngestionStatusResponse:
    counts = db.get_counts()
    with db.connect() as conn:
        row = conn.execute(
            "SELECT * FROM ingestion_jobs ORDER BY started_at DESC LIMIT 1"
        ).fetchone()
    if not row:
        return IngestionStatusResponse(
            status="idle",
            active_articles=counts["active_articles"],
            total_chunks=counts["total_chunks"],
            total_images=counts["total_images"],
        )
    return IngestionStatusResponse(
        job_id=row["job_id"],
        status=row["status"],
        started_at=row["started_at"],
        finished_at=row["finished_at"],
        total_sitemap_urls=row["total_sitemap_urls"],
        added=row["added"],
        updated=row["updated"],
        unchanged=row["unchanged"],
        removed=row["removed"],
        failed=row["failed"],
        active_articles=counts["active_articles"],
        total_chunks=counts["total_chunks"],
        total_images=counts["total_images"],
        error=row["error"],
    )


@app.get("/articles")
async def list_articles(limit: int = 50, status: str = "active") -> dict:
    with db.connect() as conn:
        rows = conn.execute(
            """
            SELECT id, url, title, category, folder, status, crawl_status, version, updated_at
            FROM articles
            WHERE status = ?
            ORDER BY updated_at DESC
            LIMIT ?
            """,
            (status, min(limit, 500)),
        ).fetchall()
    return {"articles": [dict(r) for r in rows]}


class CustomArticleRequest(BaseModel):
    title: str = Field(..., min_length=3, max_length=200)
    category: str = Field(default="Custom Policy")
    folder: str = Field(default="Internal Docs")
    url: str = Field(default="")
    content: str = Field(..., min_length=20)


@app.post("/articles/custom")
async def add_custom_article(req: CustomArticleRequest) -> dict:
    """Add a custom policy or internal knowledge document directly into the Knowledge Brain."""
    slug = hashlib.sha256(req.title.lower().encode("utf-8")).hexdigest()[:16]
    art_id = f"custom_{slug}"
    url = req.url.strip() or f"internal://knowledge/{art_id}"
    content_hash = hashlib.sha256(f"{req.title}\n{req.content}".encode("utf-8")).hexdigest()
    now = utc_now_iso()

    with db.connect() as conn:
        conn.execute(
            """
            INSERT INTO articles (id, url, title, category, folder, last_modified, content_hash, body_markdown, raw_text, status, crawl_status, attempts, last_error, version, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 'done', 1, '', 1, ?)
            ON CONFLICT(url) DO UPDATE SET
                title=excluded.title,
                category=excluded.category,
                folder=excluded.folder,
                content_hash=excluded.content_hash,
                body_markdown=excluded.body_markdown,
                raw_text=excluded.raw_text,
                status='active',
                crawl_status='done',
                version=articles.version + 1,
                updated_at=excluded.updated_at
            """,
            (art_id, url, req.title, req.category, req.folder, now, content_hash, req.content, req.content, now),
        )

    chunks = chunk_article(art_id, req.title, url, req.content)
    if chunks:
        vecs = encode_texts([c["content"] for c in chunks])
        for c, v in zip(chunks, vecs):
            c["embedding_blob"] = serialize_vector(v)
    db.upsert_article_chunks(art_id, req.title, chunks)
    return {"id": art_id, "title": req.title, "url": url, "chunks_indexed": len(chunks)}


@app.post("/escalations", response_model=EscalationRecord)
async def create_escalation(req: EscalationCreateRequest) -> EscalationRecord:
    esc_id = f"esc_{uuid.uuid4().hex[:10]}"
    now = utc_now_iso()
    with db.connect() as conn:
        conn.execute(
            """
            INSERT INTO escalations (id, question, context_json, reason, status, created_at)
            VALUES (?, ?, ?, ?, 'open', ?)
            """,
            (esc_id, req.question, json.dumps(req.context), req.reason, now),
        )
    return EscalationRecord(
        id=esc_id,
        question=req.question,
        reason=req.reason,
        status="open",
        created_at=now,
    )


@app.get("/escalations")
async def list_escalations(status: str | None = None) -> dict:
    with db.connect() as conn:
        if status:
            rows = conn.execute(
                "SELECT * FROM escalations WHERE status = ? ORDER BY created_at DESC",
                (status,),
            ).fetchall()
        else:
            rows = conn.execute("SELECT * FROM escalations ORDER BY created_at DESC").fetchall()
    items = []
    for r in rows:
        items.append(
            EscalationRecord(
                id=r["id"],
                question=r["question"],
                reason=r["reason"],
                status=r["status"],
                expert_answer=r["expert_answer"],
                supporting_urls=json.loads(r["supporting_urls_json"] or "[]"),
                reviewer=r["reviewer"],
                expires_at=r["expires_at"],
                created_at=r["created_at"],
                resolved_at=r["resolved_at"],
            ).model_dump()
        )
    return {"escalations": items}


@app.post("/escalations/{esc_id}/resolve", response_model=EscalationRecord)
async def resolve_escalation(esc_id: str, req: EscalationResolveRequest) -> EscalationRecord:
    now = datetime.now(timezone.utc)
    expires_at = (now + timedelta(days=req.expires_days)).isoformat() if req.expires_days else None
    with db.connect() as conn:
        row = conn.execute("SELECT * FROM escalations WHERE id = ?", (esc_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Escalation not found")
        conn.execute(
            """
            UPDATE escalations
            SET status = 'resolved', expert_answer = ?, supporting_urls_json = ?,
                reviewer = ?, expires_at = ?, resolved_at = ?
            WHERE id = ?
            """,
            (
                req.expert_answer,
                json.dumps(req.supporting_urls),
                req.reviewer,
                expires_at,
                now.isoformat(),
                esc_id,
            ),
        )
        updated = conn.execute("SELECT * FROM escalations WHERE id = ?", (esc_id,)).fetchone()
    return EscalationRecord(
        id=updated["id"],
        question=updated["question"],
        reason=updated["reason"],
        status=updated["status"],
        expert_answer=updated["expert_answer"],
        supporting_urls=json.loads(updated["supporting_urls_json"] or "[]"),
        reviewer=updated["reviewer"],
        expires_at=updated["expires_at"],
        created_at=updated["created_at"],
        resolved_at=updated["resolved_at"],
    )


@app.get("/hierarchy")
async def get_hierarchy() -> dict:
    """Return the 3-level Help Center hierarchy: Category -> Folder -> Articles."""
    with db.connect() as conn:
        rows = conn.execute(
            """
            SELECT id, title, url, category, folder
            FROM articles
            WHERE status = 'active' AND crawl_status = 'done'
            ORDER BY category, folder, title
            """
        ).fetchall()
    tree: dict[str, dict[str, list[dict]]] = {}
    for r in rows:
        cat = (r["category"] or "General").replace("Â»", "»")
        fld = (r["folder"] or "Uncategorized").replace("Â»", "»")
        tree.setdefault(cat, {}).setdefault(fld, []).append(
            {"id": r["id"], "title": r["title"].replace("Â»", "»"), "url": r["url"]}
        )
    return {"categories": tree, "total_categories": len(tree)}


@app.post("/mcp")
async def mcp_jsonrpc(payload: dict) -> dict:
    """MCP-compatible JSON-RPC 2.0 tool endpoint (tools/list and tools/call)."""
    req_id = payload.get("id", 1)
    method = payload.get("method", "")
    params = payload.get("params") or {}

    if method == "tools/list":
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "tools": [
                    {
                        "name": "query_knowledge_brain",
                        "description": "Search the Knowledge Brain (text + screenshots) and return a grounded answer with citations.",
                        "inputSchema": {
                            "type": "object",
                            "properties": {
                                "question": {"type": "string"},
                                "top_k": {"type": "integer", "default": 6},
                            },
                            "required": ["question"],
                        },
                    },
                    {
                        "name": "list_hierarchy",
                        "description": "List the 3-level Category -> Folder -> Article help center hierarchy.",
                        "inputSchema": {"type": "object", "properties": {}},
                    },
                ]
            },
        }

    if method == "tools/call":
        name = params.get("name")
        args = params.get("arguments") or {}
        if name == "query_knowledge_brain":
            q_req = QueryRequest(
                question=str(args.get("question", "")),
                top_k=int(args.get("top_k", 6)),
                caller="mcp-client",
            )
            res = await answer_question(db, q_req)
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {"content": [{"type": "text", "text": res.model_dump_json()}]},
            }
        if name == "list_hierarchy":
            h = await get_hierarchy()
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {"content": [{"type": "text", "text": json.dumps(h)}]},
            }
        return {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32601, "message": f"Unknown tool: {name}"}}

    return {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32601, "message": f"Unsupported method: {method}"}}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("app.main:app", host="0.0.0.0", port=settings.task1_port, reload=False)

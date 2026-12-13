import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi.testclient import TestClient
import pytest

from app.db import KnowledgeDB, utc_now_iso
from app.main import app
from ingestion.parser import parse_article_html
from ingestion.sitemap import parse_sitemap_xml
from retrieval.chunker import chunk_article
from retrieval.embeddings import encode_texts, serialize_vector
from retrieval.search import search_chunks


SAMPLE_SITEMAP = """<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://support.brilliantdirectories.com/support/solutions/articles/1001-logo</loc><lastmod>2026-01-10</lastmod></url>
  <url><loc>https://support.brilliantdirectories.com/support/solutions/articles/1001-logo</loc><lastmod>2026-01-10</lastmod></url>
  <url><loc>not-a-url</loc></url>
</urlset>
"""

SAMPLE_HTML = """
<html>
  <head><title>How to Upload a Website Logo</title></head>
  <body>
    <nav class="breadcrumb"><a href="/">Home</a><a href="/design">Design Settings</a><a href="/branding">Branding</a></nav>
    <article class="article-body">
      <h1>How to Upload a Website Logo</h1>
      <p>Navigate to Settings &gt; Design Settings &gt; General tab to update your logo.</p>
      <h2>Recommended Image Dimensions</h2>
      <p>Upload a PNG or SVG file at 300x80px for best header alignment.</p>
      <img src="/images/logo-upload.png" alt="Logo upload button in General tab" />
    </article>
  </body>
</html>
"""


def test_sitemap_parsing_deduplicates_and_validates():
    entries, nested = parse_sitemap_xml(SAMPLE_SITEMAP)
    assert nested == []
    assert len(entries) == 1
    assert entries[0].url.endswith("/1001-logo")
    assert entries[0].last_modified == "2026-01-10"


def test_article_parser_extracts_structure_and_images():
    parsed = parse_article_html("https://support.brilliantdirectories.com/support/solutions/articles/1001-logo", SAMPLE_HTML)
    assert parsed.title == "How to Upload a Website Logo"
    assert parsed.category == "Design Settings"
    assert parsed.folder == "Branding"
    assert "## Recommended Image Dimensions" in parsed.body_markdown
    assert len(parsed.images) == 1
    assert parsed.images[0].image_url == "https://support.brilliantdirectories.com/images/logo-upload.png"


def test_chunking_and_hybrid_search_and_deactivation(tmp_path):
    db = KnowledgeDB(str(tmp_path / "test_kb.db"))
    parsed = parse_article_html("https://example.com/articles/1", SAMPLE_HTML)
    img_descs = {
        "https://example.com/images/logo-upload.png": "Button labeled 'Upload Website Logo' under General Settings."
    }
    chunks = chunk_article("art1", parsed.title, parsed.url, parsed.body_markdown, img_descs)
    assert len(chunks) >= 2
    vecs = encode_texts([c["content"] for c in chunks])
    for c, v in zip(chunks, vecs):
        c["embedding_blob"] = serialize_vector(v)

    with db.connect() as conn:
        conn.execute(
            "INSERT INTO articles (id, url, title, status, crawl_status, updated_at) VALUES (?, ?, ?, 'active', 'done', ?)",
            ("art1", parsed.url, parsed.title, utc_now_iso()),
        )
    db.upsert_article_chunks("art1", parsed.title, chunks)

    # Search for text from screenshot description
    hits = search_chunks(db, "Upload Website Logo button", top_k=3, mode="hybrid")
    assert len(hits) >= 1
    assert hits[0].article_id == "art1"

    # Deactivate article and verify it no longer appears
    db.deactivate_article("art1")
    hits_after = search_chunks(db, "Upload Website Logo button", top_k=3, mode="hybrid")
    assert hits_after == []


def test_api_health_and_escalation_flow(tmp_path, monkeypatch):
    test_db = KnowledgeDB(str(tmp_path / "api_kb.db"))
    import app.main as main_mod
    monkeypatch.setattr(main_mod, "db", test_db)

    client = TestClient(app)
    resp = client.get("/health")
    assert resp.status_code == 200
    assert resp.json()["service"] == "knowledge-brain"

    # Query with empty KB should abstain and create an escalation
    q_resp = client.post("/query", json={"question": "How do I configure quantum teleportation?", "caller": "pytest"})
    assert q_resp.status_code == 200
    body = q_resp.json()
    assert body["status"] == "insufficient_evidence"
    assert body["needs_human"] is True
    esc_id = body["escalation_id"]
    assert esc_id is not None

    # Resolve escalation
    res_resp = client.post(
        f"/escalations/{esc_id}/resolve",
        json={"expert_answer": "Quantum teleportation is not a supported feature.", "reviewer": "qa_lead"},
    )
    assert res_resp.status_code == 200
    assert res_resp.json()["status"] == "resolved"

    # Custom article indexing, 3-level hierarchy, and MCP JSON-RPC tool calling
    c_resp = client.post(
        "/articles/custom",
        json={
            "title": "Refund Policy Overview",
            "category": "Billing",
            "folder": "Refunds",
            "content": "Refunds for duplicate charges are processed within 5 business days after human verification.",
        },
    )
    assert c_resp.status_code == 200
    assert c_resp.json()["chunks_indexed"] >= 1

    h_resp = client.get("/hierarchy")
    assert h_resp.status_code == 200
    assert "Billing" in h_resp.json()["categories"]

    mcp_list = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
    assert mcp_list.status_code == 200
    tool_names = [t["name"] for t in mcp_list.json()["result"]["tools"]]
    assert "query_knowledge_brain" in tool_names

    mcp_call = client.post(
        "/mcp",
        json={
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": {"name": "query_knowledge_brain", "arguments": {"question": "How long do duplicate charge refunds take?"}},
        },
    )
    assert mcp_call.status_code == 200
    assert "result" in mcp_call.json()

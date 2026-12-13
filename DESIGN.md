# DESIGN.md — AI Tech Consultant

## 1. The Business Problem

Small software and SaaS agencies face severe margin compression: work that once billed for \$2,000 now sells for closer to \$200. Writing code is no longer the bottleneck—everything *around* delivery is:
1. **Finding accurate product knowledge** across hundreds of changing help-center articles and UI screenshots.
2. **Drafting accurate, on-tone customer emails** without leaking unverified promises, unauthorized refunds, or stale pricing.
3. **Turning ambiguous client meetings** ("make search better") into feasibility-checked scopes of work, realistic hour estimates, and change-controlled proposals.

Rather than building three disconnected chatbots, this system separates **shared product truth** (Task 1) from **downstream workflows** (Tasks 2 and 3) via a versioned HTTP API.

## 2. System Architecture

```mermaid
flowchart LR
    UI["Unified Next.js UI (Port 3000)"] --> T1["Task 1: Knowledge Brain API (FastAPI :8001)"]
    UI --> T2["Task 2: Inbox Agent (TypeScript/Next.js :3000)"]
    UI --> T3["Task 3: Meeting to Scope API (FastAPI :8003)"]

    T2 -->|"POST /query"| T1
    T3 -->|"POST /query (Feasibility)"| T1

    T1 --> Sitemap["Brilliant Directories Sitemap + HTML + Images"]
    T1 --> KBDB[("SQLite + FTS5 + Embeddings")]
    T2 --> InboxDB[("SQLite Feedback & Autonomy Store")]
    T3 --> ScopeDB[("SQLite Projects, Baselines & Diffs")]
```

### Why Task 1 Is a Separate Service
- **Single source of truth**: When an article is updated or deleted during the daily sitemap sync, both the Inbox Agent and the Meeting-to-Scope Feasibility Agent immediately reflect the change without duplicating crawlers, chunkers, or vector stores.
- **Explicit failure isolation**: If Task 1 is unreachable, Task 2 and Task 3 surface `"Knowledge service unavailable"` and route to human review instead of hallucinating product behavior.

## 3. Design Choices & Rationale

### Task 1 — Knowledge Brain (`task1-knowledge-brain/`)
- **Polite, Resumable Crawler (`ingestion/crawler.py`)**: Uses `asyncio.Semaphore` concurrency limits, configurable delay (`0.5s`), exponential backoff retries on `429`/`5xx`, and per-article SQLite checkpointing (`crawl_status`, `content_hash`). Unchanged articles are skipped; removed articles are deactivated and purged from `chunks` and `chunks_fts`.
- **Multimodal Screenshot Indexing (`multimodal/vision.py`)**: Extracts `<img>` tags with surrounding article text, caches images locally, and uses Claude Vision (`claude-haiku-4-5`) to record exact UI button/menu labels while explicitly noting uncertainty if text is blurry.
- **Hybrid Retrieval (`retrieval/search.py`)**: Combines local ONNX embeddings (`fastembed` `BAAI/bge-small-en-v1.5`) with SQLite FTS5 (`bm25`) using Reciprocal Rank Fusion (RRF). This avoids external vector DB infrastructure while supporting semantic, keyword, and hybrid evaluation modes.
- **Escalation Loop, Custom Docs, 3-Level Hierarchy & MCP (`app/rag.py`, `app/main.py`)**: Low-relevance or unanswerable queries return `insufficient_evidence` (`needs_human: true`) and create an open escalation record. Human-approved answers are stored with an expiration date (`expires_days`). Businesses can plug in any `sitemap_url` or add internal docs via `POST /articles/custom`, browse the 3-level Category → Folder → Article tree (`GET /hierarchy`), and invoke tools over MCP JSON-RPC 2.0 (`POST /mcp`).

### Task 2 — Inbox Agent (`task2-inbox-agent/`)
- **Strict TypeScript + Zod**: End-to-end typed pipeline (`src/types.ts`) with Zod schema validation (`DraftOutputSchema`) and untrusted-input prompt-injection boundaries.
- **20-Consecutive-Approval Rule (`src/feedback/store.ts`)**: Compares normalized draft text against final sent text. Only exact unedited approvals increment the streak; any edit, rejection, or escalation resets the streak to `0`, disables autonomy, and records the correction reason as a learned rule.
- **Safety Locks**: `refund_cancellation`, `complaint`, and `quote_request` are permanently `safetyLocked` so they always require human approval regardless of streak count.

### Task 3 — Meeting to Scope (`task3-meeting-to-scope/`)
- **5-Agent Pipeline (`agents/pipeline.py`)**:
  1. `TranscriptAnalyst`: Chunks long transcripts with overlapping speaker lines and extracts requirements with source quotes and `explicit` vs `inferred` flags.
  2. `ProductFeasibilityAgent`: Queries Task 1 `/query` to classify each requirement into `existing_configuration`, `existing_feature_with_limitation`, `potential_custom_development`, or `needs_clarification`.
  3. `ScopeAgent`: Separates confirmed deliverables from `open_questions_and_risks`.
  4. `EstimationAgent`: Outputs `low / likely / high` hours with reasoning and uncertainty.
  5. `ProposalReviewAgent`: Combines scope and configurable hourly rate/currency into a client-ready proposal.
- **Baseline Diffing & Approval Gate (`scope_diff/diff_engine.py`, `app/main.py`)**: Follow-up Meeting C is compared against the *approved baseline* (never unapproved AI drafts). Unapproved versions return HTTP `403` on `/deliverable`.

## 4. Model Routing Choices

| Workload | Default Model | Rationale |
| :--- | :--- | :--- |
| Task 1 Vision & RAG QA | `claude-haiku-4-5-20251001` | Low latency and cost for grounded extraction & screenshot labeling |
| Task 2 Classification & Drafting | `claude-haiku-4-5-20251001` | Fast structured JSON drafting with human review |
| Task 3 Transcript & Scope Synthesis | `claude-sonnet-4-5-20250929` | Stronger long-context reasoning for multi-stage extraction & estimation |

Both `claude-haiku-4-5-20251001` and `claude-sonnet-4-5-20250929` are wired into each task's evaluation script for head-to-head comparison.

## 5. Features Intentionally Dropped

- **Live Gmail/SMTP & Slack integrations**: Replaced with a controlled 50-email dataset and SQLite review log to keep the capstone reproducible without OAuth setup.
- **Distributed vector database (Pinecone/Qdrant)**: Replaced with SQLite + FTS5 + local `fastembed` vectors for zero-infrastructure single-command startup.
- **Audio transcription (Whisper)**: Assumes text transcripts as input; role-played transcripts are stored in `task3-meeting-to-scope/transcripts/`.

## 6. What Can Break & Next Steps

- **Site layout / Cloudflare changes**: Brilliant Directories HTML selector changes could degrade parsing; `ingestion/parser.py` falls back to `main`/`article` raw text.
- **Unconfigured `ANTHROPIC_API_KEY`**: Services degrade gracefully to deterministic offline fallbacks so tests and UI flows still run, clearly tagged as fallback models.
- **Next steps**: Run full 300+ article crawl with live `ANTHROPIC_API_KEY`, populate `eval_results.csv` with live Claude metrics, and add OAuth email webhook ingestion.

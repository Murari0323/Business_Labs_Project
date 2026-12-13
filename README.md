# AI Tech Consultant

An integrated three-service system that helps a software/SaaS business answer product questions, draft customer email replies with human-in-the-loop learning, and turn client meeting transcripts into feasibility-checked scopes of work, hour estimates, and proposals.

## Architecture

- **`task1-knowledge-brain/` (Python · FastAPI · port 8001)**: Polite, resumable sitemap crawler for the Brilliant Directories Solution Center, Claude Vision screenshot indexer, heading-aware chunker, local ONNX embeddings (`fastembed`) + SQLite FTS5 hybrid search, grounded RAG QA with citations, daily incremental sync, and human escalation loop.
- **`task2-inbox-agent/` (TypeScript · Next.js · port 3000)**: Strict-mode TypeScript Inbox Agent + Unified 3-Tab Web UI. Calls Task 1 over HTTP (`/query`), classifies 50+ customer emails across 7 categories, generates Zod-validated drafts, records human edits/approvals in SQLite, and enforces the 20-consecutive-approval autonomy rule with safety locks.
- **`task3-meeting-to-scope/` (Python · FastAPI · port 8003)**: 5-stage multi-agent pipeline (Transcript Analyst, Product Feasibility Agent calling Task 1 `/query`, Scope Agent, Estimation Agent, Proposal & Review Agent), follow-up scope diffing against the approved baseline, and a strict human-approval delivery gate.

## Prerequisites

- Python 3.11+ (tested on Python 3.13.7)
- Node.js 22+ (tested on Node v24.13.0 for built-in `node:sqlite`)
- An Anthropic API key (`ANTHROPIC_API_KEY`) for live Claude generation and Vision indexing (optional offline fallbacks are included for local smoke testing)

## Setup

1. Copy `.env.example` to `.env` and add your `ANTHROPIC_API_KEY`:
   ```bash
   cp .env.example .env
   ```
2. Install dependencies for each task (if not already installed):
   ```bash
   # Task 1
   python -m venv task1-knowledge-brain/.venv
   task1-knowledge-brain/.venv/Scripts/pip install -r task1-knowledge-brain/requirements.txt

   # Task 2
   cd task2-inbox-agent && npm install && cd ..

   # Task 3
   python -m venv task3-meeting-to-scope/.venv
   task3-meeting-to-scope/.venv/Scripts/pip install -r task3-meeting-to-scope/requirements.txt
   ```

## One-Command Run

```bash
python start.py
```

- **Unified Web UI**: http://localhost:3000 (Tabs: Knowledge Chat · Inbox Review · Scope Builder)
- **Task 1 API Docs**: http://localhost:8001/docs
- **Task 3 API Docs**: http://localhost:8003/docs

## Running Tests & Evaluations

```bash
# Unit & API tests
task1-knowledge-brain/.venv/Scripts/python -m pytest task1-knowledge-brain/tests -v
cd task2-inbox-agent && npm test && npm run typecheck && cd ..
task3-meeting-to-scope/.venv/Scripts/python -m pytest task3-meeting-to-scope/tests -v

# Evaluation runners (20+ cases per task, 2 Claude models)
task1-knowledge-brain/.venv/Scripts/python task1-knowledge-brain/evaluation/run_eval.py
cd task2-inbox-agent && npm run eval && cd ..
task3-meeting-to-scope/.venv/Scripts/python task3-meeting-to-scope/evaluation/run_eval.py
```

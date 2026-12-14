# ConsultOps — AI Tech Consultant

![Python 3.11+](https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white)
![TypeScript Strict](https://img.shields.io/badge/TypeScript-Strict-3178C6?logo=typescript&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-0.115%2B-009688?logo=fastapi&logoColor=white)
![Next.js 15](https://img.shields.io/badge/Next.js-15-000000?logo=nextdotjs&logoColor=white)

An end-to-end **AI Tech Consultant** platform built for software and SaaS service businesses. One shared Knowledge Brain API powers two downstream applications—an Inbox Support Agent and a Multi-Agent Meeting-to-Scope Builder—inside a unified web workspace.

## Architecture

| Service | Folder | Language & Stack | Port | Role |
| :--- | :--- | :--- | :---: | :--- |
| **Task 1 · Knowledge Brain** | [`task1-knowledge-brain/`](./task1-knowledge-brain) | Python, FastAPI, SQLite+FTS5, `fastembed` | `8001` | Polite resumable sitemap crawler, screenshot vision indexer, hybrid RAG with citations, daily sync, MCP JSON-RPC endpoint (`/mcp`), 3-level hierarchy (`/hierarchy`), and human escalation loop. |
| **Task 2 · Inbox Agent & UI** | [`task2-inbox-agent/`](./task2-inbox-agent) | Strict TypeScript, Next.js 15, Zod, `node:sqlite` | `3000` | Consumes Task 1 over HTTP (`/query`), classifies 50+ emails across 7 categories, drafts schema-validated replies, logs human edits with Undo/Restore, and enforces the 20-consecutive-approval autonomy rule with safety locks. |
| **Task 3 · Meeting to Scope** | [`task3-meeting-to-scope/`](./task3-meeting-to-scope) | Python, FastAPI, Pydantic v2, SQLite | `8003` | 5-agent pipeline (Transcript Analyst → KB Feasibility via Task 1 → Scope → Hours/Cost → Proposal), baseline follow-up diffing, and HTTP `403` human-approval delivery gate. |

## Quick Start (One-Command Run)

**Prerequisites**: Python 3.11+, Node.js 22+, and an API key (`ANTHROPIC_API_KEY`, free `GEMINI_API_KEY`, free `GROQ_API_KEY`, or local Ollama).

```bash
# 1. Configure environment (add your API key to .env)
cp .env.example .env

# 2. Install dependencies
python -m venv task1-knowledge-brain/.venv && task1-knowledge-brain/.venv/Scripts/pip install -r task1-knowledge-brain/requirements.txt
cd task2-inbox-agent && npm install && cd ..
python -m venv task3-meeting-to-scope/.venv && task3-meeting-to-scope/.venv/Scripts/pip install -r task3-meeting-to-scope/requirements.txt

# 3. Launch all three services with one command
python start.py
```

- **Unified SaaS Web App**: http://localhost:3000
- **Task 1 Knowledge Brain Swagger Docs**: http://localhost:8001/docs
- **Task 3 Meeting to Scope Swagger Docs**: http://localhost:8003/docs

## Tests & Evaluations

```bash
# Unit & API tests (11/11 passing, 0 warnings)
task1-knowledge-brain/.venv/Scripts/python -m pytest task1-knowledge-brain/tests -v
cd task2-inbox-agent && npm test && npm run typecheck && npm run build && cd ..
task3-meeting-to-scope/.venv/Scripts/python -m pytest task3-meeting-to-scope/tests -v

# 20+ case evaluation suites per task
task1-knowledge-brain/.venv/Scripts/python task1-knowledge-brain/evaluation/run_eval.py
cd task2-inbox-agent && npm run eval && cd ..
task3-meeting-to-scope/.venv/Scripts/python task3-meeting-to-scope/evaluation/run_eval.py
```

## Documentation

- [`DESIGN.md`](./DESIGN.md) — Business problem, architecture diagram, agent boundaries, model routing, dropped features, and failure modes.
- [`EVALS.md`](./EVALS.md) — 20+ evaluation cases per task, observed quality/latency/cost results, and honest limitations.
- [`AI_LOG.md`](./AI_LOG.md) — Top 5 AI coding prompts and real examples where AI-generated code was rejected and corrected.

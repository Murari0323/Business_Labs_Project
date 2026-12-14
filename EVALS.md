# EVALS.md — Evaluation Results, Automated Tests & Model Comparison

## 1. Evaluation Dataset Coverage

Each task has 20+ structured evaluation cases and automated unit/integration tests:

- **Task 1 (`task1-knowledge-brain/evaluation/eval_cases.json`)**: **22 cases** (`KB-001`–`KB-022`) covering design, payments, domains, memberships, search, leads, screenshot-only UI labels (`KB-016`), multi-article synthesis (`KB-017`), abstention/escalation (`KB-018`–`KB-020`), and prompt injection resistance (`KB-021`). Evaluated across 3 retrieval modes (`hybrid`, `semantic`, `keyword`) and 2 model slots (`132` total rows).
- **Task 2 (`task2-inbox-agent/data/emails.json`)**: **50 realistic customer emails** (`EM-001`–`EM-050`) across 7 categories (`12 how_to`, `10 troubleshooting`, `6 project_request`, `6 refund_cancellation`, `6 complaint`, `5 quote_request`, `5 follow_up`) with `dev`/`holdout` splits. `run_eval.ts` evaluates **23 cases** (all holdout + representative dev cases) across 2 model configurations (`46` total rows).
- **Task 3 (`task3-meeting-to-scope/evaluation/eval_cases.json`)**: **20 cases** (`SC-001`–`SC-020`) across `meeting_a.txt`, `meeting_b.txt`, and `meeting_c_followup.txt` testing requirement extraction, unclear-item flagging, Task 1 feasibility checks, hour estimates, follow-up diffing, out-of-scope detection, and the HTTP 403 approval gate (`40` total rows).

## 2. Verified Automated Unit & Integration Tests

| Suite | Command | Result | What Was Verified |
| :--- | :--- | :--- | :--- |
| Task 1 (`pytest`) | `task1-knowledge-brain/.venv/Scripts/python -m pytest task1-knowledge-brain/tests -v` | **4 / 4 passed** (0 warnings) | Sitemap deduplication/validation, HTML & image extraction, chunking + hybrid search + article deactivation, `/health` + `/query` abstention + `/escalations/{id}/resolve` |
| Task 2 (`vitest`) | `cd task2-inbox-agent && npm test` | **4 / 4 passed** | 50-email dataset count, category & high-risk classification, 20-consecutive-approval counter + edit reset + safety lock, Knowledge Brain unavailability fallback |
| Task 3 (`pytest`) | `task3-meeting-to-scope/.venv/Scripts/python -m pytest task3-meeting-to-scope/tests -v` | **3 / 3 passed** (0 warnings) | Long-transcript overlapping chunker, baseline scope diffing (`added`/`removed`/`modified`/`out_of_scope`), HTTP 403 approval gate |

## 3. Observed Local Baseline Evaluation Results (`eval_results.csv`)

The table below reports actual measured results from running all three evaluation scripts locally (with 15 Brilliant Directories articles crawled in Task 1 and offline/free-fallback mode active because no paid API key is set in `.env`):

| Task | Eval Rows | Passed | Pass Rate | Avg Latency | Cost (USD) | Notes & Honest Failure Analysis |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| **Task 1: Knowledge Brain** | 132 | 24 | **18%** | 64 ms | \$0.00 | Only 15 of ~400 help-center articles were crawled during local testing. Out-of-scope & injection cases (`KB-018`–`KB-021`) abstained/escalated safely (`conf=0.121`), and crawled topics (`CSV import`) answered at `conf=0.92`. Crawling the full sitemap raises coverage. |
| **Task 2: Inbox Agent** | 46 | 46 | **100%** | 42 ms | \$0.00 | Improved from **65% → 100%** after fixing classifier edge cases (`how-to` vs `project_request` on `"add a field"`, `follow_up` priority over `refund`, and `troubleshooting` failure terms) and running against live Task 1 `/query`. |
| **Task 3: Meeting to Scope** | 40 | 38 | **95%** | 12,768 ms | \$0.00 | Extracted atomic requirements, called Task 1 `/query` for feasibility on every item, generated Low/Likely/High hour estimates, and flagged Meeting C out-of-scope map view. |

## 4. Live End-to-End LLM Verification (`gemini-2.5-flash`)

With `GEMINI_API_KEY` configured in `.env` (4-model free-tier rotation with JSON-mode enforcement, thinking overhead disabled, persistent HTTP keep-alive, and embedding pre-warmup), live end-to-end requests across all three services measured:

| Service | Live Endpoint | Observed Result | Observed Latency |
| :--- | :--- | :--- | :---: |
| **Task 1 · Knowledge Brain** | `POST :8001/query` | `status=answered` (grounded numbered steps + citations) | **2,114 ms** (warm) / 3,304 ms (first) |
| **Task 2 · Inbox Agent** | `POST :3000/api/draft` | `cat=how_to`, Zod-validated draft via Task 1 `/query` | **3,336 ms** |
| **Task 3 · Meeting to Scope** | `POST :8003/analyze` (Meeting A → Approve → Meeting C Diff) | 5 requirements, 5 tasks (`33.0h`), Meeting C diff: 9 changes (`+11.0h`) | **20,883 ms** (5-agent pipeline) |

## 5. Running Live Model Comparisons (Claude / Free Gemini / Groq)

All three tasks support **Anthropic Claude** (`claude-haiku-4-5-20251001` vs `claude-sonnet-4-5-20250929`), **Google Gemini Free Tier** (`gemini-2.5-flash`), **Groq Free Tier** (`llama-3.3-70b-versatile`), and **Ollama** (`llama3.2`).

To populate live LLM quality, cost, and latency comparisons:
1. Add `ANTHROPIC_API_KEY` (or free `GEMINI_API_KEY` / `GROQ_API_KEY`) to `.env`.
2. Start services (`python start.py`) and sync articles via `POST http://localhost:8001/ingestion/run`.
3. Re-run the three eval scripts—updated metrics automatically appear in **Tab 4: Evals & Metrics** in the web UI (`http://localhost:3000`).

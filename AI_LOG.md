# AI_LOG.md — AI Coding Assistant Log

## 5 Most Useful Prompts Used

1. **Architecture & Boundary Enforcement**:
   *"Build Task 1 (Knowledge Brain) as a standalone FastAPI service in Python, Task 2 (Inbox Agent) in strict TypeScript/Next.js, and Task 3 (Meeting to Scope) in Python, ensuring Tasks 2 and 3 only consume Task 1 over HTTP `/query` with explicit unavailability handling."*
2. **Polite Resumable Crawler & Hybrid Search**:
   *"Implement a sitemap parser and async crawler with rate limiting, exponential backoff retries, SHA-256 content hashing, SQLite checkpointing, and hybrid retrieval combining local `fastembed` vectors with SQLite FTS5."*
3. **20-Consecutive-Approval Autonomy Rule**:
   *"Implement `InboxFeedbackStore` using Node's built-in `node:sqlite` so that 20 consecutive unedited approvals unlock autonomy for low-risk categories, any human edit resets the streak and disables autonomy, and high-risk categories remain safety-locked."*
4. **5-Stage Meeting-to-Scope Pipeline & Baseline Diffing**:
   *"Build a 5-stage pipeline (TranscriptAnalyst, ProductFeasibilityAgent calling Task 1, ScopeAgent, EstimationAgent, ProposalReviewAgent) plus a baseline diff engine that compares Meeting C against the approved baseline rather than unapproved drafts."*
5. **Evaluation & Offline Fallback Parity**:
   *"Create 20+ evaluation cases per task and 50 realistic customer emails with dev/holdout splits, plus deterministic offline fallbacks so unit and API tests run reproducibly even before `ANTHROPIC_API_KEY` is configured."*

## Example Where AI-Generated Work Was Rejected / Corrected

- **Issue 1 — HTML Breadcrumb Destruction in `task1-knowledge-brain/ingestion/parser.py`**:
  The initial parser decomposed `<nav>` tags before extracting `.breadcrumb` links, causing `category` and `folder` metadata to return empty strings during `pytest`. We rejected that ordering and moved `_extract_breadcrumbs(soup)` ahead of tag decomposition.
- **Issue 2 — Static `node:sqlite` Import Breaking Vitest Bundling**:
  Vitest's Vite resolver failed on `import { DatabaseSync } from "node:sqlite"` (`Failed to load url sqlite`). Rather than adding native C++ `better-sqlite3` build dependencies on Windows, we replaced the static import with `process.getBuiltinModule("node:sqlite")` so both Next.js and Vitest resolve Node 24's built-in SQLite cleanly.

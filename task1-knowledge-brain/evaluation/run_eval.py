import asyncio
import csv
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.config import settings
from app.db import KnowledgeDB
from app.llm import resolve_provider
from app.models import QueryRequest
from app.rag import answer_question


async def main() -> None:
    cases_path = Path(__file__).parent / "eval_cases.json"
    cases = json.loads(cases_path.read_text(encoding="utf-8"))
    db = KnowledgeDB()

    provider, _ = resolve_provider()
    if provider == "gemini":
        models = ["gemini-2.5-flash", "gemini-2.5-flash-lite"]
    elif provider == "groq":
        models = ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"]
    elif provider == "ollama":
        models = [settings.ollama_model, settings.ollama_model]
    else:
        models = [settings.claude_fast_model, settings.claude_smart_model]
    modes = ["hybrid", "semantic", "keyword"]
    out_csv = Path(__file__).parent / "eval_results.csv"

    rows = []
    for model in models:
        for mode in modes:
            for case in cases:
                req = QueryRequest(
                    question=case["question"],
                    retrieval_mode=mode,
                    model_override=model,
                    caller="eval-runner",
                )
                resp = await answer_question(db, req)
                if case["should_abstain"]:
                    passed = resp.status == "insufficient_evidence" and resp.needs_human
                else:
                    ans_lower = resp.answer.lower()
                    has_citation = len(resp.sources) > 0
                    terms_ok = all(t.lower() in ans_lower for t in case["must_contain"])
                    passed = resp.status == "answered" and has_citation and terms_ok

                rows.append(
                    {
                        "task": "knowledge",
                        "case_id": case["id"],
                        "model": resp.model_used,
                        "retrieval_mode": mode,
                        "status": resp.status,
                        "citations": len(resp.sources),
                        "latency_ms": resp.latency_ms,
                        "cost_usd": resp.cost_usd,
                        "passed": passed,
                    }
                )

    with out_csv.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        writer.writeheader()
        writer.writerows(rows)

    print(f"Wrote {len(rows)} evaluation rows to {out_csv}")


if __name__ == "__main__":
    asyncio.run(main())

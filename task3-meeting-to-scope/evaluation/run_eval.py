import asyncio
import csv
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from agents.pipeline import _resolve_provider, run_meeting_to_scope_pipeline
from app.config import settings
from scope_diff.diff_engine import compare_against_baseline


async def main() -> None:
    base_dir = Path(__file__).resolve().parents[1]
    cases = json.loads((Path(__file__).parent / "eval_cases.json").read_text(encoding="utf-8"))
    transcripts = {
        name: (base_dir / "transcripts" / name).read_text(encoding="utf-8")
        for name in ["meeting_a.txt", "meeting_b.txt", "meeting_c_followup.txt"]
    }

    provider = _resolve_provider()
    if provider == "gemini":
        models = ["gemini-2.5-flash", "gemini-2.5-flash-lite"]
    elif provider == "groq":
        models = ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"]
    elif provider == "ollama":
        models = [settings.ollama_model]
    else:
        models = [settings.claude_fast_model, settings.claude_smart_model]
    rows = []

    for model in models:
        # Run pipeline once per transcript per model, then evaluate all 20 cases
        outputs = {}
        for t_name, t_text in transcripts.items():
            outputs[t_name] = await run_meeting_to_scope_pipeline(
                transcript=t_text,
                meeting_id=t_name,
                project_name="Eval Project",
                client_name="Eval Client",
                hourly_rate=settings.default_hourly_rate,
                currency=settings.default_currency,
                model_override=model,
            )

        diff = compare_against_baseline(
            1,
            outputs["meeting_a.txt"]["requirements"],
            outputs["meeting_a.txt"]["tasks"],
            2,
            outputs["meeting_c_followup.txt"]["requirements"],
            outputs["meeting_c_followup.txt"]["tasks"],
        )

        for case in cases:
            out = outputs[case["transcript_file"]]
            blob = json.dumps(out).lower() + " " + diff.model_dump_json().lower()
            kw_ok = case["must_have_keyword"].lower() in blob
            oos_ok = (not case["should_flag_oos"]) or any(i.requires_extra_quote for i in diff.items)
            passed = kw_ok and oos_ok

            rows.append(
                {
                    "task": "meeting_to_scope",
                    "case_id": case["id"],
                    "model": out["model_used"],
                    "check": case["check"],
                    "requirements_count": len(out["requirements"]),
                    "latency_ms": out["latency_ms"],
                    "cost_usd": out["cost_usd"],
                    "passed": passed,
                }
            )

    out_csv = Path(__file__).parent / "eval_results.csv"
    with out_csv.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        writer.writeheader()
        writer.writerows(rows)
    print(f"Wrote {len(rows)} evaluation rows to {out_csv}")


if __name__ == "__main__":
    asyncio.run(main())

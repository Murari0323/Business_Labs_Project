import asyncio
import json
import re
import time
from typing import Optional
import httpx
from anthropic import AsyncAnthropic

from app.config import settings
from app.models import (
    ProposalDocument,
    RequirementItem,
    ScopeOfWork,
    TaskEstimate,
)
from agents.knowledge_client import KnowledgeBrainClient


MODEL_PRICING_PER_M = {
    "claude-haiku-4-5-20251001": {"input": 1.00, "output": 5.00},
    "claude-sonnet-4-5-20250929": {"input": 3.00, "output": 15.00},
}


def estimate_cost(model: str, in_tok: int, out_tok: int) -> float:
    if model.startswith("gemini") or model.startswith("llama") or model.startswith("ollama"):
        return 0.0
    rates = MODEL_PRICING_PER_M.get(model, {"input": 1.5, "output": 7.5})
    return round((in_tok / 1_000_000) * rates["input"] + (out_tok / 1_000_000) * rates["output"], 6)


def _is_valid_key(val: str) -> bool:
    return bool(val and not val.startswith("your_"))


def _resolve_provider() -> Optional[str]:
    pref = settings.llm_provider.lower().strip()
    if pref != "auto":
        if pref == "gemini" and _is_valid_key(settings.gemini_api_key):
            return "gemini"
        if pref == "groq" and _is_valid_key(settings.groq_api_key):
            return "groq"
        if pref == "anthropic" and _is_valid_key(settings.anthropic_api_key):
            return "anthropic"
        if pref == "ollama":
            return "ollama"
        return None
    if _is_valid_key(settings.gemini_api_key):
        return "gemini"
    if _is_valid_key(settings.groq_api_key):
        return "groq"
    if _is_valid_key(settings.anthropic_api_key):
        return "anthropic"
    return None


def chunk_long_transcript(transcript: str, max_chars: int = 5500, overlap_lines: int = 3) -> list[str]:
    """Split long transcripts by speaker/paragraph lines with overlap so no context is lost."""
    lines = [ln.strip() for ln in transcript.splitlines() if ln.strip()]
    if sum(len(l) + 1 for l in lines) <= max_chars:
        return ["\n".join(lines)]

    chunks: list[str] = []
    current: list[str] = []
    cur_len = 0
    for ln in lines:
        if cur_len + len(ln) + 1 > max_chars and current:
            chunks.append("\n".join(current))
            current = current[-overlap_lines:]
            cur_len = sum(len(x) + 1 for x in current)
        current.append(ln)
        cur_len += len(ln) + 1
    if current:
        chunks.append("\n".join(current))
    return chunks


def _extract_json(text: str) -> dict | list:
    cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", text.strip(), flags=re.DOTALL).strip()
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        # Extract first JSON object or array if surrounded by commentary
        match = re.search(r"(\{.*\}|\[.*\])", cleaned, flags=re.DOTALL)
        if match:
            return json.loads(match.group(1))
        raise


async def _call_llm_json(
    provider: str,
    model_override: Optional[str],
    system: str,
    user: str,
    max_tokens: int = 4096,
) -> tuple[dict | list, str, int, int]:
    if provider == "gemini":
        model = model_override or settings.gemini_smart_model
        payload = {
            "system_instruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": [{"text": user}]}],
            "generationConfig": {
                "temperature": 0.0,
                "maxOutputTokens": max(max_tokens, 4096),
                "responseMimeType": "application/json",
                "thinkingConfig": {"thinkingBudget": 0},
            },
        }
        models_to_try = [model, "gemini-2.5-flash-lite", "gemini-2.0-flash", "gemini-2.0-flash-lite"]
        last_exc: Optional[Exception] = None
        async with httpx.AsyncClient(timeout=settings.request_timeout_seconds) as client:
            for attempt, target_model in enumerate(models_to_try):
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{target_model}:generateContent?key={settings.gemini_api_key}"
                try:
                    resp = await client.post(url, json=payload)
                    if resp.status_code in {429, 500, 502, 503, 504} and attempt < len(models_to_try) - 1:
                        await asyncio.sleep(1.5 * (attempt + 1))
                        continue
                    resp.raise_for_status()
                    data = resp.json()
                    raw = data["candidates"][0]["content"]["parts"][0]["text"]
                    usage = data.get("usageMetadata", {})
                    return _extract_json(raw), target_model, int(usage.get("promptTokenCount", 0)), int(usage.get("candidatesTokenCount", 0))
                except Exception as exc:
                    last_exc = exc
                    if attempt < len(models_to_try) - 1:
                        await asyncio.sleep(1.5 * (attempt + 1))
        raise last_exc or RuntimeError("Gemini request failed after retries")

    if provider == "groq":
        model = model_override or settings.groq_smart_model
        async with httpx.AsyncClient(timeout=settings.request_timeout_seconds) as client:
            resp = await client.post(
                "https://api.groq.com/openai/v1/chat/completions",
                headers={"Authorization": f"Bearer {settings.groq_api_key}"},
                json={
                    "model": model,
                    "temperature": 0.0,
                    "max_tokens": max_tokens,
                    "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
                },
            )
            resp.raise_for_status()
            data = resp.json()
        raw = data["choices"][0]["message"]["content"]
        usage = data.get("usage", {})
        return _extract_json(raw), model, int(usage.get("prompt_tokens", 0)), int(usage.get("completion_tokens", 0))

    if provider == "ollama":
        model = model_override or settings.ollama_model
        async with httpx.AsyncClient(timeout=60.0) as client:
            resp = await client.post(
                f"{settings.ollama_base_url.rstrip('/')}/api/chat",
                json={
                    "model": model,
                    "stream": False,
                    "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
                },
            )
            resp.raise_for_status()
            data = resp.json()
        return _extract_json(data["message"]["content"]), f"ollama/{model}", 0, 0

    model = model_override or settings.claude_smart_model
    client = AsyncAnthropic(api_key=settings.anthropic_api_key, timeout=settings.request_timeout_seconds)
    msg = await client.messages.create(
        model=model,
        max_tokens=max_tokens,
        temperature=0.0,
        system=system,
        messages=[{"role": "user", "content": user}],
    )
    raw = "".join(b.text for b in msg.content if getattr(b, "type", "") == "text")
    return _extract_json(raw), model, getattr(msg.usage, "input_tokens", 0), getattr(msg.usage, "output_tokens", 0)


def _heuristic_extract_requirements(transcript: str, meeting_id: str) -> list[RequirementItem]:
    """Offline fallback requirement extractor when no API key is configured."""
    reqs: list[RequirementItem] = []
    lines = [l.strip() for l in transcript.splitlines() if l.strip()]
    idx = 1
    action_keywords = [
        "we need", "want", "must", "should", "add ", "remove ", "change ", "fix ",
        "checkout", "search", "filter", "mobile", "payment", "notification", "ai ",
        "webhook", "retry", "pdf", "map", "drawer", "logo", "hours", "deadline", "delivery",
    ]
    for ln in lines:
        low_ln = ln.lower()
        if low_ln.startswith(("meeting ", "date:", "participants:", "consultant:", "dev:", "pm:")):
            continue
        speaker_text = ln.split(":", 1)[-1].strip()
        # Split into individual sentences so each requirement is atomic
        sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", speaker_text) if len(s.strip()) > 18]
        for sent in sentences:
            low = sent.lower()
            if not any(k in low for k in action_keywords):
                continue
            # Clean conversational lead-ins
            cleaned = re.sub(r"^(Sure!|Yes,|Also,|First,|Second,|Sounds good\.?)\s*", "", sent, flags=re.IGNORECASE).strip()
            status = "unclear" if any(v in low for v in ["maybe", "not sure", "something like", "pending"]) else "confirmed"
            priority = "must_have" if any(w in low for w in ["must", "need", "before"]) else ("optional" if "maybe" in low else "should_have")
            deps: list[str] = []
            if "paypal" in low:
                deps.append("PayPal Business account verification (client external dependency)")
            if "stripe" in low:
                deps.append("Active Stripe API keys and webhook secret")
            if "map" in low:
                deps.append("Google Maps API key / geocoding quota")
            if "webhook" in low or "accounting" in low:
                deps.append("Target accounting tool webhook endpoint & auth credentials")

            ac = f"Verified in staging: {cleaned.rstrip('.')} functions without errors across desktop and mobile."
            if "filter" in low:
                ac = "Users can combine the agreed search filters and receive accurate matching listings within 1s."
            elif "mobile" in low:
                ac = "Mobile viewport (iOS Safari & Android Chrome) renders without overlap and passes tap-target checks."
            elif "retry" in low:
                ac = "Failed renewal payments automatically retry per schedule before status downgrade."
            elif "pdf" in low:
                ac = "Every completed transaction generates an accurate downloadable PDF receipt."

            reqs.append(
                RequirementItem(
                    req_id=f"REQ-{idx:03d}",
                    description=cleaned[:220],
                    source_passage=ln[:240],
                    meeting_id=meeting_id,
                    status=status,
                    priority=priority,
                    explicit_or_inferred="explicit",
                    acceptance_criteria=ac,
                    dependencies=deps,
                )
            )
            idx += 1
    if not reqs:
        reqs.append(
            RequirementItem(
                req_id="REQ-001",
                description="Review client goals from meeting transcript and confirm deliverables.",
                source_passage=transcript[:200],
                meeting_id=meeting_id,
                status="unclear",
                priority="must_have",
                explicit_or_inferred="inferred",
            )
        )
    return reqs[:12]


async def run_meeting_to_scope_pipeline(
    transcript: str,
    meeting_id: str,
    project_name: str,
    client_name: str,
    hourly_rate: float,
    currency: str,
    model_override: Optional[str] = None,
    kb_client: Optional[KnowledgeBrainClient] = None,
) -> dict:
    """
    Execute the 5-stage multi-agent pipeline:
    1. TranscriptAnalyst (staged chunked extraction)
    2. ProductFeasibilityAgent (calls Task 1 Knowledge Brain API)
    3. ScopeAgent
    4. EstimationAgent
    5. ProposalReviewAgent
    """
    t0 = time.perf_counter()
    provider = None if model_override == "__fallback__" else _resolve_provider()
    model_used = "offline-pipeline-fallback"
    kb = kb_client or KnowledgeBrainClient()
    total_in_tok = 0
    total_out_tok = 0

    # Stage 1: Transcript Analyst
    chunks = chunk_long_transcript(transcript)
    requirements: list[RequirementItem] = []

    if provider:
        raw_reqs: list[dict] = []
        for idx, ch in enumerate(chunks, start=1):
            data, model_used, in_t, out_t = await _call_llm_json(
                provider,
                model_override,
                system=(
                    "You are the Transcript Analyst agent. Extract client requirements, constraints, and changes.\n"
                    "Keep assumptions separate from explicit client requests. Preserve exact source quotes.\n"
                    "Return ONLY a JSON array of objects with keys: "
                    "description, source_passage, status ('confirmed'|'unclear'|'disputed'), "
                    "priority ('must_have'|'should_have'|'optional'), explicit_or_inferred ('explicit'|'inferred'), "
                    "acceptance_criteria, dependencies (array of strings)."
                ),
                user=f"Meeting chunk {idx}/{len(chunks)}:\n{ch}",
            )
            total_in_tok += in_t
            total_out_tok += out_t
            if isinstance(data, list):
                raw_reqs.extend(data)

        for i, item in enumerate(raw_reqs, start=1):
            requirements.append(
                RequirementItem(
                    req_id=f"REQ-{i:03d}",
                    description=str(item.get("description", "")),
                    source_passage=str(item.get("source_passage", "")),
                    meeting_id=meeting_id,
                    status=item.get("status", "confirmed") if item.get("status") in {"confirmed", "unclear", "disputed"} else "unclear",
                    priority=item.get("priority", "must_have") if item.get("priority") in {"must_have", "should_have", "optional"} else "should_have",
                    explicit_or_inferred=item.get("explicit_or_inferred", "explicit") if item.get("explicit_or_inferred") in {"explicit", "inferred"} else "explicit",
                    acceptance_criteria=str(item.get("acceptance_criteria", "To be confirmed with client.")),
                    dependencies=[str(d) for d in item.get("dependencies", [])],
                )
            )
    else:
        requirements = _heuristic_extract_requirements(transcript, meeting_id)

    # Stage 2: Product Feasibility Agent (calls Task 1 Knowledge Brain API)
    for req in requirements:
        kb_res = await kb.query_feature(req.description)
        if not kb_res.get("available", False):
            req.feasibility = "needs_clarification"
            req.feasibility_notes = kb_res.get("answer", "Knowledge Brain unavailable.")
            continue

        sources = kb_res.get("sources", [])
        req.knowledge_urls = [s["url"] for s in sources[:3] if "url" in s]
        ans = str(kb_res.get("answer", ""))
        status = kb_res.get("status", "insufficient_evidence")

        if status == "insufficient_evidence" or kb_res.get("needs_human"):
            req.feasibility = "potential_custom_development" if "custom" in req.description.lower() or "ai" in req.description.lower() else "needs_clarification"
            req.feasibility_notes = ans[:300]
        elif any(w in ans.lower() for w in ["limitation", "partial", "does not support", "cannot", "only"]):
            req.feasibility = "existing_feature_with_limitation"
            req.feasibility_notes = ans[:300]
        else:
            req.feasibility = "existing_configuration"
            req.feasibility_notes = ans[:300]

    # Stage 3 & 4 & 5: Scope, Estimation, and Proposal
    if provider:
        reqs_json = json.dumps([r.model_dump() for r in requirements], indent=2)

        scope_data, model_used, in_t, out_t = await _call_llm_json(
            provider,
            model_override,
            system=(
                "You are the Scope Agent. Produce a clear Scope of Work JSON from the feasibility-checked requirements.\n"
                "Do not convert unclear requirements into confirmed commitments; put them in open_questions_and_risks.\n"
                "Return ONLY JSON with keys: project_objective, current_problem, agreed_requirements (list), "
                "proposed_solution, deliverables (list), explicit_exclusions (list), assumptions_and_dependencies (list), "
                "acceptance_criteria (list), client_responsibilities (list), open_questions_and_risks (list)."
            ),
            user=f"Project: {project_name} for {client_name}\nRequirements:\n{reqs_json}",
        )
        total_in_tok += in_t
        total_out_tok += out_t
        scope = ScopeOfWork(**scope_data)

        est_data, model_used, in_t, out_t = await _call_llm_json(
            provider,
            model_override,
            system=(
                "You are the Estimation Agent. Break requirements into concrete engineering/configuration tasks.\n"
                "Existing configuration tasks should be small (1-4h); custom development should reflect real effort & uncertainty.\n"
                "Return ONLY a JSON array of objects with keys: task_id, req_id, title, low_hours, likely_hours, high_hours, reasoning, assumptions (list), uncertainty ('low'|'medium'|'high')."
            ),
            user=f"Requirements:\n{reqs_json}",
        )
        total_in_tok += in_t
        total_out_tok += out_t
        tasks = [TaskEstimate(**t) for t in est_data] if isinstance(est_data, list) else []

        total_low = round(sum(t.low_hours for t in tasks), 1)
        total_likely = round(sum(t.likely_hours for t in tasks), 1)
        total_high = round(sum(t.high_hours for t in tasks), 1)
        est_cost = round(total_likely * hourly_rate, 2)

        prop_data, model_used, in_t, out_t = await _call_llm_json(
            provider,
            model_override,
            system=(
                "You are the Proposal & Review Agent. Combine the Scope and Estimates into a client-ready proposal.\n"
                "Ensure consistency: never promise unverified capabilities as guaranteed.\n"
                "Return ONLY JSON with keys: executive_summary, problem_and_solution, scope_and_deliverables (list), "
                "timeline_and_milestones (list), pricing_assumptions (list), exclusions_and_dependencies (list), "
                "risks_and_open_questions (list), next_steps."
            ),
            user=(
                f"Client: {client_name}, Project: {project_name}\n"
                f"Hours: low={total_low}, likely={total_likely}, high={total_high}, Rate={hourly_rate} {currency}\n"
                f"Scope:\n{scope.model_dump_json(indent=2)}"
            ),
        )
        total_in_tok += in_t
        total_out_tok += out_t
        proposal = ProposalDocument(
            **prop_data,
            total_low_hours=total_low,
            total_likely_hours=total_likely,
            total_high_hours=total_high,
            hourly_rate=hourly_rate,
            currency=currency,
            estimated_likely_cost=est_cost,
        )
    else:
        # Offline deterministic synthesis for tests / no-API-key runs
        tasks = []
        for idx, r in enumerate(requirements, start=1):
            if r.feasibility == "existing_configuration":
                low, likely, high, unc = 1.0, 2.0, 3.0, "low"
            elif r.feasibility == "existing_feature_with_limitation":
                low, likely, high, unc = 3.0, 5.0, 8.0, "medium"
            else:
                low, likely, high, unc = 6.0, 10.0, 16.0, "high"
            tasks.append(
                TaskEstimate(
                    task_id=f"TASK-{idx:03d}",
                    req_id=r.req_id,
                    title=f"Implement/Configure: {r.description[:70]}",
                    low_hours=low,
                    likely_hours=likely,
                    high_hours=high,
                    reasoning=f"Feasibility classified as {r.feasibility}.",
                    assumptions=["Client provides staging access and timely feedback."],
                    uncertainty=unc,
                )
            )

        total_low = round(sum(t.low_hours for t in tasks), 1)
        total_likely = round(sum(t.likely_hours for t in tasks), 1)
        total_high = round(sum(t.high_hours for t in tasks), 1)
        est_cost = round(total_likely * hourly_rate, 2)

        scope = ScopeOfWork(
            project_objective=f"Deliver {project_name} improvements for {client_name}.",
            current_problem="Client reported gaps in current workflow and user experience.",
            agreed_requirements=[f"{r.req_id}: {r.description}" for r in requirements if r.status == "confirmed"],
            proposed_solution="Leverage built-in product configuration where supported and scoped custom development for remaining items.",
            deliverables=[t.title for t in tasks],
            explicit_exclusions=["Third-party SaaS licensing fees", "Unscoped post-launch feature requests"],
            assumptions_and_dependencies=["Timely client sign-off on open questions", "Access to production/staging environment"],
            acceptance_criteria=[r.acceptance_criteria or f"{r.req_id} verified in staging" for r in requirements],
            client_responsibilities=["Provide test accounts, branding assets, and UAT sign-off within 5 business days."],
            open_questions_and_risks=[f"{r.req_id} ({r.status}): {r.description}" for r in requirements if r.status != "confirmed" or r.feasibility == "needs_clarification"],
        )
        proposal = ProposalDocument(
            executive_summary=f"Proposal for {client_name} — {project_name}. Estimated likely effort: {total_likely}h ({currency} {est_cost}).",
            problem_and_solution=scope.proposed_solution,
            scope_and_deliverables=scope.deliverables,
            timeline_and_milestones=["Week 1: Discovery & Configuration", "Week 2: Custom Development & QA", "Week 3: UAT & Launch"],
            total_low_hours=total_low,
            total_likely_hours=total_likely,
            total_high_hours=total_high,
            hourly_rate=hourly_rate,
            currency=currency,
            estimated_likely_cost=est_cost,
            pricing_assumptions=[f"Standard rate of {hourly_rate} {currency}/hour", "Taxes excluded", "Estimate subject to change after open questions are resolved"],
            exclusions_and_dependencies=scope.explicit_exclusions + scope.assumptions_and_dependencies,
            risks_and_open_questions=scope.open_questions_and_risks,
            next_steps="Review and approve this proposal to lock the baseline scope.",
        )

    latency_ms = int((time.perf_counter() - t0) * 1000)
    cost_usd = estimate_cost(model_used, total_in_tok, total_out_tok) if provider else 0.0

    return {
        "requirements": [r.model_dump() for r in requirements],
        "tasks": [t.model_dump() for t in tasks],
        "scope": scope.model_dump(),
        "proposal": proposal.model_dump(),
        "model_used": model_used,
        "latency_ms": latency_ms,
        "cost_usd": cost_usd,
    }

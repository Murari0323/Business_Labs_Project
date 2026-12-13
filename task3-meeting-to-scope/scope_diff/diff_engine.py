import re
from app.models import ScopeDiffItem, ScopeDiffReport


def _token_set(text: str) -> set[str]:
    return set(re.findall(r"[a-z0-9]{3,}", text.lower()))


def _similarity(a: str, b: str) -> float:
    ta = _token_set(a)
    tb = _token_set(b)
    if not ta or not tb:
        return 0.0
    return len(ta & tb) / len(ta | tb)


def compare_against_baseline(
    baseline_version: int,
    baseline_reqs: list[dict],
    baseline_tasks: list[dict],
    new_version: int,
    new_reqs: list[dict],
    new_tasks: list[dict],
) -> ScopeDiffReport:
    """
    Compare follow-up meeting requirements & estimates against the approved baseline.
    Flags added, modified, removed, and potentially out-of-scope requests.
    """
    items: list[ScopeDiffItem] = []
    matched_baseline: set[str] = set()

    for nr in new_reqs:
        desc = nr.get("description", "")
        best_match = None
        best_sim = 0.0
        for br in baseline_reqs:
            sim = _similarity(desc, br.get("description", ""))
            if sim > best_sim:
                best_sim = sim
                best_match = br

        if best_match and best_sim >= 0.45:
            matched_baseline.add(best_match["req_id"])
            if best_sim < 0.85 or nr.get("status") != best_match.get("status"):
                items.append(
                    ScopeDiffItem(
                        change_type="modified",
                        req_id=nr["req_id"],
                        summary=f"Modified from baseline {best_match['req_id']}: {desc}",
                        impact_notes="Reassess acceptance criteria and task hours.",
                        requires_extra_quote=False,
                    )
                )
        else:
            is_oos = nr.get("feasibility") in {"potential_custom_development", "needs_clarification"} or "new" in desc.lower() or "add" in desc.lower()
            items.append(
                ScopeDiffItem(
                    change_type="out_of_scope" if is_oos else "added",
                    req_id=nr["req_id"],
                    summary=desc,
                    impact_notes="Not in approved baseline; requires change order / extra quote." if is_oos else "Added requirement.",
                    requires_extra_quote=is_oos,
                )
            )

    for br in baseline_reqs:
        if br["req_id"] not in matched_baseline:
            items.append(
                ScopeDiffItem(
                    change_type="removed",
                    req_id=br["req_id"],
                    summary=f"Removed or no longer requested: {br.get('description', '')}",
                    impact_notes="Remove from deliverables and reduce estimate.",
                    requires_extra_quote=False,
                )
            )

    base_hours = sum(float(t.get("likely_hours", 0)) for t in baseline_tasks)
    new_hours = sum(float(t.get("likely_hours", 0)) for t in new_tasks)
    delta = round(new_hours - base_hours, 1)

    return ScopeDiffReport(
        baseline_version=baseline_version,
        new_version=new_version,
        items=items,
        delta_likely_hours=delta,
        summary=f"Compared v{new_version} against approved baseline v{baseline_version}: {len(items)} change(s), {delta:+.1f}h likely effort delta.",
    )

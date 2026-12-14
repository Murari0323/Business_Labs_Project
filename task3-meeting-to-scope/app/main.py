import json
import uuid
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from agents.pipeline import run_meeting_to_scope_pipeline
from app.config import settings
from app.db import MeetingScopeDB, utc_now_iso
from app.models import AnalyzeTranscriptRequest, ApproveVersionRequest
from scope_diff.diff_engine import compare_against_baseline


db = MeetingScopeDB()

app = FastAPI(
    title="AI Tech Consultant — Task 3: Meeting to Scope API",
    version="1.0.0",
    description="Multi-agent transcript analysis, Task 1 feasibility checks, estimation, scope diffing, and human approval.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
async def health() -> dict:
    with db.connect() as conn:
        proj_count = conn.execute("SELECT COUNT(*) FROM projects").fetchone()[0]
    return {"status": "ok", "service": "meeting-to-scope", "projects": int(proj_count)}


@app.get("/projects")
async def list_projects() -> dict:
    with db.connect() as conn:
        rows = conn.execute("SELECT * FROM projects ORDER BY updated_at DESC").fetchall()
    return {"projects": [dict(r) for r in rows]}


@app.get("/projects/{project_id}")
async def get_project(project_id: str) -> dict:
    with db.connect() as conn:
        proj = conn.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
    if not proj:
        raise HTTPException(status_code=404, detail="Project not found")
    return {
        "project": dict(proj),
        "versions": db.get_project_versions(project_id),
    }


@app.post("/analyze")
async def analyze_transcript(req: AnalyzeTranscriptRequest) -> dict:
    now = utc_now_iso()
    project_id = req.project_id or f"proj_{uuid.uuid4().hex[:8]}"
    transcript_id = f"tr_{uuid.uuid4().hex[:8]}"
    hourly_rate = req.hourly_rate or settings.default_hourly_rate
    currency = req.currency or settings.default_currency

    with db.connect() as conn:
        existing = conn.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
        if not existing:
            conn.execute(
                "INSERT INTO projects (id, name, client_name, approved_version, latest_version, created_at, updated_at) VALUES (?, ?, ?, NULL, 0, ?, ?)",
                (project_id, req.project_name, req.client_name, now, now),
            )
            new_version = 1
            approved_version = None
        else:
            new_version = int(existing["latest_version"]) + 1
            approved_version = existing["approved_version"]

        conn.execute(
            "INSERT INTO transcripts (id, project_id, meeting_title, meeting_date, raw_transcript, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (transcript_id, project_id, req.meeting_title, req.meeting_date, req.transcript, now),
        )

    try:
        result = await run_meeting_to_scope_pipeline(
            transcript=req.transcript,
            meeting_id=transcript_id,
            project_name=req.project_name,
            client_name=req.client_name,
            hourly_rate=hourly_rate,
            currency=currency,
            model_override=req.model_override,
        )
    except Exception:
        # Resilient fallback if external LLM hits quota/timeout so /analyze never returns HTTP 500
        result = await run_meeting_to_scope_pipeline(
            transcript=req.transcript,
            meeting_id=transcript_id,
            project_name=req.project_name,
            client_name=req.client_name,
            hourly_rate=hourly_rate,
            currency=currency,
            model_override="__fallback__",
        )

    diff_dict = None
    if approved_version is not None:
        versions = db.get_project_versions(project_id)
        baseline = next((v for v in versions if v["version_number"] == approved_version), None)
        if baseline:
            diff_report = compare_against_baseline(
                baseline_version=approved_version,
                baseline_reqs=baseline["requirements"],
                baseline_tasks=baseline["tasks"],
                new_version=new_version,
                new_reqs=result["requirements"],
                new_tasks=result["tasks"],
            )
            diff_dict = diff_report.model_dump()

    ver_id = f"ver_{uuid.uuid4().hex[:10]}"
    with db.connect() as conn:
        conn.execute(
            """
            INSERT INTO scope_versions (
                id, project_id, version_number, transcript_id, requirements_json, tasks_json,
                scope_json, proposal_json, diff_json, approval_status, model_used, latency_ms, cost_usd, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_approval', ?, ?, ?, ?)
            """,
            (
                ver_id,
                project_id,
                new_version,
                transcript_id,
                json.dumps(result["requirements"]),
                json.dumps(result["tasks"]),
                json.dumps(result["scope"]),
                json.dumps(result["proposal"]),
                json.dumps(diff_dict) if diff_dict else None,
                result["model_used"],
                result["latency_ms"],
                result["cost_usd"],
                utc_now_iso(),
            ),
        )
        conn.execute(
            "UPDATE projects SET latest_version = ?, updated_at = ? WHERE id = ?",
            (new_version, utc_now_iso(), project_id),
        )

    return {
        "project_id": project_id,
        "version_number": new_version,
        "approval_status": "pending_approval",
        "diff": diff_dict,
        **result,
    }


@app.post("/projects/{project_id}/versions/{version_number}/approve")
async def approve_version(project_id: str, version_number: int, req: ApproveVersionRequest) -> dict:
    now = utc_now_iso()
    with db.connect() as conn:
        row = conn.execute(
            "SELECT * FROM scope_versions WHERE project_id = ? AND version_number = ?",
            (project_id, version_number),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Scope version not found")
        conn.execute(
            """
            UPDATE scope_versions
            SET approval_status = 'approved', approved_by = ?, approval_notes = ?, approved_at = ?
            WHERE project_id = ? AND version_number = ?
            """,
            (req.reviewer, req.notes, now, project_id, version_number),
        )
        conn.execute(
            "UPDATE projects SET approved_version = ?, updated_at = ? WHERE id = ?",
            (version_number, now, project_id),
        )
    return {
        "project_id": project_id,
        "version_number": version_number,
        "approval_status": "approved",
        "approved_by": req.reviewer,
        "approved_at": now,
    }


@app.get("/projects/{project_id}/versions/{version_number}/deliverable")
async def get_client_deliverable(project_id: str, version_number: int) -> dict:
    """Block client delivery unless a human reviewer has approved this version."""
    versions = db.get_project_versions(project_id)
    ver = next((v for v in versions if v["version_number"] == version_number), None)
    if not ver:
        raise HTTPException(status_code=404, detail="Scope version not found")
    if ver["approval_status"] != "approved":
        raise HTTPException(
            status_code=403,
            detail="Human approval required before this scope or proposal can be sent to the client.",
        )
    return {
        "project_id": project_id,
        "version_number": version_number,
        "approved_by": ver["approved_by"],
        "approved_at": ver["approved_at"],
        "scope": ver["scope"],
        "proposal": ver["proposal"],
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("app.main:app", host="0.0.0.0", port=settings.task3_port, reload=False)

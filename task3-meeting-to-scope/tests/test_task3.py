import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi.testclient import TestClient
from agents.pipeline import chunk_long_transcript
from app.db import MeetingScopeDB
from app.main import app
from scope_diff.diff_engine import compare_against_baseline


def test_long_transcript_chunking_preserves_overlap():
    lines = [f"Speaker {i % 2}: Requirement line number {i} with enough text to test chunking." for i in range(120)]
    transcript = "\n".join(lines)
    chunks = chunk_long_transcript(transcript, max_chars=1200, overlap_lines=2)
    assert len(chunks) > 2
    # Last line of chunk 0 should appear in chunk 1 due to overlap
    last_line_c0 = chunks[0].splitlines()[-1]
    assert last_line_c0 in chunks[1]


def test_scope_diff_detects_added_removed_modified_and_out_of_scope():
    baseline_reqs = [
        {"req_id": "REQ-001", "description": "Add specialty and insurance search filters", "status": "confirmed"},
        {"req_id": "REQ-002", "description": "Fix mobile header logo overlap", "status": "confirmed"},
        {"req_id": "REQ-003", "description": "Clinic self-service hours editing", "status": "confirmed"},
    ]
    baseline_tasks = [
        {"task_id": "T1", "likely_hours": 4.0},
        {"task_id": "T2", "likely_hours": 3.0},
        {"task_id": "T3", "likely_hours": 6.0},
    ]
    new_reqs = [
        {"req_id": "REQ-001", "description": "Add specialty and insurance search filters", "status": "confirmed"},
        {"req_id": "REQ-002", "description": "Fix mobile header logo overlap with sticky bottom filter drawer", "status": "confirmed"},
        {"req_id": "REQ-004", "description": "Add interactive map view with clinic pins", "status": "confirmed", "feasibility": "potential_custom_development"},
    ]
    new_tasks = [
        {"task_id": "T1", "likely_hours": 4.0},
        {"task_id": "T2", "likely_hours": 8.0},
        {"task_id": "T4", "likely_hours": 14.0},
    ]
    diff = compare_against_baseline(1, baseline_reqs, baseline_tasks, 2, new_reqs, new_tasks)
    types = {item.change_type for item in diff.items}
    assert "out_of_scope" in types
    assert "removed" in types
    assert "modified" in types
    assert diff.delta_likely_hours == 13.0


def test_human_approval_gate_blocks_unapproved_deliverable(tmp_path, monkeypatch):
    test_db = MeetingScopeDB(str(tmp_path / "test_scope.db"))
    import app.main as main_mod
    monkeypatch.setattr(main_mod, "db", test_db)

    client = TestClient(app)
    transcript = Path(__file__).resolve().parents[1] / "transcripts" / "meeting_a.txt"
    resp = client.post(
        "/analyze",
        json={
            "project_name": "LocalHealthDir Phase 1",
            "client_name": "LocalHealthDir",
            "meeting_title": "Meeting A",
            "transcript": transcript.read_text(encoding="utf-8"),
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    pid = data["project_id"]
    ver = data["version_number"]
    assert data["approval_status"] == "pending_approval"

    # Unapproved deliverable must return 403
    blocked = client.get(f"/projects/{pid}/versions/{ver}/deliverable")
    assert blocked.status_code == 403

    # Approve version
    app_resp = client.post(
        f"/projects/{pid}/versions/{ver}/approve",
        json={"reviewer": "senior_consultant", "notes": "Looks good"},
    )
    assert app_resp.status_code == 200

    # Now deliverable is accessible
    ok = client.get(f"/projects/{pid}/versions/{ver}/deliverable")
    assert ok.status_code == 200
    assert ok.json()["approved_by"] == "senior_consultant"

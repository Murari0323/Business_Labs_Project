import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator, Optional

from app.config import settings


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class MeetingScopeDB:
    def __init__(self, db_path: Optional[str] = None) -> None:
        self.db_path = Path(db_path or settings.task3_db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(str(self.db_path), timeout=30.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA foreign_keys=ON;")
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def _init_schema(self) -> None:
        with self.connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS projects (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    client_name TEXT NOT NULL,
                    approved_version INTEGER,
                    latest_version INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS transcripts (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL,
                    meeting_title TEXT NOT NULL,
                    meeting_date TEXT NOT NULL,
                    raw_transcript TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS scope_versions (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL,
                    version_number INTEGER NOT NULL,
                    transcript_id TEXT NOT NULL,
                    requirements_json TEXT NOT NULL,
                    tasks_json TEXT NOT NULL,
                    scope_json TEXT NOT NULL,
                    proposal_json TEXT NOT NULL,
                    diff_json TEXT,
                    approval_status TEXT NOT NULL DEFAULT 'pending_approval',
                    approved_by TEXT,
                    approval_notes TEXT,
                    approved_at TEXT,
                    model_used TEXT NOT NULL,
                    latency_ms INTEGER NOT NULL,
                    cost_usd REAL NOT NULL,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
                );
                """
            )

    def get_project_versions(self, project_id: str) -> list[dict]:
        with self.connect() as conn:
            proj = conn.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
            if not proj:
                return []
            rows = conn.execute(
                "SELECT * FROM scope_versions WHERE project_id = ? ORDER BY version_number DESC",
                (project_id,),
            ).fetchall()
        result = []
        for r in rows:
            result.append(
                {
                    "id": r["id"],
                    "project_id": r["project_id"],
                    "version_number": r["version_number"],
                    "transcript_id": r["transcript_id"],
                    "requirements": json.loads(r["requirements_json"]),
                    "tasks": json.loads(r["tasks_json"]),
                    "scope": json.loads(r["scope_json"]),
                    "proposal": json.loads(r["proposal_json"]),
                    "diff": json.loads(r["diff_json"]) if r["diff_json"] else None,
                    "approval_status": r["approval_status"],
                    "approved_by": r["approved_by"],
                    "approval_notes": r["approval_notes"],
                    "approved_at": r["approved_at"],
                    "model_used": r["model_used"],
                    "latency_ms": r["latency_ms"],
                    "cost_usd": r["cost_usd"],
                    "created_at": r["created_at"],
                }
            )
        return result

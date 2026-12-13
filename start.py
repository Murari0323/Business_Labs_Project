"""One-command launcher for all three AI Tech Consultant services."""
import os
import signal
import subprocess
import sys
import time
from pathlib import Path


ROOT = Path(__file__).resolve().parent


def load_root_env() -> dict[str, str]:
    env = os.environ.copy()
    env_file = ROOT / ".env"
    if env_file.exists():
        for raw_line in env_file.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            env[k.strip()] = v.strip()
    return env


def main() -> None:
    procs: list[subprocess.Popen] = []
    env = load_root_env()

    t1_py = ROOT / "task1-knowledge-brain" / ".venv" / "Scripts" / "python.exe"
    if not t1_py.exists():
        t1_py = Path(sys.executable)

    t3_py = ROOT / "task3-meeting-to-scope" / ".venv" / "Scripts" / "python.exe"
    if not t3_py.exists():
        t3_py = Path(sys.executable)

    npm_cmd = "npm.cmd" if os.name == "nt" else "npm"

    print("Starting Task 1 (Knowledge Brain) on http://localhost:8001 ...")
    procs.append(
        subprocess.Popen(
            [str(t1_py), "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8001"],
            cwd=str(ROOT / "task1-knowledge-brain"),
            env=env,
        )
    )

    print("Starting Task 3 (Meeting to Scope) on http://localhost:8003 ...")
    procs.append(
        subprocess.Popen(
            [str(t3_py), "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8003"],
            cwd=str(ROOT / "task3-meeting-to-scope"),
            env=env,
        )
    )

    print("Starting Task 2 (Inbox Agent & Unified UI) on http://localhost:3000 ...")
    procs.append(
        subprocess.Popen(
            [npm_cmd, "run", "dev"],
            cwd=str(ROOT / "task2-inbox-agent"),
            env=env,
        )
    )

    print("\nAll services launched:")
    print("  Unified Web UI : http://localhost:3000")
    print("  Task 1 API Docs: http://localhost:8001/docs")
    print("  Task 3 API Docs: http://localhost:8003/docs")
    print("Press Ctrl+C to stop all services.\n")

    def shutdown(*_):
        for p in procs:
            if p.poll() is None:
                p.terminate()
        sys.exit(0)

    signal.signal(signal.SIGINT, shutdown)
    signal.signal(signal.SIGTERM, shutdown)

    try:
        while True:
            for p in procs:
                if p.poll() is not None:
                    print(f"Process exited with code {p.returncode}; shutting down.")
                    shutdown()
            time.sleep(1)
    except KeyboardInterrupt:
        shutdown()


if __name__ == "__main__":
    main()

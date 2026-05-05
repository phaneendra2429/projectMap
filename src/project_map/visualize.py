"""Launch API server + Vite dev server for the UI."""

from __future__ import annotations

import os
import shutil
import signal
import subprocess
import sys
import time
from pathlib import Path

from rich.console import Console


def _repo_root_package() -> Path:
    """`src/project_map/visualize.py` → repository root."""
    return Path(__file__).resolve().parents[2]


def _npm_cmd() -> str:
    exe = shutil.which("npm.cmd") or shutil.which("npm") or "npm"
    return exe


def run_visualize(
    target: Path,
    *,
    api_host: str = "127.0.0.1",
    api_port: int = 8765,
    console: Console | None = None,
) -> None:
    con = console or Console()
    repo_analyzed = target.resolve()
    graph = repo_analyzed / "project-map" / "graph.json"
    if not graph.is_file():
        con.print(
            f"[red]Missing {graph.as_posix()}[/red]. Run `project-map analyze {repo_analyzed.as_posix()}` first."
        )
        raise SystemExit(1)

    ui_dir = _repo_root_package() / "ui"
    if not (ui_dir / "package.json").is_file():
        con.print(f"[red]UI not found at {ui_dir.as_posix()}[/red]")
        raise SystemExit(1)

    env_api = os.environ.copy()
    env_api["PROJECT_MAP_TARGET"] = str(repo_analyzed)

    con.print(f"[bold]Starting API[/bold] on http://{api_host}:{api_port} for [cyan]{repo_analyzed.as_posix()}[/cyan]")
    proc_api = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "uvicorn",
            "project_map.serve:app",
            "--host",
            api_host,
            "--port",
            str(api_port),
        ],
        env=env_api,
        cwd=str(_repo_root_package()),
    )

    env_ui = os.environ.copy()
    env_ui["VITE_PROJECT_MAP_API"] = f"http://{api_host}:{api_port}"

    con.print("[bold]Starting UI[/bold] (Vite)...")
    try:
        subprocess.check_call([_npm_cmd(), "run", "dev", "--", "--host", api_host, "--port", "5173"], cwd=str(ui_dir), env=env_ui)
    finally:
        if proc_api.poll() is None:
            proc_api.send_signal(signal.SIGTERM)
            try:
                proc_api.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc_api.kill()
            time.sleep(0.2)


if __name__ == "__main__":
    run_visualize(Path("."))

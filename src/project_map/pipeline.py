"""End-to-end analyze: scan → parse → graph → metadata → JSON."""

from __future__ import annotations

import json
from pathlib import Path

from rich.console import Console

from project_map.entry_points import collect_entry_points, detect_python_main_files
from project_map.execution_info import build_python_execution
from project_map.graph_builder import build_graph
from project_map.parser import parse_all
from project_map.primary_entry import resolve_primary_entry
from project_map.scanner import scan_repo


def run_analyze(
    root: Path,
    *,
    console: Console | None = None,
    granularity: str = "file",
    max_file_bytes: int = 512 * 1024,
    max_workers: int | None = None,
) -> Path:
    con = console or Console()
    root = root.resolve()
    out_dir = root / "project-map"
    out_dir.mkdir(parents=True, exist_ok=True)

    con.print("[bold]Scanning files...[/bold]")
    files = scan_repo(root, max_file_bytes=max_file_bytes)
    (out_dir / "files.json").write_text(
        json.dumps({"files": files}, indent=2) + "\n",
        encoding="utf-8",
    )

    con.print("[bold]Parsing AST...[/bold]")
    parsed = parse_all(root, files, max_workers=max_workers)

    con.print("[bold]Building graph...[/bold]")
    graph = build_graph(parsed, granularity=granularity)
    (out_dir / "graph.json").write_text(json.dumps(graph, indent=2) + "\n", encoding="utf-8")

    con.print("[bold]Detecting entry points...[/bold]")
    entry_points = collect_entry_points(root, files)
    main_py = detect_python_main_files(root, files)
    py_exec = build_python_execution(root, files, main_py)
    primary, start_reason = resolve_primary_entry(graph, entry_points, py_exec)
    meta_out: dict = {"entry_points": entry_points, "python_execution": py_exec}
    if primary is not None:
        meta_out["primary_entry"] = primary
    if start_reason is not None:
        meta_out["start_here_reason"] = start_reason
    (out_dir / "metadata.json").write_text(json.dumps(meta_out, indent=2) + "\n", encoding="utf-8")

    con.print("[bold]Writing parsed summary...[/bold]")
    parsed_payload = [p.to_json_dict() for p in parsed]
    (out_dir / "parsed.json").write_text(json.dumps(parsed_payload, indent=2) + "\n", encoding="utf-8")

    con.print(f"[green]Done.[/green] Wrote outputs to [cyan]{out_dir.as_posix()}[/cyan]")
    return out_dir

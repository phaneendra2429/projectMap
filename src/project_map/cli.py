"""Typer CLI: analyze, visualize, serve, explain."""

from __future__ import annotations

from pathlib import Path

import typer
from rich.console import Console

from project_map.ai_explain import explain_from_disk
from project_map.pipeline import run_analyze
from project_map.visualize import run_visualize

app = typer.Typer(no_args_is_help=True, help="Generate and explore a project dependency map.")

console = Console()


@app.command()
def analyze(
    path: Path = typer.Argument(Path("."), exists=True, file_okay=False, readable=True),
    granularity: str = typer.Option("file", "--granularity", help="file or symbols"),
    max_file_kb: int = typer.Option(512, "--max-file-kb", help="Skip larger source files."),
    workers: int | None = typer.Option(None, "--workers", help="Parser thread pool size."),
) -> None:
    """Scan and parse PATH, writing JSON under PATH/project-map/."""
    g = granularity.lower().strip()
    if g not in {"file", "symbols"}:
        raise typer.BadParameter("granularity must be file or symbols")
    run_analyze(
        path,
        console=console,
        granularity=g,
        max_file_bytes=max_file_kb * 1024,
        max_workers=workers,
    )


@app.command()
def visualize(
    path: Path = typer.Argument(Path("."), exists=True, file_okay=False, readable=True),
    api_port: int = typer.Option(8765, "--api-port"),
) -> None:
    """Open the React graph UI (runs API + Vite dev server)."""
    run_visualize(path, api_port=api_port, console=console)


@app.command()
def serve(
    path: Path = typer.Argument(Path("."), exists=True, file_okay=False, readable=True),
    host: str = typer.Option("127.0.0.1", "--host"),
    port: int = typer.Option(8765, "--port"),
) -> None:
    """Run HTTP API only (for wiring a separate Vite dev server)."""
    import os

    import uvicorn

    os.environ["PROJECT_MAP_TARGET"] = str(path.resolve())
    uvicorn.run("project_map.serve:app", host=host, port=port)


@app.command()
def explain(
    path: Path = typer.Argument(..., exists=True, file_okay=False, readable=True),
    file: str = typer.Argument(..., help="Path relative to repo root, e.g. src/app.ts"),
) -> None:
    """Print an AI explanation for one file (configure PROJECT_MAP_AI_PROVIDER)."""
    text = explain_from_disk(path.resolve(), file.replace("\\", "/"))
    console.print(text)


def main() -> None:
    app()


if __name__ == "__main__":
    main()

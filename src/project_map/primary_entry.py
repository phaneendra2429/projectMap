"""Recommended \"start here\" file for onboarding (heuristic)."""

from __future__ import annotations


def _file_node_ids(graph: dict) -> set[str]:
    return {n["id"] for n in graph.get("nodes", []) if n.get("type") == "file"}


def _in_degree_hub(graph: dict, file_ids: set[str]) -> str | None:
    """File id with most inbound import edges among scanned graph files."""
    counts: dict[str, int] = {fid: 0 for fid in file_ids}
    for e in graph.get("edges", []):
        if e.get("kind") != "import":
            continue
        t = e.get("to")
        if isinstance(t, str) and t in counts:
            counts[t] += 1
    if not counts or max(counts.values()) == 0:
        return None
    return max(counts.items(), key=lambda kv: (kv[1], kv[0]))[0]


def resolve_primary_entry(
    graph: dict,
    entry_points: list[str],
    python_execution: dict,
) -> tuple[str | None, str | None]:
    """
    Pick a single file id from the graph to recommend as the onboarding start.

    Order: first resolved console script file, first heuristic entry point in graph,
    else most-imported file hub.
    """
    file_ids = _file_node_ids(graph)
    if not file_ids:
        return None, None

    for row in python_execution.get("console_scripts") or []:
        rf = row.get("resolved_file")
        if isinstance(rf, str) and rf in file_ids:
            return (
                rf,
                "This file is the packaged CLI entry from pyproject.toml [project.scripts]—a strong default place to start.",
            )

    for ep in entry_points:
        if ep in file_ids:
            return (
                ep,
                "Heuristic entry point (common bootstrap name or Python __main__ guard). Open the console scripts list below if this repo uses a packaged command instead.",
            )

    hub = _in_degree_hub(graph, file_ids)
    if hub:
        return (
            hub,
            "No explicit entry was detected; this file is imported the most in the scanned graph—often a core module worth reading next.",
        )
    return None, None

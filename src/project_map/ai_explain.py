"""Generate a short natural-language summary for a file (OpenAI or Ollama)."""

from __future__ import annotations

import json
import os
from pathlib import Path

import httpx


def _truncate(text: str, max_chars: int = 12000) -> str:
    if len(text) <= max_chars:
        return text
    return text[: max_chars // 2] + "\n\n...[truncated]...\n\n" + text[-max_chars // 2 :]


def build_prompt(
    rel_path: str,
    file_excerpt: str,
    dependencies: list[str],
    dependents: list[str],
) -> str:
    deps = ", ".join(dependencies[:40]) or "(none resolved)"
    dents = ", ".join(dependents[:40]) or "(none resolved)"
    return (
        f"File: {rel_path}\n"
        f"Dependencies (imports into this file): {deps}\n"
        f"Dependents (files that import this file): {dents}\n\n"
        "Source excerpt:\n"
        f"{file_excerpt}\n\n"
        "Reply in 3–6 short sentences. Cover: (1) purpose, (2) role in the system, "
        "(3) how it is typically used, referencing dependencies/dependents when helpful. "
        "Do not use markdown headings."
    )


async def explain_file_async(
    root: Path,
    rel_path: str,
    dependencies: list[str],
    dependents: list[str],
) -> str:
    provider = (os.environ.get("PROJECT_MAP_AI_PROVIDER") or "none").lower().strip()
    path = (root / rel_path).resolve()
    if not str(path).startswith(str(root.resolve())):
        return "Invalid path."
    try:
        raw = path.read_text(encoding="utf-8", errors="replace")
    except OSError as e:
        return f"Could not read file: {e}"

    excerpt = _truncate(raw)
    prompt = build_prompt(rel_path, excerpt, dependencies, dependents)

    if provider in {"", "none", "off"}:
        return (
            "AI explanation is disabled. Set PROJECT_MAP_AI_PROVIDER=openai or ollama "
            "(and configure API keys / base URL)."
        )

    if provider == "openai":
        key = os.environ.get("OPENAI_API_KEY") or os.environ.get("PROJECT_MAP_OPENAI_API_KEY")
        if not key:
            return "Set OPENAI_API_KEY (or PROJECT_MAP_OPENAI_API_KEY)."
        base = os.environ.get("OPENAI_BASE_URL") or os.environ.get("PROJECT_MAP_OPENAI_BASE_URL") or "https://api.openai.com/v1"
        model = os.environ.get("OPENAI_MODEL") or os.environ.get("PROJECT_MAP_OPENAI_MODEL") or "gpt-4o-mini"
        async with httpx.AsyncClient(timeout=60.0) as client:
            r = await client.post(
                f"{base.rstrip('/')}/chat/completions",
                headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
                json={
                    "model": model,
                    "messages": [{"role": "user", "content": prompt}],
                    "temperature": 0.3,
                },
            )
            r.raise_for_status()
            data = r.json()
        return data["choices"][0]["message"]["content"].strip()

    if provider == "ollama":
        host = os.environ.get("OLLAMA_HOST") or "http://127.0.0.1:11434"
        model = os.environ.get("OLLAMA_MODEL") or os.environ.get("PROJECT_MAP_OLLAMA_MODEL") or "llama3.2"
        async with httpx.AsyncClient(timeout=120.0) as client:
            r = await client.post(
                f"{host.rstrip('/')}/api/generate",
                json={"model": model, "prompt": prompt, "stream": False},
            )
            r.raise_for_status()
            data = r.json()
        return (data.get("response") or "").strip()

    return f"Unknown PROJECT_MAP_AI_PROVIDER={provider!r}."


def explain_file_sync(
    root: Path,
    rel_path: str,
    dependencies: list[str],
    dependents: list[str],
) -> str:
    import asyncio

    return asyncio.run(explain_file_async(root, rel_path, dependencies, dependents))


def load_graph_indices(root: Path) -> tuple[list[dict], dict[str, set[str]], dict[str, set[str]]]:
    """Return edges and adjacency maps for import edges."""
    gpath = root / "project-map" / "graph.json"
    data = json.loads(gpath.read_text(encoding="utf-8"))
    edges = list(data.get("edges") or [])
    deps_map: dict[str, set[str]] = {}
    dents_map: dict[str, set[str]] = {}
    for e in edges:
        if e.get("kind") != "import":
            continue
        a, b = e["from"], e["to"]
        deps_map.setdefault(a, set()).add(b)
        dents_map.setdefault(b, set()).add(a)
    return edges, deps_map, dents_map


def deps_for(rel: str, deps_map: dict[str, set[str]]) -> list[str]:
    return sorted(deps_map.get(rel, ()))


def dents_for(rel: str, dents_map: dict[str, set[str]]) -> list[str]:
    return sorted(dents_map.get(rel, ()))


def explain_from_disk(root: Path, rel_path: str) -> str:
    _, deps_map, dents_map = load_graph_indices(root)
    return explain_file_sync(root, rel_path, deps_for(rel_path, deps_map), dents_for(rel_path, dents_map))

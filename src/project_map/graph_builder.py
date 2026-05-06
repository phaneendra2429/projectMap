"""Build dependency graph from parsed files."""

from __future__ import annotations

import posixpath
from pathlib import Path

from project_map.parser import ParsedFile


def _try_candidates(stem: str, file_set: set[str]) -> str | None:
    """
    Map a slash-separated module stem to a scanned path.

    Tries the stem as-is and under ``src/`` (PEP 517 src layout), with common
    extensions and ``index.*`` directory entries.
    """
    stems: list[str] = [stem]
    if not stem.startswith("src/"):
        stems.append(f"src/{stem}")

    for base in stems:
        if base in file_set:
            return base
        for ext in (".ts", ".tsx", ".js", ".jsx", ".py"):
            c = f"{base}{ext}"
            if c in file_set:
                return c
        for ext in (".ts", ".tsx", ".js", ".jsx", ".py"):
            c = f"{base}/index{ext}"
            if c in file_set:
                return c
    return None


def _resolve_relative(source_file: str, spec: str, file_set: set[str]) -> str | None:
    spec = spec.split("?", 1)[0].split("#", 1)[0]
    if not spec.startswith("."):
        return None
    base_dir = posixpath.dirname(source_file)
    target = posixpath.normpath(posixpath.join(base_dir, spec))
    return _try_candidates(target, file_set)


def _resolve_python_import(source_file: str, spec: str, file_set: set[str]) -> str | None:
    spec = spec.strip()
    if not spec or spec == ".":
        return None

    base_dir = posixpath.dirname(source_file)
    if spec.startswith("."):
        i = 0
        while i < len(spec) and spec[i] == ".":
            i += 1
        level = i
        mod = spec[i:]
        if not mod:
            return None
        parent = base_dir
        for _ in range(max(level - 1, 0)):
            parent = posixpath.dirname(parent)
        stem = posixpath.join(parent, *mod.split("."))
        return _try_candidates(stem, file_set)

    stem = posixpath.normpath(spec.replace(".", "/"))
    return _try_candidates(stem, file_set)


def _resolve_js_spec(source_file: str, spec: str, file_set: set[str]) -> str | None:
    spec = spec.split("?", 1)[0].split("#", 1)[0]
    if spec.startswith("."):
        return _resolve_relative(source_file, spec, file_set)
    return None


def resolve_import_target(source_file: str, spec: str, file_set: set[str]) -> str | None:
    suf = Path(source_file).suffix.lower()
    if suf == ".py":
        return _resolve_python_import(source_file, spec, file_set)
    return _resolve_js_spec(source_file, spec, file_set)


def build_graph(
    parsed: list[ParsedFile],
    *,
    granularity: str = "file",
) -> dict:
    file_set = {p.file for p in parsed if not p.skipped}
    nodes: list[dict] = []
    edges: list[dict] = []
    edge_keys: set[tuple[str, str, str]] = set()

    for rel in sorted(file_set):
        label = Path(rel).name
        entry: dict = {"id": rel, "type": "file", "label": label}
        nodes.append(entry)

    for item in parsed:
        if item.skipped or item.error:
            continue
        src = item.file
        for spec in item.imports:
            tgt = resolve_import_target(src, spec, file_set)
            if not tgt:
                continue
            key = (src, tgt, "import")
            if key in edge_keys:
                continue
            edge_keys.add(key)
            edges.append({"from": src, "to": tgt, "kind": "import"})

    if granularity == "symbols":
        sym_nodes: list[dict] = []
        sym_edges: list[dict] = []
        for item in parsed:
            if item.skipped:
                continue
            rel = item.file
            for cname in item.classes:
                sid = f"{rel}#class:{cname}"
                sym_nodes.append({"id": sid, "type": "class", "label": cname, "parent_file": rel})
                sym_edges.append({"from": rel, "to": sid, "kind": "contains"})
            for fname in item.functions:
                sid = f"{rel}#fn:{fname}"
                sym_nodes.append({"id": sid, "type": "function", "label": fname, "parent_file": rel})
                sym_edges.append({"from": rel, "to": sid, "kind": "contains"})

        nodes.extend(sym_nodes)
        edges.extend(sym_edges)

    return {"nodes": nodes, "edges": edges}

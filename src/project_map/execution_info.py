"""Python execution metadata from pyproject.toml and scanned files."""

from __future__ import annotations

import posixpath
import tomllib
from pathlib import Path


def _normalize_posix(path: str) -> str:
    return path.replace("\\", "/")


def resolve_module_to_scanned_file(module: str, file_set: frozenset[str]) -> str | None:
    """Map dotted module (e.g. project_map.cli) to a path in the scan set."""
    if not module:
        return None
    rel = module.replace(".", "/")
    candidates = [
        f"{rel}.py",
        posixpath.join(rel, "__init__.py"),
        posixpath.join("src", f"{rel}.py"),
        posixpath.join("src", rel, "__init__.py"),
    ]
    for c in candidates:
        c = _normalize_posix(c)
        if c in file_set:
            return c
    return None


def parse_console_scripts(pyproject_path: Path) -> list[dict[str, str]]:
    raw = pyproject_path.read_bytes()
    data = tomllib.loads(raw.decode("utf-8"))
    proj = data.get("project") or {}
    scripts = proj.get("scripts")
    if not isinstance(scripts, dict):
        return []
    out: list[dict[str, str]] = []
    for name, target in scripts.items():
        if not isinstance(name, str) or not isinstance(target, str):
            continue
        out.append({"script": name.strip(), "target": target.strip()})
    return sorted(out, key=lambda x: x["script"])


def build_python_execution(
    root: Path,
    files: list[str],
    main_guard_files: list[str],
) -> dict:
    file_set = frozenset(_normalize_posix(f) for f in files)
    pyproject = root / "pyproject.toml"

    console_rows: list[dict[str, str | None]] = []
    if pyproject.is_file():
        for row in parse_console_scripts(pyproject):
            tgt = row["target"]
            resolved: str | None = None
            if ":" in tgt:
                mod_part, _attr = tgt.split(":", 1)
                resolved = resolve_module_to_scanned_file(mod_part.strip(), file_set)
            console_rows.append({"script": row["script"], "target": tgt, "resolved_file": resolved})

    guards = sorted({_normalize_posix(f) for f in main_guard_files})

    lines = [
        "Packaged commands (from pyproject.toml [project.scripts]) are the normal way users run this code after install.",
        "Files with `if __name__ == \"__main__\"` can be run directly with `python path/to/file.py`.",
        "Other modules are usually imported by those entry points—not started on their own.",
        "The graph’s edges only show imports that were resolved to another scanned file (heuristic; package layout may hide some links).",
    ]
    summary = "\n".join(f"- {ln}" for ln in lines)

    return {
        "console_scripts": console_rows,
        "main_guard_files": guards,
        "summary_markdown": summary,
    }


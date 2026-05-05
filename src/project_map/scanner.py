"""Recursive file scanner with ignore rules and extension filtering."""

from __future__ import annotations

import fnmatch
from pathlib import Path

IGNORE_DIR_NAMES = frozenset(
    {
        ".git",
        "node_modules",
        "venv",
        ".venv",
        "dist",
        "__pycache__",
        ".tox",
        "build",
        ".next",
        "coverage",
    }
)

CODE_EXTENSIONS = frozenset({".py", ".ts", ".tsx", ".js", ".jsx"})


def posix_relative(path: Path, root: Path) -> str:
    rel = path.resolve().relative_to(root.resolve()).as_posix()
    return rel


def scan_repo(
    root: Path,
    *,
    extensions: frozenset[str] = CODE_EXTENSIONS,
    extra_ignore_globs: list[str] | None = None,
    max_file_bytes: int = 512 * 1024,
) -> list[str]:
    """
    Return sorted list of file paths relative to root (POSIX), excluding
    ignored directories and oversized files.
    """
    root = root.resolve()
    ignores = list(extra_ignore_globs or [])
    seen: list[str] = []

    for p in root.rglob("*"):
        try:
            if not p.is_file():
                continue
        except OSError:
            continue

        rel_parts = p.resolve().relative_to(root).parts
        if any(part in IGNORE_DIR_NAMES for part in rel_parts[:-1]):
            continue

        suf = p.suffix.lower()
        if suf not in extensions:
            continue

        rel = posix_relative(p, root)
        if any(fnmatch.fnmatch(rel, g) for g in ignores):
            continue

        try:
            if p.stat().st_size > max_file_bytes:
                continue
        except OSError:
            continue

        # skip obvious binary via NUL in first chunk
        try:
            chunk = p.read_bytes()[: 8192]
            if b"\x00" in chunk:
                continue
        except OSError:
            continue

        seen.append(rel)

    return sorted(set(seen))

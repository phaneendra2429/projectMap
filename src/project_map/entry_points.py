"""Detect likely application entry points."""

from __future__ import annotations

import ast
from pathlib import Path


ENTRY_NAMES = frozenset(
    {
        "main",
        "app",
        "server",
        "index",
    }
)

ENTRY_EXTENSIONS = frozenset({".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"})
SEARCH_ROOT_HINTS = ("src", "", "lib", "apps", "packages")


def _is_js_ts_entry_name(path: Path) -> bool:
    stem = path.stem.lower()
    return stem in ENTRY_NAMES and path.suffix.lower() in ENTRY_EXTENSIONS


def _score_path(rel_posix: str) -> tuple[int, str]:
    """Lower tuple sorts first."""
    depth = len(Path(rel_posix).parts)
    if rel_posix.startswith("src/"):
        return (0, rel_posix)
    if "/" not in rel_posix:
        return (1, rel_posix)
    return (2 + depth, rel_posix)


def detect_js_ts_entry_points(files: list[str]) -> list[str]:
    cand = [f for f in files if _is_js_ts_entry_name(Path(f))]
    # prefer filenames under hints roots
    def root_bonus(p: str) -> int:
        parts = Path(p).parts
        if not parts:
            return 99
        if parts[0] in SEARCH_ROOT_HINTS:
            return 0
        return 1

    cand.sort(key=lambda p: (_score_path(p), root_bonus(p), p))
    return cand[:12]


def _has_main_guard(tree: ast.AST) -> bool:
    for node in tree.body:
        if not isinstance(node, ast.If):
            continue
        test = node.test
        if isinstance(test, ast.Compare) and isinstance(test.left, ast.Name):
            if test.left.id != "__name__":
                continue
            for op, comp in zip(test.ops, test.comparators, strict=False):
                if isinstance(op, ast.Eq) and isinstance(comp, ast.Constant) and comp.value == "__main__":
                    return True
    return False


def detect_python_main_files(root: Path, files: list[str]) -> list[str]:
    hits: list[str] = []
    for rel in files:
        if not rel.endswith(".py"):
            continue
        path = root / rel
        try:
            src = path.read_text(encoding="utf-8")
            tree = ast.parse(src)
        except (SyntaxError, OSError, UnicodeDecodeError):
            continue
        if _has_main_guard(tree):
            hits.append(rel)
    return sorted(hits)


def collect_entry_points(root: Path, files: list[str]) -> list[str]:
    py = detect_python_main_files(root, files)
    js_ts = detect_js_ts_entry_points(files)
    merged = py + js_ts
    dedup = sorted(set(merged), key=lambda x: (_score_path(x), x))
    return dedup

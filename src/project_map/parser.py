"""Parse source files: Python via ast; JS/TS via tree-sitter."""

from __future__ import annotations

import ast
from dataclasses import dataclass, field
from pathlib import Path

from tree_sitter import Language, Parser as TSParser
import tree_sitter_javascript as ts_js
import tree_sitter_typescript as ts_ts

_JS = Language(ts_js.language())
_TS = Language(ts_ts.language_typescript())
_TSX = Language(ts_ts.language_tsx())


@dataclass
class ParsedFile:
    file: str
    imports: list[str] = field(default_factory=list)
    functions: list[str] = field(default_factory=list)
    classes: list[str] = field(default_factory=list)
    skipped: bool = False
    error: str | None = None

    def to_json_dict(self) -> dict:
        d: dict = {"file": self.file, "imports": self.imports, "functions": self.functions, "classes": self.classes}
        if self.skipped:
            d["skipped"] = True
        if self.error:
            d["error"] = self.error
        return d


def _parser_for_path(path: str) -> TSParser:
    suf = Path(path).suffix.lower()
    if suf in (".tsx",):
        lang = _TSX
    elif suf in (".ts",):
        lang = _TS
    else:
        lang = _JS
    p = TSParser(lang)
    return p


def _text(node, source: bytes) -> str:
    return source[node.start_byte : node.end_byte].decode("utf-8", errors="replace")


def _string_literal(text: str) -> str:
    t = text.strip()
    if len(t) >= 2 and t[0] in "\"'" and t[-1] == t[0]:
        inner = t[1:-1]
        return inner.encode("utf-8").decode("unicode_escape") if "\\" in inner else inner
    return t


def _walk_js_ts(node, source: bytes, out: ParsedFile, fn_depth: int, cls_depth: int) -> None:
    t = node.type

    if t == "import_statement":
        for ch in node.children:
            if ch.type == "string":
                out.imports.append(_string_literal(_text(ch, source)))
                break
        return

    if t == "export_statement":
        for ch in node.children:
            if ch.type == "string":
                out.imports.append(_string_literal(_text(ch, source)))
                break
        return

    if t == "call_expression":
        fn = node.child_by_field_name("function")
        args = node.child_by_field_name("arguments")
        if fn and args and _text(fn, source) == "require" and args.named_child_count > 0:
            arg0 = args.named_children[0]
            if arg0.type == "string":
                out.imports.append(_string_literal(_text(arg0, source)))
        for ch in node.children:
            _walk_js_ts(ch, source, out, fn_depth, cls_depth)
        return

    if t == "class_declaration":
        if cls_depth < 2:
            name_n = node.child_by_field_name("name")
            if name_n:
                out.classes.append(_text(name_n, source))
            body = node.child_by_field_name("body")
            if body:
                for ch in body.children:
                    _walk_js_ts(ch, source, out, fn_depth, cls_depth + 1)
        return

    if t in ("function_declaration", "generator_function_declaration"):
        if fn_depth < 3:
            name_n = node.child_by_field_name("name")
            if name_n:
                out.functions.append(_text(name_n, source))
            body = node.child_by_field_name("body")
            if body:
                for ch in body.children:
                    _walk_js_ts(ch, source, out, fn_depth + 1, cls_depth)
        return

    if t == "method_definition":
        if cls_depth > 0 and fn_depth < 3:
            name_n = node.child_by_field_name("name")
            if name_n:
                out.functions.append(_text(name_n, source))
            body = node.child_by_field_name("body")
            if body and body.type == "statement_block":
                for ch in body.children:
                    _walk_js_ts(ch, source, out, fn_depth + 1, cls_depth)
        return

    for ch in node.children:
        _walk_js_ts(ch, source, out, fn_depth, cls_depth)


def _parse_python(rel_path: str, source: str) -> ParsedFile:
    out = ParsedFile(file=rel_path)
    try:
        tree = ast.parse(source)
    except SyntaxError as e:
        out.error = str(e)
        return out

    max_depth = 3

    def walk_stmt(node: ast.AST, fd: int, cd: int) -> None:
        if isinstance(node, ast.Import):
            for alias in node.names:
                mod = alias.name
                out.imports.append(mod.split(".")[0] if "." in mod else mod)
        elif isinstance(node, ast.ImportFrom):
            lvl = node.level or 0
            mod = node.module or ""
            if mod:
                out.imports.append(("." * lvl) + mod)
            elif lvl and node.names:
                out.imports.append(("." * lvl) + node.names[0].name)
        elif isinstance(node, ast.ClassDef):
            if cd < max_depth:
                out.classes.append(node.name)
                for s in node.body:
                    walk_stmt(s, fd, cd + 1)
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            if fd < max_depth:
                out.functions.append(node.name)
                for s in (node.body if hasattr(node, "body") else []):
                    if isinstance(s, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                        walk_stmt(s, fd + 1, cd)

    for stmt in tree.body:
        walk_stmt(stmt, 0, 0)

    return out


def _parse_js_ts(rel_path: str, source_bytes: bytes) -> ParsedFile:
    out = ParsedFile(file=rel_path)
    parser = _parser_for_path(rel_path)
    tree = parser.parse(source_bytes)
    body = tree.root_node
    try:
        _walk_js_ts(body, source_bytes, out, 0, 0)
    except Exception as e:  # noqa: BLE001
        out.error = str(e)
    return out


def parse_file(root: Path, rel_path: str) -> ParsedFile:
    path = (root / rel_path).resolve()
    try:
        raw = path.read_bytes()
    except OSError as e:
        return ParsedFile(file=rel_path, skipped=True, error=str(e))

    suf = path.suffix.lower()
    if suf == ".py":
        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError:
            return ParsedFile(file=rel_path, skipped=True, error="decode error")
        return _parse_python(rel_path, text)

    if suf in (".ts", ".tsx", ".js", ".jsx"):
        return _parse_js_ts(rel_path, raw)

    return ParsedFile(file=rel_path, skipped=True, error="unsupported extension")


def parse_all(
    root: Path,
    rel_files: list[str],
    *,
    max_workers: int | None = None,
) -> list[ParsedFile]:
    from concurrent.futures import ThreadPoolExecutor, as_completed

    results: list[ParsedFile] = []
    with ThreadPoolExecutor(max_workers=max_workers) as ex:
        futs = {ex.submit(parse_file, root, rel): rel for rel in rel_files}
        for fut in as_completed(futs):
            results.append(fut.result())
    results.sort(key=lambda p: p.file)
    return results

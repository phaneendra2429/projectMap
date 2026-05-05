"""HTTP API for the React UI (graph JSON + AI explain)."""

from __future__ import annotations

import json
import os
from pathlib import Path

from starlette.applications import Starlette
from starlette.middleware.cors import CORSMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

from project_map.ai_explain import dents_for, deps_for, explain_file_async, load_graph_indices


def create_app(repo_root: Path) -> Starlette:
    repo_root = repo_root.resolve()
    data_dir = repo_root / "project-map"

    async def _read_json(name: str) -> Response:
        path = data_dir / name
        if not path.is_file():
            return JSONResponse({"error": f"missing {name}; run `project-map analyze` first"}, status_code=404)
        return Response(path.read_text(encoding="utf-8"), media_type="application/json")

    async def graph(_: Request) -> Response:
        return await _read_json("graph.json")

    async def metadata(_: Request) -> Response:
        return await _read_json("metadata.json")

    async def files(_: Request) -> Response:
        return await _read_json("files.json")

    async def parsed(_: Request) -> Response:
        return await _read_json("parsed.json")

    async def explain(request: Request) -> JSONResponse:
        try:
            body = await request.json()
        except Exception:  # noqa: BLE001
            return JSONResponse({"error": "invalid JSON body"}, status_code=400)
        rel = body.get("path")
        if not isinstance(rel, str) or not rel.strip():
            return JSONResponse({"error": 'expected { "path": "src/..." }'}, status_code=400)
        rel = rel.replace("\\", "/").lstrip("/")
        try:
            _, deps_map, dents_map = load_graph_indices(repo_root)
        except (OSError, json.JSONDecodeError) as e:
            return JSONResponse({"error": f"graph read failed: {e}"}, status_code=500)
        text = await explain_file_async(
            repo_root,
            rel,
            deps_for(rel, deps_map),
            dents_for(rel, dents_map),
        )
        return JSONResponse({"text": text})

    app = Starlette(
        routes=[
            Route("/api/graph.json", endpoint=graph, methods=["GET"]),
            Route("/api/metadata.json", endpoint=metadata, methods=["GET"]),
            Route("/api/files.json", endpoint=files, methods=["GET"]),
            Route("/api/parsed.json", endpoint=parsed, methods=["GET"]),
            Route("/api/explain", endpoint=explain, methods=["POST"]),
        ]
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=os.environ.get("PROJECT_MAP_CORS_ORIGINS", "http://127.0.0.1:5173,http://localhost:5173").split(
            ","
        ),
        allow_methods=["*"],
        allow_headers=["*"],
    )
    return app


_REPO = Path(os.environ.get("PROJECT_MAP_TARGET", ".")).resolve()
app = create_app(_REPO)

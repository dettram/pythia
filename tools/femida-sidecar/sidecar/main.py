"""Femida sidecar HTTP API.

FastAPI app bound to 127.0.0.1:4010:

- GET  /health   -> {status, morph, embed, model}; answers even without the embedder
- POST /analyze  -> {"texts": [...]} morphological tokens for every text
- POST /embed    -> {"texts": [...], "role": query|passage} L2-normalized vectors

Corporate TLS note: truststore injects the Windows certificate store into
SSL *before* any downloader is imported.
"""

from __future__ import annotations

import json
from contextlib import asynccontextmanager
from typing import Any, AsyncIterator, Literal

import truststore

truststore.inject_into_ssl()

from fastapi import FastAPI, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel

from sidecar import embed as embed_engine
from sidecar import morph as morph_engine

MODEL_NAME = embed_engine.MODEL_NAME
EMBED_MAX_TEXTS = 64
EMBED_MAX_CHARS = 96
ANALYZE_MAX_TEXTS = 512
ANALYZE_MAX_CHARS = 4000

state: dict[str, Any] = {"morph": False, "embed": False, "error": None}


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    state["morph"] = morph_engine.init()
    state["embed"] = embed_engine.init()
    if not state["embed"] and embed_engine.error():
        state["error"] = embed_engine.error()
    yield


app = FastAPI(title="femida-sidecar", version="0.1.0", lifespan=lifespan)


class AnalyzeRequest(BaseModel):
    texts: list[str]


class EmbedRequest(BaseModel):
    texts: list[str]
    role: Literal["query", "passage"] = "query"


def _json_response(payload: Any) -> Response:
    # Pre-serialized: skips pydantic response models, which dominate /analyze
    # latency on large token lists.
    return Response(
        content=json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
        media_type="application/json",
    )


@app.get("/health")
def health() -> Response:
    healthy = state["morph"] and state["embed"]
    return _json_response(
        {
            "status": "ok" if healthy else "degraded",
            "morph": state["morph"],
            "embed": state["embed"],
            "model": MODEL_NAME if state["embed"] else None,
        }
    )


@app.post("/analyze")
def analyze(request: AnalyzeRequest) -> Response:
    if not state["morph"]:
        raise HTTPException(status_code=503, detail="morphology is not loaded")
    if len(request.texts) > ANALYZE_MAX_TEXTS:
        raise HTTPException(
            status_code=422,
            detail=f"too many texts: {len(request.texts)} > {ANALYZE_MAX_TEXTS}",
        )
    for text in request.texts:
        if len(text) > ANALYZE_MAX_CHARS:
            raise HTTPException(
                status_code=422,
                detail=f"text longer than {ANALYZE_MAX_CHARS} characters",
            )
    results = [morph_engine.analyze(text) for text in request.texts]
    return _json_response({"results": results})


@app.post("/embed")
def embed(request: EmbedRequest) -> Response:
    # Сначала границы запроса (422), затем готовность модели (503): тесты
    # границ работают и без кэша модели, как в CI.
    if len(request.texts) > EMBED_MAX_TEXTS:
        raise HTTPException(
            status_code=422,
            detail=f"too many texts: {len(request.texts)} > {EMBED_MAX_TEXTS}",
        )
    for text in request.texts:
        if len(text) > EMBED_MAX_CHARS:
            raise HTTPException(
                status_code=422,
                detail=f"text longer than {EMBED_MAX_CHARS} characters",
            )
    if not embed_engine.available():
        raise HTTPException(status_code=503, detail="embedder is not loaded")
    vectors = embed_engine.embed(request.texts, request.role)
    return _json_response({"model": MODEL_NAME, "vectors": vectors})

"""Sentence embeddings for the Femida sidecar.

Model: intfloat/multilingual-e5-base (MIT). Runs on CPU, fully local after
the first download into the HF cache on D:. The service adds the e5 role
prefix itself ("query: " / "passage: ") and returns L2-normalized vectors.

All model work (loading and encoding) runs on one dedicated executor
thread: uvicorn would otherwise call encode from random threadpool worker
threads, and OpenMP rebuilds its thread team for every new calling thread,
which shows up as hundred-millisecond jitter on this machine.
"""

from __future__ import annotations

import os
import threading
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Optional

MODEL_NAME = "intfloat/multilingual-e5-base"
_PREFIX = {"query": "query: ", "passage": "passage: "}
_DIGITS = 6
_BATCH_SIZE = 32

_lock = threading.Lock()
_model: Any = None
_executor: Optional[ThreadPoolExecutor] = None
_error: Optional[str] = None


def _load_model() -> Any:
    from sentence_transformers import SentenceTransformer

    return SentenceTransformer(MODEL_NAME, device="cpu")


def _encode(prefixed: list[str]) -> Any:
    return _model.encode(
        prefixed,
        batch_size=_BATCH_SIZE,
        convert_to_numpy=True,
        normalize_embeddings=True,
        show_progress_bar=False,
    )


def init() -> bool:
    """Load the model from the local HF cache; never raises."""
    global _model, _executor, _error
    with _lock:
        if _model is not None:
            return True
        try:
            import torch

            # Measured on this machine (16 short texts, e5-base): 4 threads
            # beat the default 8 on the 8-logical-core CPU (~111 ms vs ~148 ms).
            torch.set_num_threads(min(4, os.cpu_count() or 4))
            _executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="e5")
            _model = _executor.submit(_load_model).result()
            return True
        except Exception as exc:  # keep serving /health even without the model
            _error = f"{type(exc).__name__}: {exc}"
            return False


def available() -> bool:
    return _model is not None


def error() -> Optional[str]:
    return _error


def embed(texts: list[str], role: str) -> list[list[float]]:
    """Embed texts with the e5 role prefix; vectors are L2-normalized."""
    if _model is None or _executor is None:
        raise RuntimeError("embedder is not loaded")
    prefixed = [_PREFIX[role] + text for text in texts]
    matrix = _executor.submit(_encode, prefixed).result()
    return [[round(float(value), _DIGITS) for value in row] for row in matrix]

"""Fetch the e5 model into the local HF cache on D: (run once, needs network).

truststore injects the Windows certificate store before importing the
downloader - the corporate TLS inspector breaks plain urllib/ssl uploads.
"""

from __future__ import annotations

import os
import pathlib

_home = os.environ.get("FEMIDA_HOME")
if not _home:
    raise SystemExit("FEMIDA_HOME is not set: point it at the artifact directory (hf-cache, tmp).")
_BASE = pathlib.Path(_home)
os.environ.setdefault("HF_HOME", str(_BASE / "hf-cache"))
os.environ.setdefault("TORCH_HOME", str(_BASE / "hf-cache" / "torch"))
os.environ.setdefault("TEMP", str(_BASE / "tmp"))
os.environ.setdefault("TMP", str(_BASE / "tmp"))
os.environ.setdefault("PYTHONUTF8", "1")
os.environ.pop("HF_HUB_OFFLINE", None)
os.environ.pop("TRANSFORMERS_OFFLINE", None)

import truststore

truststore.inject_into_ssl()

from huggingface_hub import snapshot_download

# Skip pytorch_model.bin: the safetensors copy (same weights, MIT) is enough.
path = snapshot_download(
    "intfloat/multilingual-e5-base",
    allow_patterns=["*.json", "*.txt", "*.model", "*.safetensors"],
)
print(path)

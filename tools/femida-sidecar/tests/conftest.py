"""Test setup: keep pytest offline and point caches at $FEMIDA_HOME."""

from __future__ import annotations

import os
import sys
from pathlib import Path

_PROJECT_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(_PROJECT_ROOT))

_home = os.environ.get("FEMIDA_HOME")
if _home and "HF_HOME" not in os.environ:
    _hf_cache = Path(_home) / "hf-cache"
    if _hf_cache.exists():
        os.environ["HF_HOME"] = str(_hf_cache)

# Tests must run without network; the model has to be already cached under $FEMIDA_HOME.
os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")
os.environ.setdefault("PYTHONUTF8", "1")
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")

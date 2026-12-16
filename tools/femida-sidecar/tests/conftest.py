"""Test setup: keep pytest offline and point caches at D:."""

from __future__ import annotations

import os
import sys
from pathlib import Path

_PROJECT_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(_PROJECT_ROOT))

_D_HF_CACHE = Path(r"D:\femida\hf-cache")
if "HF_HOME" not in os.environ and _D_HF_CACHE.exists():
    os.environ["HF_HOME"] = str(_D_HF_CACHE)

# Tests must run without network; the model has to be already cached on D:.
os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")
os.environ.setdefault("PYTHONUTF8", "1")
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")

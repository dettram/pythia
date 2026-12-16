"""Embedding tests: semantic closeness, normalization, role prefixes.

Runs fully offline: the model must already be cached on D: (conftest sets
HF_HUB_OFFLINE=1). Skips if the model is unavailable.
"""

from __future__ import annotations

import math

import pytest

from sidecar import embed as engine


@pytest.fixture(scope="module")
def eng() -> object:
    if not engine.init():
        pytest.skip(f"embedder unavailable: {engine.error()}")
    return engine


def _cosine(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(x * x for x in b))
    return dot / (na * nb)


def test_vectors_are_normalized_and_sized(eng: object) -> None:
    (vector,) = engine.embed(["курс валюты"], "query")
    assert len(vector) == 768
    norm = math.sqrt(sum(x * x for x in vector))
    assert abs(norm - 1.0) < 2e-3  # 6 decimal places after rounding


def test_roles_change_the_vector(eng: object) -> None:
    query_vec, passage_vec = engine.embed(["курс валюты"], "query"), engine.embed(
        ["курс валюты"], "passage"
    )
    assert query_vec[0] != passage_vec[0]
    assert _cosine(query_vec[0], passage_vec[0]) > 0.9


def test_air_pollution_is_closer_than_currency(eng: object) -> None:
    vectors = engine.embed(
        ["грязь в воздухе", "загрязнение воздуха", "курс валюты"], "query"
    )
    same_topic = _cosine(vectors[0], vectors[1])
    other_topic = _cosine(vectors[0], vectors[2])
    assert same_topic > other_topic


def test_electricity_price_is_closer_than_earthquake(eng: object) -> None:
    vectors = engine.embed(
        ["цены на свет", "тариф на электричество", "землетрясение"], "query"
    )
    same_topic = _cosine(vectors[0], vectors[1])
    other_topic = _cosine(vectors[0], vectors[2])
    assert same_topic > other_topic

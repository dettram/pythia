"""HTTP API tests (FastAPI TestClient, in-process, offline)."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from sidecar.main import ANALYZE_MAX_TEXTS, EMBED_MAX_TEXTS, app


@pytest.fixture()
def client() -> TestClient:
    with TestClient(app) as test_client:
        yield test_client


def test_health_reports_flags(client: TestClient) -> None:
    body = client.get("/health").json()
    assert set(body) == {"status", "morph", "embed", "model"}
    assert body["morph"] is True


def test_analyze_returns_tokens(client: TestClient) -> None:
    body = client.post("/analyze", json={"texts": ["Курс упал"]}).json()
    tokens = body["results"][0]
    assert tokens[0]["lemma"] == "курс"
    assert tokens[0]["pos"] == "NOUN"
    assert tokens[1]["pos"] == "VERB"


def test_analyze_rejects_oversized_batch(client: TestClient) -> None:
    response = client.post(
        "/analyze", json={"texts": ["слово"] * (ANALYZE_MAX_TEXTS + 1)}
    )
    assert response.status_code == 422


def test_embed_rejects_limits(client: TestClient) -> None:
    too_long = client.post("/embed", json={"texts": ["x" * 97]})
    assert too_long.status_code == 422
    too_many = client.post(
        "/embed", json={"texts": ["текст"] * (EMBED_MAX_TEXTS + 1)}
    )
    assert too_many.status_code == 422
    bad_role = client.post("/embed", json={"texts": ["текст"], "role": "bogus"})
    assert bad_role.status_code == 422


def test_embed_returns_vectors(client: TestClient) -> None:
    if not client.get("/health").json()["embed"]:
        pytest.skip("embedder unavailable: model is not cached (offline CI)")
    body = client.post(
        "/embed", json={"texts": ["грязь в воздухе"], "role": "query"}
    ).json()
    assert body["model"] == "intfloat/multilingual-e5-base"
    assert len(body["vectors"][0]) == 768

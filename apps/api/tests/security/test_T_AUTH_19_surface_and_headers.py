"""T-AUTH-19: no docs or schema endpoints in production; security headers on every API response.

Closes the M6 security-review findings (docs exposed in every ENV, JSON responses without headers).
"""

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from tests.conftest import make_settings

DOC_PATHS = ["/openapi.json", "/docs", "/redoc"]


@pytest.mark.parametrize("path", DOC_PATHS)
def test_T_AUTH_19_docs_and_schema_absent_in_production(path: str) -> None:
    with TestClient(create_app(make_settings(env="production"))) as c:
        assert c.get(path).status_code == 404


@pytest.mark.parametrize("env", ["local", "test", "ci", "staging"])
def test_T_AUTH_19_schema_still_served_outside_production(env: str) -> None:
    # Staging keeps it: the ZAP API scan and schemathesis read /openapi.json.
    with TestClient(create_app(make_settings(env=env))) as c:
        assert c.get("/openapi.json").status_code == 200


@pytest.mark.parametrize("env", ["test", "staging", "production"])
@pytest.mark.parametrize(
    ("method", "path", "status"),
    [("get", "/v1/healthz", 200), ("get", "/no-such-route", 404), ("get", "/v1/me/schedule", 401)],
)
def test_T_AUTH_19_security_headers_on_every_response(
    env: str, method: str, path: str, status: int
) -> None:
    with TestClient(create_app(make_settings(env=env))) as c:
        res = getattr(c, method)(path)
    assert res.status_code == status
    assert res.headers["x-content-type-options"] == "nosniff"
    assert res.headers["referrer-policy"] == "no-referrer"
    assert res.headers["x-frame-options"] == "DENY"
    assert "frame-ancestors 'none'" in res.headers["content-security-policy"]
    assert ("strict-transport-security" in res.headers) == (env in {"staging", "production"})


def test_T_AUTH_19_headers_on_oversize_body_rejection() -> None:
    with TestClient(create_app(make_settings(env="production"))) as c:
        res = c.post("/v1/auth/login", content=b"x" * (70 * 1024))
    assert res.status_code == 413
    assert res.headers["x-content-type-options"] == "nosniff"


def test_T_AUTH_19_docs_page_exempt_from_csp_outside_production() -> None:
    with TestClient(create_app(make_settings(env="test"))) as c:
        res = c.get("/docs")
    assert res.status_code == 200
    assert "content-security-policy" not in res.headers
    assert res.headers["x-content-type-options"] == "nosniff"

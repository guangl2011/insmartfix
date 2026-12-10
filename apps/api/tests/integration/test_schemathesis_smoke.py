"""M1-T1: schemathesis schema-validity smoke (TEST_PLAN §2 "Contract"), against Postgres.

Loads the live app's OpenAPI document (fails if it is not a valid OpenAPI 3.1 schema), generates
requests for every operation and checks that each response is one the contract documents, with a
body that matches its declared schema. Requests run as a real contractor through the real
identity gate (random ids mostly meet its 404 path, which must also conform).
"""

import os
from typing import Any

import pytest
import schemathesis
from hypothesis import HealthCheck, settings
from schemathesis.specs.openapi.checks import (
    content_type_conformance,
    response_schema_conformance,
    status_code_conformance,
)
from sqlalchemy import Engine

from app.main import create_app
from app.settings import normalize_database_url
from tests.conftest import make_settings
from tests.integration.factories import make_tenant

pytestmark = pytest.mark.integration


@pytest.fixture
def api_schema(migrated_db: None) -> Any:
    url = normalize_database_url(os.environ["DATABASE_URL"])
    return schemathesis.openapi.from_asgi("/openapi.json", create_app(make_settings(url, env="ci")))


@pytest.fixture(scope="module")
def auth(app_engine: Engine) -> dict[str, str]:
    with app_engine.begin() as conn:
        return make_tenant(conn, ["fuzz"]).contractors["fuzz"].auth


schema = schemathesis.pytest.from_fixture("api_schema")


@schema.parametrize()
# `derandomize` makes the generated requests a pure function of the schema, so a failure is the
# same failure on every run (and in CI) instead of a once-in-N-runs flake.
@settings(max_examples=8, deadline=None, derandomize=True, suppress_health_check=list(HealthCheck))
def test_every_operation_conforms_to_its_schema(
    case: schemathesis.Case[Any], auth: dict[str, str]
) -> None:
    response = case.call(headers=auth)
    case.validate_response(
        response,
        checks=[status_code_conformance, content_type_conformance, response_schema_conformance],
    )
    assert response.status_code < 500 or response.status_code == 501


@pytest.mark.parametrize("email", ["a\u0000b@x.example", "a\ud800@x.example", "a\u0007@x.example"])
def test_T_AUTH_1_login_with_unstorable_text_is_422_not_500(migrated_db: None, email: str) -> None:
    """Root cause of the once-in-N login flake in the fuzz run: the generator sometimes produced
    an email with a NUL or lone surrogate, which Postgres cannot store, and the login lookup
    answered 500. Request bodies now reject such text with 422 (FreeTextRequestModel), and this
    pins the case so it never depends on what the generator happens to draw."""
    import json
    import secrets

    from fastapi.testclient import TestClient

    url = normalize_database_url(os.environ["DATABASE_URL"])
    with TestClient(create_app(make_settings(url, env="ci"))) as client:
        res = client.post(
            "/v1/auth/login",
            content=json.dumps({"email": email, "password": secrets.token_urlsafe(12)}).encode(
                "ascii"
            ),
            headers={"Content-Type": "application/json"},
        )
    assert res.status_code == 422, res.text

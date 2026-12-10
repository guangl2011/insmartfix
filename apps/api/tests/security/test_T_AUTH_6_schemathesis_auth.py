"""T-AUTH-6 (A): schemathesis authorization fuzzing against the real app and Postgres (M2-T7).

Every operation in the OpenAPI document is generated with schema-valid inputs, then sent as each
identity below with the path parameters pinned to real rows (so the gate, not a missing id,
decides), and the exact status is asserted. Conformance alone would not prove authorization.

- no token, or a malformed, wrong-scheme or foreign-signed token: 401 on every non-public operation;
- the wrong role (owner, FM) on a contractor action: 403; a contractor on owner-only dispatch
  creation: 403;
- another contractor's work order: 404 (a stranger), 403 on another contractor's `cid`;
- another tenant's owner: 404.

Deterministic: `derandomize=True` makes the generated examples a pure function of the schema, so a
failure is the same failure on every run. Targets the in-process ASGI app and the test database
only; tokens are signed with the fixed, test-only secret from `tests/conftest.py`, never a
deployed one. FR-1.4, NFR-6.
"""

import os
import uuid
from dataclasses import dataclass
from datetime import timedelta
from typing import Any

import pytest
import schemathesis
from hypothesis import HealthCheck, settings
from sqlalchemy import Engine, text

from app.auth.tokens import issue_token
from app.clock import wall_now
from app.main import create_app
from app.settings import normalize_database_url
from tests.conftest import TEST_JWT_SECRET, make_settings
from tests.integration.factories import Person, Tenant, make_offer, make_tenant

pytestmark = pytest.mark.integration

Key = tuple[str, str]
PUBLIC: set[Key] = {("POST", "/v1/auth/login"), ("GET", "/v1/healthz"), ("GET", "/v1/readyz")}
# A successful logout revokes the caller's tokens (D11); it would end the fuzz identity's session.
LOGOUT: Key = ("POST", "/v1/auth/logout")
DISPATCH: Key = ("POST", "/v1/dispatch/workorders")

# Expected status per identity for the operations whose result depends on who asks and on which
# work order or contractor: owner, fm, stranger (a same-tenant contractor with no row on the WO,
# also "another contractor" for a `cid` path), other_owner (an owner of another tenant).
GATED: dict[Key, dict[str, int]] = {
    ("GET", "/v1/contractor/{cid}/schedule"): {
        "owner": 200,
        "fm": 200,
        "stranger": 403,
        "other_owner": 404,
    },
    ("GET", "/v1/me/schedule"): {"owner": 403, "fm": 403, "stranger": 200, "other_owner": 403},
    ("POST", "/v1/contractor/{cid}/accept/{wo}"): {
        "owner": 403,
        "fm": 403,
        "stranger": 403,
        "other_owner": 404,
    },
    ("POST", "/v1/contractor/{cid}/decline/{wo}"): {
        "owner": 403,
        "fm": 403,
        "stranger": 403,
        "other_owner": 404,
    },
    ("POST", "/v1/me/accept/{wo}"): {"owner": 403, "fm": 403, "stranger": 404, "other_owner": 403},
    ("POST", "/v1/me/decline/{wo}"): {"owner": 403, "fm": 403, "stranger": 404, "other_owner": 403},
    ("GET", "/v1/workorders/{wo}"): {"owner": 200, "fm": 200, "stranger": 404, "other_owner": 404},
    ("POST", "/v1/workorders/{wo}/transition"): {
        "owner": 403,
        "fm": 403,
        "stranger": 404,
        "other_owner": 404,
    },
    ("POST", "/v1/workorders/{wo}/photos"): {
        "owner": 403,
        "fm": 403,
        "stranger": 404,
        "other_owner": 404,
    },
    ("POST", "/v1/workorders/{wo}/complete"): {
        "owner": 403,
        "fm": 403,
        "stranger": 404,
        "other_owner": 404,
    },
}
# Authenticated for anyone with a valid token, whatever the role.
ANY_VALID_TOKEN: set[Key] = {("GET", "/v1/me"), ("GET", "/v1/failure-codes")}
# Everything but these is expected in GATED / ANY_VALID_TOKEN / DISPATCH / LOGOUT / PUBLIC.
FUZZ = settings(
    max_examples=6, deadline=None, derandomize=True, suppress_health_check=list(HealthCheck)
)


@dataclass
class World:
    t: Tenant
    other: Tenant
    wo: uuid.UUID  # Marco's, bound and in progress
    marco: Person
    stranger: Person


@pytest.fixture
def api_schema(migrated_db: None) -> Any:
    url = normalize_database_url(os.environ["DATABASE_URL"])
    loaded = schemathesis.openapi.from_asgi(
        "/openapi.json", create_app(make_settings(url, env="ci"))
    )
    # Valid inputs only: the question is what the gate does with well-formed requests; the smoke
    # test covers malformed ones.
    loaded.config.generation.update(modes=[schemathesis.GenerationMode.POSITIVE])
    return loaded


@pytest.fixture(scope="module")
def world(app_engine: Engine) -> World:
    with app_engine.begin() as conn:
        t = make_tenant(conn, ["marco", "ana"])
        other = make_tenant(conn, ["zed"])
        marco = t.contractors["marco"]
        wo = make_offer(conn, t, [(marco, "ACCEPTED")], state="IN_PROGRESS", current=marco)
        conn.execute(
            text(
                "INSERT INTO failure_codes (subtype, code, component_group, label) "
                "VALUES ('RTU', 'T6-CODE', 'G', 'T6') ON CONFLICT DO NOTHING"
            )
        )
    return World(t, other, wo, marco, t.contractors["ana"])


base = schemathesis.pytest.from_fixture("api_schema")
PUBLIC_IDS = ["login", "healthz", "readyz"]
# Selected per test (never `skip`ped at run time): who needs a token, and which operations the
# exact-denial and own-read tests apply to.
schema_authenticated = base.exclude(operation_id=PUBLIC_IDS)
schema_denials = base.exclude(operation_id=[*PUBLIC_IDS, "logout"])
schema_own_reads = base.include(operation_id=["get_my_schedule", "get_workorder"])


def _key(case: schemathesis.Case[Any]) -> Key:
    return case.operation.method.upper(), case.operation.path


def _send(case: schemathesis.Case[Any], w: World, auth: dict[str, str]) -> Any:
    """Send the case as exactly this identity, against real rows. The generated `Authorization`
    header is replaced (or dropped for no token), and `cid` / `wo` are pinned."""
    headers = {k: v for k, v in (case.headers or {}).items() if k.lower() != "authorization"}
    case.headers = {**headers, **auth}  # type: ignore[assignment]
    params = case.path_parameters
    if params is not None:
        if "cid" in params:
            params["cid"] = str(w.marco.contractor_id)
        if "wo" in params:
            params["wo"] = str(w.wo)
    return case.call()


def _bad_tokens(w: World) -> list[tuple[str, dict[str, str]]]:
    foreign, _ = issue_token(
        user_id=w.marco.user_id,
        role=w.marco.role,
        tenant_id=w.marco.tenant_id,
        contractor_id=w.marco.contractor_id,
        token_version=0,
        secret="not-the-server-secret-" + "x" * 20,
    )
    expired, _ = issue_token(
        user_id=w.marco.user_id,
        role=w.marco.role,
        tenant_id=w.marco.tenant_id,
        contractor_id=w.marco.contractor_id,
        token_version=0,
        secret=TEST_JWT_SECRET,
        issued_at=wall_now() - timedelta(hours=13),
    )
    return [
        ("no header", {}),
        ("empty bearer", {"Authorization": "Bearer"}),
        ("garbage bearer", {"Authorization": "Bearer not.a.jwt"}),
        ("basic scheme", {"Authorization": "Basic dXNlcjpwdw=="}),
        ("foreign-signed", {"Authorization": f"Bearer {foreign}"}),
        ("expired", {"Authorization": f"Bearer {expired}"}),
    ]


@schema_authenticated.parametrize()
@FUZZ
def test_T_AUTH_6_fuzz_no_or_bad_token_is_401_on_every_operation(
    case: schemathesis.Case[Any], world: World
) -> None:
    for name, headers in _bad_tokens(world):
        response = _send(case, world, headers)
        # Only the identity's name in the message: never a token, which would reach CI logs.
        assert response.status_code == 401, (case.operation.label, name, response.text)


@schema_denials.parametrize()
@FUZZ
def test_T_AUTH_6_fuzz_wrong_role_stranger_and_other_tenant_get_the_exact_denial(
    case: schemathesis.Case[Any], world: World
) -> None:
    key = _key(case)
    identities = {
        "owner": world.t.owner.auth,
        "fm": world.t.fm.auth,
        "stranger": world.stranger.auth,
        "other_owner": world.other.owner.auth,
    }
    if key in GATED:
        for who, expected in GATED[key].items():
            response = _send(case, world, identities[who])
            assert response.status_code == expected, (case.operation.label, who, response.text)
            if key == ("GET", "/v1/workorders/{wo}") and expected == 200:
                assert "ranked_candidates" in response.json()  # owner serializer only
    elif key == DISPATCH:
        # Owner-only creation: a contractor is refused whatever the (valid) body says.
        response = _send(case, world, world.marco.auth)
        assert response.status_code == 403, response.text
        response = _send(case, world, world.stranger.auth)
        assert response.status_code == 403, response.text
    elif key in ANY_VALID_TOKEN:
        for who, auth in (*identities.items(), ("marco", world.marco.auth)):
            response = _send(case, world, auth)
            assert response.status_code == 200, (case.operation.label, who)
    else:
        pytest.fail(f"operation {case.operation.label} has no authorization expectation")


@schema_own_reads.parametrize()
@FUZZ
def test_T_AUTH_6_fuzz_the_bound_contractor_is_never_refused_a_read(
    case: schemathesis.Case[Any], world: World
) -> None:
    key = _key(case)
    response = _send(case, world, world.marco.auth)
    assert response.status_code == 200, response.text
    if key == ("GET", "/v1/workorders/{wo}"):
        assert "ranked_candidates" not in response.json()  # T-WO-4: never for a contractor


def test_T_AUTH_6_every_operation_has_an_authorization_expectation(api_schema: Any) -> None:
    """No operation can be added to the API without a line here (gated, any-token, public...)."""
    covered = {*GATED, *ANY_VALID_TOKEN, *PUBLIC, DISPATCH, LOGOUT}
    seen = set()
    for result in api_schema.get_all_operations():
        operation = result.ok()  # raises if an operation fails to load: none may be dropped
        seen.add((operation.method.upper(), operation.path))
    assert seen, "no operations found in the OpenAPI document"
    assert seen <= covered, seen - covered

"""T-AUTH-6 (A, HTTP level), T-AUTH-16 (A, HTTP), T-WO-4 (re-asserted): the identity-gate matrix.

Six principals x seven actions, through the real routes and Postgres, in both route forms
(`/contractor/{cid}/...` and `/me/...`) where a route has both. Expected results are written out
cell by cell, independently of `policy.py`. Every cell gets a fresh work order; every non-2xx cell
must leave the dispatch row, memory events and completion reports exactly as they were.

Marco is the contractor on the work order (offeree for accept/decline cells, bound for the rest);
Ana is a same-tenant contractor with no row on it (stranger). FR-1.4, FR-3.5, NFR-6; D10 H-1, M-1.
"""

import os
import uuid
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from datetime import timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

from app.auth.tokens import issue_token
from app.clock import wall_now
from app.db.session import get_engine
from app.main import create_app
from app.settings import normalize_database_url
from tests.conftest import TEST_JWT_SECRET, make_settings
from tests.integration.factories import Person, Tenant, make_offer, make_tenant

pytestmark = pytest.mark.integration

COMPLETE_BODY = {
    "failure_code": "T6-CODE",
    "actual_fault_matched": True,
    "labor_hours": 1,
    "technician_id": "Marco",
}
TRANSITION_BODY = {"action": "advance", "stage": "EN_ROUTE"}
PRINCIPALS = ["own", "other", "owner", "owner_other_tenant", "no_token", "expired"]
NO_WO_ID = "00000000-0000-4000-8000-0000000000aa"  # schedule cells ignore it


@dataclass
class World:
    t: Tenant
    other: Tenant


@pytest.fixture
def api(migrated_db: None) -> Iterator[TestClient]:
    url = normalize_database_url(os.environ["DATABASE_URL"])
    with TestClient(create_app(make_settings(url, env="ci"))) as c:
        yield c
    get_engine.cache_clear()


@pytest.fixture
def world(app_engine: Engine) -> World:
    with app_engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO failure_codes (subtype, code, component_group, label) "
                "VALUES ('RTU', 'T6-CODE', 'G', 'T6') ON CONFLICT DO NOTHING"
            )
        )
        return World(make_tenant(conn, ["marco", "ana"]), make_tenant(conn, ["zed"]))


def _auth(w: World, who: str) -> dict[str, str]:
    if who == "own":
        return w.t.contractors["marco"].auth
    if who == "other":
        return w.t.contractors["ana"].auth
    if who == "owner":
        return w.t.owner.auth
    if who == "owner_other_tenant":
        return w.other.owner.auth
    if who == "no_token":
        return {}
    marco: Person = w.t.contractors["marco"]
    token, _ = issue_token(
        user_id=marco.user_id,
        role=marco.role,
        tenant_id=marco.tenant_id,
        contractor_id=marco.contractor_id,
        token_version=0,
        secret=TEST_JWT_SECRET,
        issued_at=wall_now() - timedelta(hours=13),
    )
    return {"Authorization": f"Bearer {token}"}


def _wo(engine: Engine, w: World, *, offered: bool) -> uuid.UUID:
    m = w.t.contractors["marco"]
    with engine.begin() as conn:
        if offered:
            return make_offer(conn, w.t, [(m, "OFFERED")], current=m)
        return make_offer(conn, w.t, [(m, "ACCEPTED")], state="IN_PROGRESS", current=m)


def _snapshot(engine: Engine, wo: uuid.UUID) -> tuple[Any, ...]:
    with engine.connect() as conn:
        d = conn.execute(
            text("SELECT state, current_contractor_id, version FROM dispatch WHERE wo_id = :w"),
            {"w": wo},
        ).one()
        counts = [
            conn.execute(text(f"SELECT count(*) FROM {t} WHERE wo_id = :w"), {"w": wo}).scalar_one()  # noqa: S608
            for t in ("memory_events", "completion_reports", "photos", "calibration_records")
        ]
    return (*d, *counts)


# (action, route form) -> request builder: (cid, wo) -> (method, path, kwargs)
Req = tuple[str, str, dict[str, Any]]
ROUTES: dict[str, Callable[[uuid.UUID, uuid.UUID], Req]] = {
    "schedule_contractor": lambda cid, wo: ("GET", f"/v1/contractor/{cid}/schedule", {}),
    "schedule_me": lambda cid, wo: ("GET", "/v1/me/schedule", {}),
    "accept_contractor": lambda cid, wo: ("POST", f"/v1/contractor/{cid}/accept/{wo}", {}),
    "accept_me": lambda cid, wo: ("POST", f"/v1/me/accept/{wo}", {}),
    "decline_contractor": lambda cid, wo: (
        "POST",
        f"/v1/contractor/{cid}/decline/{wo}",
        {"json": {}},
    ),
    "decline_me": lambda cid, wo: ("POST", f"/v1/me/decline/{wo}", {"json": {}}),
    "get_wo": lambda cid, wo: ("GET", f"/v1/workorders/{wo}", {}),
    "transition": lambda cid, wo: (
        "POST",
        f"/v1/workorders/{wo}/transition",
        {"json": TRANSITION_BODY},
    ),
    "photo": lambda cid, wo: ("POST", f"/v1/workorders/{wo}/photos", {}),
    "complete": lambda cid, wo: ("POST", f"/v1/workorders/{wo}/complete", {"json": COMPLETE_BODY}),
}
OFFER_CELLS = {"accept_contractor", "accept_me", "decline_contractor", "decline_me"}

# Expected status per (route form, principal). `photo` for the bound contractor passes the gate and
# is rejected by the handler for having no file (422), which is all this test needs to prove.
EXPECTED: dict[str, dict[str, int]] = {
    "schedule_contractor": {"own": 200, "other": 403, "owner": 200, "owner_other_tenant": 404},
    "schedule_me": {"own": 200, "other": 200, "owner": 403, "owner_other_tenant": 403},
    "accept_contractor": {"own": 200, "other": 403, "owner": 403, "owner_other_tenant": 404},
    "accept_me": {"own": 200, "other": 404, "owner": 403, "owner_other_tenant": 403},
    "decline_contractor": {"own": 204, "other": 403, "owner": 403, "owner_other_tenant": 404},
    "decline_me": {"own": 204, "other": 404, "owner": 403, "owner_other_tenant": 403},
    "get_wo": {"own": 200, "other": 404, "owner": 200, "owner_other_tenant": 404},
    "transition": {"own": 200, "other": 404, "owner": 403, "owner_other_tenant": 404},
    "photo": {"own": 422, "other": 404, "owner": 403, "owner_other_tenant": 404},
    "complete": {"own": 200, "other": 404, "owner": 403, "owner_other_tenant": 404},
}
for _cells in EXPECTED.values():
    _cells.update(no_token=401, expired=401)

CELLS = [(route, who) for route in EXPECTED for who in PRINCIPALS]


@pytest.mark.parametrize(("route", "who"), CELLS, ids=[f"{r}-{w}" for r, w in CELLS])
def test_T_AUTH_6_gate_matrix_cell(
    api: TestClient, app_engine: Engine, world: World, route: str, who: str
) -> None:
    wo = _wo(app_engine, world, offered=route in OFFER_CELLS)
    # The path cid is Marco's for every principal: "contractor other" is then an other-cid 403,
    # and an owner is looking at a contractor of their own tenant (or not, for the other tenant).
    cid = world.t.contractors["marco"].contractor_id
    assert cid is not None
    method, path, kwargs = ROUTES[route](cid, wo)
    before = _snapshot(app_engine, wo)
    res = api.request(method, path, headers=_auth(world, who), **kwargs)
    expected = EXPECTED[route][who]
    assert res.status_code == expected, (route, who, res.text)
    if expected >= 400:
        if expected in (401, 403, 404):
            assert res.json()["error"]["code"] in {"UNAUTHENTICATED", "FORBIDDEN", "NOT_FOUND"}
        # T-AUTH-16: a denied request changes nothing (the 422 photo cell never reached storage).
        assert _snapshot(app_engine, wo) == before, (route, who)
    if route == "get_wo" and expected == 200:
        # T-WO-4: only the owner serializer carries ranked_candidates.
        assert ("ranked_candidates" in res.json()) is (who == "owner")


def test_T_AUTH_6_other_contractors_own_schedule_is_theirs_not_marcos(
    api: TestClient, world: World
) -> None:
    """`/me/schedule` resolves the contractor from the token: Ana never sees Marco's offer."""
    marco = world.t.contractors["marco"]
    ana = world.t.contractors["ana"]
    assert api.get("/v1/me/schedule", headers=marco.auth).status_code == 200
    mine = api.get("/v1/me/schedule", headers=ana.auth).json()
    assert mine["offers"] == []
    assert mine["active"] == []


# --- more principals: tokens that must never authenticate ------------------------------------

ALL_ROUTES = list(ROUTES)


def _bad_token(w: World, kind: str, engine: Engine) -> dict[str, str]:
    marco = w.t.contractors["marco"]
    owner = w.t.owner
    base: dict[str, Any] = {
        "user_id": marco.user_id,
        "role": "contractor",
        "tenant_id": marco.tenant_id,
        "contractor_id": marco.contractor_id,
        "token_version": 0,
        "secret": TEST_JWT_SECRET,
    }
    if kind == "wrong_secret":
        base["secret"] = "x" * 40
    elif kind == "unbound_claim":  # a contractor token with no contractor binding (FR-1.4)
        base["contractor_id"] = None
    elif kind == "owner_with_binding_claim":  # an owner token claiming a contractor identity
        base.update(user_id=owner.user_id, role="owner", contractor_id=marco.contractor_id)
    elif kind == "revoked":  # token_version bumped after issue (logout, D11)
        with engine.begin() as conn:
            conn.execute(
                text("UPDATE users SET token_version = token_version + 1 WHERE id = :u"),
                {"u": marco.user_id},
            )
    elif kind == "disabled":
        with engine.begin() as conn:
            conn.execute(
                text("UPDATE users SET disabled_at = now() WHERE id = :u"), {"u": marco.user_id}
            )
    elif kind == "garbage":
        return {"Authorization": "Bearer not.a.jwt"}
    elif kind == "not_bearer":
        return {"Authorization": "Basic dXNlcjpwdw=="}
    token, _ = issue_token(**base)
    return {"Authorization": f"Bearer {token}"}


BAD_TOKENS = [
    "wrong_secret",
    "unbound_claim",
    "owner_with_binding_claim",
    "revoked",
    "disabled",
    "garbage",
    "not_bearer",
]


@pytest.mark.parametrize("route", ALL_ROUTES)
@pytest.mark.parametrize("kind", BAD_TOKENS)
def test_T_AUTH_6_unauthenticatable_tokens_are_401_on_every_route(
    api: TestClient, app_engine: Engine, world: World, route: str, kind: str
) -> None:
    wo = _wo(app_engine, world, offered=route in OFFER_CELLS)
    cid = world.t.contractors["marco"].contractor_id
    assert cid is not None
    headers = _bad_token(world, kind, app_engine)
    method, path, kwargs = ROUTES[route](cid, wo)
    before = _snapshot(app_engine, wo)
    res = api.request(method, path, headers=headers, **kwargs)
    assert res.status_code == 401, (route, kind, res.text)
    assert _snapshot(app_engine, wo) == before


# --- fm is a distinct role: same cells as the owner ------------------------------------------


@pytest.mark.parametrize("route", ALL_ROUTES)
def test_T_AUTH_6_fm_cells_equal_owner_cells(
    api: TestClient, app_engine: Engine, world: World, route: str
) -> None:
    wo = _wo(app_engine, world, offered=route in OFFER_CELLS)
    cid = world.t.contractors["marco"].contractor_id
    assert cid is not None
    method, path, kwargs = ROUTES[route](cid, wo)
    before = _snapshot(app_engine, wo)
    res = api.request(method, path, headers=world.t.fm.auth, **kwargs)
    assert res.status_code == EXPECTED[route]["owner"], (route, res.text)
    if res.status_code >= 400:
        assert _snapshot(app_engine, wo) == before
    elif route == "get_wo":
        assert "ranked_candidates" in res.json()


# --- the other gated and authenticated routes ------------------------------------------------

DISPATCH_BODY = {
    "asset_id": str(uuid.uuid4()),
    "symptom": "No cooling",
    "sla_minutes": 15,
    "candidates": [{"contractor_id": str(uuid.uuid4()), "match_score": 0.9, "reason": "near"}],
}


def test_T_AUTH_6_dispatch_create_is_owner_only(api: TestClient, world: World) -> None:
    url = "/v1/dispatch/workorders"
    assert (
        api.post(url, json=DISPATCH_BODY, headers=world.t.contractors["marco"].auth).status_code
        == 403
    )
    assert api.post(url, json=DISPATCH_BODY).status_code == 401
    # Owner/FM pass the gate (the unknown asset then 404s inside their own tenant, D10 H-6).
    for who in (world.t.owner, world.t.fm):
        assert api.post(url, json=DISPATCH_BODY, headers=who.auth).status_code == 404


def test_T_AUTH_6_me_and_catalog_need_a_valid_token(api: TestClient, world: World) -> None:
    for path in ("/v1/me", "/v1/failure-codes"):
        assert api.get(path).status_code == 401, path
        assert api.get(path, headers=_auth(world, "expired")).status_code == 401, path
        for who in ("own", "owner"):
            assert api.get(path, headers=_auth(world, who)).status_code == 200, (path, who)


# --- work orders in other relationships: offeree, past candidates -----------------------------

Setup = Callable[[Engine, World], uuid.UUID]


def _offeree(engine: Engine, w: World) -> uuid.UUID:
    return _wo(engine, w, offered=True)


def _reassigned(engine: Engine, w: World) -> uuid.UUID:
    m, a = w.t.contractors["marco"], w.t.contractors["ana"]
    with engine.begin() as conn:
        return make_offer(conn, w.t, [(m, "EXPIRED"), (a, "OFFERED")], current=a)


def _declined(engine: Engine, w: World) -> uuid.UUID:
    m, a = w.t.contractors["marco"], w.t.contractors["ana"]
    with engine.begin() as conn:
        return make_offer(
            conn, w.t, [(m, "DECLINED"), (a, "OFFERED")], current=a, responded_at=wall_now()
        )


def _lapsed(engine: Engine, w: World) -> uuid.UUID:
    m = w.t.contractors["marco"]
    with engine.begin() as conn:
        return make_offer(
            conn, w.t, [(m, "OFFERED")], current=m, deadline=wall_now() - timedelta(minutes=1)
        )


# Marco's expected status per route on each relationship (row 9-13 of the plan's §2.1 table).
PAST = {
    "accept_me": 409,
    "decline_me": 409,
    "get_wo": 404,
    "transition": 403,
    "photo": 403,
    "complete": 403,
}
RELATIONSHIPS: dict[str, tuple[Setup, dict[str, int]]] = {
    # An offeree may read and answer, but cannot do bound-only work before accepting.
    "offeree": (_offeree, {"get_wo": 200, "transition": 403, "photo": 403, "complete": 403}),
    "reassigned": (_reassigned, PAST),
    "declined": (_declined, PAST),
    "lapsed": (_lapsed, PAST),
}
REL_CELLS = [(rel, route) for rel, (_, cells) in RELATIONSHIPS.items() for route in cells]


@pytest.mark.parametrize(("rel", "route"), REL_CELLS, ids=[f"{r}-{x}" for r, x in REL_CELLS])
def test_T_AUTH_6_relationship_cells(
    api: TestClient, app_engine: Engine, world: World, rel: str, route: str
) -> None:
    setup, cells = RELATIONSHIPS[rel]
    wo = setup(app_engine, world)
    marco = world.t.contractors["marco"]
    assert marco.contractor_id is not None
    method, path, kwargs = ROUTES[route](marco.contractor_id, wo)
    before = _snapshot(app_engine, wo)
    res = api.request(method, path, headers=marco.auth, **kwargs)
    assert res.status_code == cells[route], (rel, route, res.text)
    if res.status_code == 409:
        assert res.json()["error"]["code"] == "OFFER_UNAVAILABLE"
    if rel != "lapsed" and res.status_code >= 400:
        # (A lapsed offer is expired lazily and committed by the gate, FR-5.2.)
        assert _snapshot(app_engine, wo) == before


# --- structural: every gated route in ROUTE_ACTIONS has a matrix cell -------------------------

TEMPLATES = {
    "schedule_contractor": ("GET", "/v1/contractor/{cid}/schedule"),
    "schedule_me": ("GET", "/v1/me/schedule"),
    "accept_contractor": ("POST", "/v1/contractor/{cid}/accept/{wo}"),
    "accept_me": ("POST", "/v1/me/accept/{wo}"),
    "decline_contractor": ("POST", "/v1/contractor/{cid}/decline/{wo}"),
    "decline_me": ("POST", "/v1/me/decline/{wo}"),
    "get_wo": ("GET", "/v1/workorders/{wo}"),
    "transition": ("POST", "/v1/workorders/{wo}/transition"),
    "photo": ("POST", "/v1/workorders/{wo}/photos"),
    "complete": ("POST", "/v1/workorders/{wo}/complete"),
}
# Covered by their own tests above (owner-only creation), not by the contractor matrix.
MATRIX_ALLOWLIST = {("POST", "/v1/dispatch/workorders")}


def test_T_AUTH_14_every_gated_route_has_a_matrix_cell() -> None:
    from app.identity_gate.routes import ROUTE_ACTIONS

    assert set(TEMPLATES) == set(ROUTES)
    covered = set(TEMPLATES.values()) | MATRIX_ALLOWLIST
    assert set(ROUTE_ACTIONS) <= covered, set(ROUTE_ACTIONS) - covered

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

"""`GET /workorders/{wo}` and the accept response over the Decision Engine port (M2-T2).

T-WO-2 (A half), T-WO-3 (A), T-WO-4 (A), T-ACC-1 (A). FR-3.1-3.6, FR-4.1, FR-10.1 (owner view).
"""

import os
import uuid
from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from app.clock import wall_now
from app.contract.workorders import OwnerWorkOrderDetail, WorkOrderDetail
from app.db.models import DecisionPacket
from app.db.session import get_engine
from app.main import create_app
from app.seed import packets
from app.settings import normalize_database_url
from app.workorders.detail import NO_HISTORY_SUMMARY
from tests.conftest import make_settings
from tests.integration.factories import Tenant, make_offer, make_tenant

pytestmark = pytest.mark.integration

PACKET_SECTIONS = {
    "asset_identity",
    "recent_events",
    "recent_maintenance",
    "active_insights",
    "predicted_parts",
}


@pytest.fixture
def api(migrated_db: None) -> Iterator[TestClient]:
    url = normalize_database_url(os.environ["DATABASE_URL"])
    with TestClient(create_app(make_settings(url, env="ci"))) as c:
        yield c
    get_engine.cache_clear()


@pytest.fixture
def t(app_engine: Engine) -> Tenant:
    with app_engine.begin() as conn:
        return make_tenant(conn, ["marco", "ana"])


def _give_packet(engine: Engine, t: Tenant) -> None:
    """The tenant's asset gets the RTU-04 style packet (the stub engine reads this table)."""
    decision, packet = packets.rtu04(wall_now())
    with Session(engine) as s:
        s.add(
            DecisionPacket(
                asset_id=t.asset_id,
                tenant_id=t.tenant_id,
                predicted_failure_code=packets.RTU04_PREDICTED,
                likely_cause=packets.RTU04_LIKELY_CAUSE,
                decision=decision,
                packet=packet,
            )
        )
        s.commit()


def _offered(engine: Engine, t: Tenant) -> uuid.UUID:
    m, a = t.contractors["marco"], t.contractors["ana"]
    with engine.begin() as conn:
        return make_offer(conn, t, [(m, "OFFERED"), (a, "QUEUED")], current=m)


def _keys(obj: Any) -> set[str]:
    """Every dict key anywhere in a JSON value."""
    if isinstance(obj, dict):
        return set(obj) | {k for v in obj.values() for k in _keys(v)}
    if isinstance(obj, list):
        return {k for v in obj for k in _keys(v)}
    return set()


def test_T_WO_3_no_packet_asset_gets_the_honest_symptom_only_detail(
    api: TestClient, t: Tenant, app_engine: Engine
) -> None:
    wo = _offered(app_engine, t)  # the asset has no decision_packets row (AHU-NEW-01 case)
    res = api.get(f"/v1/workorders/{wo}", headers=t.contractors["marco"].auth)
    assert res.status_code == 200
    body = res.json()
    assert body["pre_diagnostic_available"] is False
    assert body["packet"] is None
    assert body["predicted_failure_code"] is None
    d = body["decision"]
    assert d["evidence_summary"] == NO_HISTORY_SUMMARY
    for absent in ("health_score", "failure_risk", "root_cause", "recommended_action"):
        assert d[absent] is None, absent  # no fabricated cause, score or action
    assert d["evidence"] == []
    assert body["symptom"] == "Discharge air too warm"
    WorkOrderDetail.model_validate(body)


def test_T_WO_2_packet_asset_serves_every_section(
    api: TestClient, t: Tenant, app_engine: Engine
) -> None:
    _give_packet(app_engine, t)
    wo = _offered(app_engine, t)
    body = api.get(f"/v1/workorders/{wo}", headers=t.contractors["marco"].auth).json()
    assert body["pre_diagnostic_available"] is True
    assert set(body["packet"]) == PACKET_SECTIONS
    assert all(body["packet"][k] for k in PACKET_SECTIONS)
    assert body["decision"]["root_cause"]
    assert body["decision"]["failure_risk"] == "HIGH"
    assert body["predicted_failure_code"] == "COMP-CONTACTOR"


def test_T_WO_4_contractor_response_has_no_ranked_candidates_key(
    api: TestClient, t: Tenant, app_engine: Engine
) -> None:
    _give_packet(app_engine, t)
    wo = _offered(app_engine, t)
    marco = t.contractors["marco"]
    for path in (f"/v1/workorders/{wo}", f"/v1/me/accept/{wo}"):
        res = (
            api.post(path, headers=marco.auth)
            if "accept" in path
            else api.get(path, headers=marco.auth)
        )
        assert res.status_code == 200, path
        assert "ranked_candidates" not in _keys(res.json()), path
    # Still true once bound, from the other contractor's perspective too (Ana never sees ranks).
    ana = api.get(f"/v1/workorders/{wo}", headers=t.contractors["ana"].auth)
    assert ana.status_code == 404  # queued candidate: not offered, so not visible (row 12)
    assert "ranked_candidates" not in _keys(ana.json())


def test_T_WO_4_owner_and_fm_get_the_ranked_candidates(
    api: TestClient, t: Tenant, app_engine: Engine
) -> None:
    wo = _offered(app_engine, t)
    for who in (t.owner, t.fm):
        res = api.get(f"/v1/workorders/{wo}", headers=who.auth)
        assert res.status_code == 200
        owner_view = OwnerWorkOrderDetail.model_validate(res.json())
        assert [c.rank for c in owner_view.ranked_candidates] == [1, 2]


def test_owner_cross_tenant_get_is_404(api: TestClient, t: Tenant, app_engine: Engine) -> None:
    with app_engine.begin() as conn:
        other = make_tenant(conn, ["marco", "ana"])
    wo = _offered(app_engine, other)
    assert api.get(f"/v1/workorders/{wo}", headers=t.owner.auth).status_code == 404


def test_T_ACC_1_accept_returns_the_full_packet_and_detail_matches_without_a_second_fetch(
    api: TestClient, t: Tenant, app_engine: Engine
) -> None:
    _give_packet(app_engine, t)
    wo = _offered(app_engine, t)
    marco = t.contractors["marco"]
    res = api.post(f"/v1/me/accept/{wo}", headers=marco.auth)
    assert res.status_code == 200
    accepted = res.json()
    assert accepted["pre_diagnostic_available"] is True
    assert set(accepted["packet"]) == PACKET_SECTIONS
    assert accepted["predicted_failure_code"] == "COMP-CONTACTOR"
    # A later fetch returns the same packet and decision (the accept response was already complete).
    again = api.get(f"/v1/workorders/{wo}", headers=marco.auth).json()
    for key in ("packet", "decision", "pre_diagnostic_available", "predicted_failure_code"):
        assert again[key] == accepted[key], key
    # D10 L-4: the prediction the contractor saw is snapshotted on the work order.
    with app_engine.connect() as conn:
        snap = conn.execute(
            text("SELECT predicted_failure_code FROM workorders WHERE id = :w"), {"w": wo}
        ).scalar_one()
    assert snap == "COMP-CONTACTOR"


def test_T_ACC_1_accept_without_a_packet_is_the_no_history_detail(
    api: TestClient, t: Tenant, app_engine: Engine
) -> None:
    wo = _offered(app_engine, t)
    body = api.post(f"/v1/me/accept/{wo}", headers=t.contractors["marco"].auth).json()
    assert body["pre_diagnostic_available"] is False
    assert body["packet"] is None
    assert body["decision"]["evidence_summary"] == NO_HISTORY_SUMMARY

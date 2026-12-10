"""Completion against Postgres: T-COMP-6, T-COMP-8, T-COMP-9, T-IDEM-1 (complete).
FR-7.1 (server), FR-7.4, FR-7.5; D10 H-3, H-4, M-8, L-4."""

import json
import os
import threading
import uuid
from collections.abc import Iterator
from datetime import UTC, datetime
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from app.contract.workorders import CompletionReport
from app.core.errors import ApiError
from app.db.session import get_engine
from app.main import create_app
from app.settings import normalize_database_url
from app.workorders.completion import complete
from tests.conftest import make_settings
from tests.integration.factories import Person, Tenant, make_offer, make_tenant

pytestmark = pytest.mark.integration

BODY: dict[str, Any] = {
    "failure_code": "T5-CONTACTOR",
    "actual_fault_matched": True,
    "labor_hours": 1.5,
    "technician_id": "Marco",
}
KEY = "complete-key-0001"


@pytest.fixture
def api(migrated_db: None) -> Iterator[TestClient]:
    url = normalize_database_url(os.environ["DATABASE_URL"])
    with TestClient(create_app(make_settings(url, env="ci"))) as c:
        yield c
    get_engine.cache_clear()


@pytest.fixture
def t(app_engine: Engine) -> Tenant:
    with app_engine.begin() as conn:
        for code, group in [
            ("T5-CONTACTOR", "COMPRESSOR"),
            ("T5-CAPACITOR", "COMPRESSOR"),
            ("T5-LEAK", "REFRIGERANT"),
        ]:
            conn.execute(
                text(
                    "INSERT INTO failure_codes (subtype, code, component_group, label) "
                    "VALUES ('RTU', :c, :g, :c) ON CONFLICT DO NOTHING"
                ),
                {"c": code, "g": group},
            )
        return make_tenant(conn, ["marco", "ana"])


def _job(
    engine: Engine, t: Tenant, state: str = "IN_PROGRESS", predicted: str | None = "T5-CONTACTOR"
) -> uuid.UUID:
    p = t.contractors["marco"]
    with engine.begin() as conn:
        wo = make_offer(conn, t, [(p, "ACCEPTED")], state=state, current=p)
        conn.execute(
            text("UPDATE workorders SET predicted_failure_code = :p WHERE id = :w"),
            {"p": predicted, "w": wo},
        )
    return wo


def _post(
    api: TestClient, wo: uuid.UUID, body: dict[str, Any], who: Person, key: str | None = KEY
) -> Any:
    headers = dict(who.auth)
    if key:
        headers["Idempotency-Key"] = key
    # ASCII-escaped JSON on the wire, so a lone surrogate reaches the server as "\\ud800".
    headers["Content-Type"] = "application/json"
    return api.post(
        f"/v1/workorders/{wo}/complete", content=json.dumps(body).encode("ascii"), headers=headers
    )


def _count(engine: Engine, table: str, wo: uuid.UUID, where: str = "TRUE") -> int:
    # `table` and `where` are test-controlled literals.
    with engine.connect() as conn:
        return int(
            conn.execute(
                text(f"SELECT count(*) FROM {table} WHERE wo_id = :w AND {where}"),  # noqa: S608
                {"w": wo},
            ).scalar_one()
        )


def _photo(engine: Engine, t: Tenant, wo: uuid.UUID) -> uuid.UUID:
    pid = uuid.uuid4()
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO photos (id, tenant_id, wo_id, key, content_type, bytes, sha256, "
                "uploaded_by_user_id, created_at) VALUES (:i, :t, :w, :k, 'image/jpeg', 1, :h, "
                ":u, now())"
            ),
            {
                "i": pid,
                "t": t.tenant_id,
                "w": wo,
                "k": f"wo/{wo}/{pid}",
                "h": "0" * 64,
                "u": t.contractors["marco"].user_id,
            },
        )
    return pid


def test_T_COMP_6_complete_records_everything_once(
    api: TestClient, t: Tenant, app_engine: Engine
) -> None:
    m = t.contractors["marco"]
    wo = _job(app_engine, t)
    res = _post(api, wo, BODY, m)
    assert res.status_code == 200, res.text
    assert res.json()["calibration_label"] == "MATCH"
    assert res.json()["record_updated"] is True
    assert "server_time" in res.json()
    with app_engine.connect() as conn:
        row = conn.execute(
            text("SELECT status, failure_code, completed_at FROM workorders WHERE id = :w"),
            {"w": wo},
        ).one()
        state = conn.execute(
            text("SELECT state FROM dispatch WHERE wo_id = :w"), {"w": wo}
        ).scalar()
    assert (row.status, row.failure_code, state) == ("COMPLETED", "T5-CONTACTOR", "COMPLETED")
    assert row.completed_at is not None
    assert _count(app_engine, "completion_reports", wo) == 1
    assert _count(app_engine, "calibration_records", wo, "label = 'MATCH'") == 1
    assert _count(app_engine, "memory_events", wo, "type = 'OUTCOME'") == 1


def test_T_COMP_6_same_key_replays_and_a_different_key_conflicts(
    api: TestClient, t: Tenant, app_engine: Engine
) -> None:
    m = t.contractors["marco"]
    wo = _job(app_engine, t)
    first = _post(api, wo, BODY, m)
    again = _post(api, wo, BODY, m)
    assert again.status_code == 200
    assert again.json()["calibration_label"] == first.json()["calibration_label"]
    other = _post(api, wo, BODY, m, key="another-key-0002")
    assert other.status_code == 409
    assert other.json()["error"]["code"] == "ALREADY_COMPLETED"
    nokey = _post(api, wo, BODY, m, key=None)
    assert nokey.status_code == 409
    reused = _post(api, wo, {**BODY, "labor_hours": 2.0}, m)
    assert reused.status_code == 422
    assert reused.json()["error"]["code"] == "IDEMPOTENCY_KEY_REUSED"
    assert _count(app_engine, "completion_reports", wo) == 1
    assert _count(app_engine, "calibration_records", wo) == 1
    assert _count(app_engine, "memory_events", wo, "type = 'OUTCOME'") == 1


def test_T_IDEM_1_complete_keys_are_scoped_to_the_work_order(
    api: TestClient, t: Tenant, app_engine: Engine
) -> None:
    m = t.contractors["marco"]
    wo1, wo2 = _job(app_engine, t), _job(app_engine, t)
    assert _post(api, wo1, BODY, m).status_code == 200
    assert _post(api, wo2, BODY, m).status_code == 200  # same key, another WO: a new request
    assert _count(app_engine, "completion_reports", wo2) == 1


def test_T_COMP_8_concurrent_completions_exactly_one_wins(
    api: TestClient, t: Tenant, app_engine: Engine
) -> None:
    m = t.contractors["marco"]
    wo = _job(app_engine, t)
    results: list[int] = []
    barrier = threading.Barrier(4)

    def go(i: int) -> None:
        barrier.wait()
        results.append(_post(api, wo, BODY, m, key=f"concurrent-key-{i:04d}").status_code)

    threads = [threading.Thread(target=go, args=(i,)) for i in range(4)]
    for th in threads:
        th.start()
    for th in threads:
        th.join()
    assert sorted(results) == [200, 409, 409, 409]
    assert _count(app_engine, "completion_reports", wo) == 1
    assert _count(app_engine, "calibration_records", wo) == 1
    assert _count(app_engine, "memory_events", wo, "type = 'OUTCOME'") == 1


@pytest.mark.parametrize(
    "extra",
    [
        {"label": "MATCH"},
        {"actor_user_id": str(uuid.uuid4())},
        {"at": "2020-01-01T00:00:00Z"},
        {"predicted_failure_code": "T5-LEAK"},
        {"labor_hours": 0},
        {"labor_hours": 24.25},
        {"labor_hours": 1.3},
        {"notes": "x" * 4001},
        {"photo_ids": [str(uuid.uuid4()) for _ in range(5)]},
        {"failure_code": "NOT-IN-CATALOG"},
        {"photo_ids": [str(uuid.uuid4())]},  # not this WO's photo
    ],
)
def test_T_COMP_9_mass_assignment_bounds_and_foreign_photos_are_rejected(
    api: TestClient, t: Tenant, app_engine: Engine, extra: dict[str, Any]
) -> None:
    m = t.contractors["marco"]
    wo = _job(app_engine, t)
    res = _post(api, wo, {**BODY, **extra}, m)
    assert res.status_code == 422, res.text
    assert res.json()["error"]["code"] == "VALIDATION_ERROR"
    assert _count(app_engine, "completion_reports", wo) == 0
    assert _count(app_engine, "calibration_records", wo) == 0


def test_T_COMP_9_photos_of_this_work_order_are_accepted_but_not_other_work_orders(
    api: TestClient, t: Tenant, app_engine: Engine
) -> None:
    m = t.contractors["marco"]
    wo, other = _job(app_engine, t), _job(app_engine, t)
    mine, theirs = _photo(app_engine, t, wo), _photo(app_engine, t, other)
    assert _post(api, wo, {**BODY, "photo_ids": [str(theirs)]}, m).status_code == 422
    assert _post(api, wo, {**BODY, "photo_ids": [str(mine), str(mine)]}, m).status_code == 422
    assert _post(api, wo, {**BODY, "photo_ids": [str(mine)]}, m).status_code == 200


@pytest.mark.parametrize(
    ("predicted", "actual", "label"),
    [
        ("T5-CONTACTOR", "T5-CONTACTOR", "MATCH"),
        ("T5-CONTACTOR", "T5-CAPACITOR", "PARTIAL"),
        ("T5-CONTACTOR", "T5-LEAK", "MISS"),
        (None, "T5-LEAK", "NO_PREDICTION"),
    ],
)
def test_T_COMP_9_label_uses_the_dispatch_time_snapshot_and_never_writes_the_prediction(
    api: TestClient, t: Tenant, app_engine: Engine, predicted: str | None, actual: str, label: str
) -> None:
    m = t.contractors["marco"]
    wo = _job(app_engine, t, predicted=predicted)
    res = _post(api, wo, {**BODY, "failure_code": actual}, m)
    assert res.json()["calibration_label"] == label
    with app_engine.connect() as conn:
        row = conn.execute(
            text("SELECT failure_code, predicted_failure_code FROM workorders WHERE id = :w"),
            {"w": wo},
        ).one()
    assert (row.failure_code, row.predicted_failure_code) == (actual, predicted)


def test_T_COMP_9_only_the_bound_contractor_and_an_open_job_can_complete(
    api: TestClient, t: Tenant, app_engine: Engine
) -> None:
    wo = _job(app_engine, t)
    assert _post(api, wo, BODY, t.contractors["ana"]).status_code in (403, 404, 409)
    assert _post(api, wo, BODY, t.owner).status_code in (403, 404)
    assert _count(app_engine, "completion_reports", wo) == 0


def test_T_COMP_9_in_flight_completion_after_reassignment_cannot_write(
    app_engine: Engine, t: Tenant
) -> None:
    """The gate passed before the lock; the WO then moved off Marco (same re-assert as
    `transition()`, M2-T3 review). Completion must refuse and write nothing."""
    marco, ana = t.contractors["marco"], t.contractors["ana"]
    with app_engine.begin() as conn:
        wo = make_offer(
            conn, t, [(marco, "ACCEPTED"), (ana, "QUEUED")], state="ACCEPTED", current=marco
        )
        conn.execute(
            text(
                "UPDATE dispatch SET state = 'PENDING', current_contractor_id = :a, "
                "sla_deadline = now() + interval '5 min' WHERE wo_id = :w"
            ),
            {"w": wo, "a": ana.cid},
        )
    with Session(app_engine) as db:
        with pytest.raises(ApiError) as exc:
            complete(
                db,
                wo_id=wo,
                actor_user_id=marco.user_id,
                actor_contractor_id=marco.cid,
                body=CompletionReport.model_validate(BODY),
                idem=None,
                now=datetime.now(UTC),
            )
        assert exc.value.status_code == 409
        db.rollback()
    assert _count(app_engine, "completion_reports", wo) == 0
    assert _count(app_engine, "memory_events", wo) == 0


@pytest.mark.parametrize(
    "field",
    [
        {"notes": "a\u0000b"},
        {"technician_id": "Mar\u0000co"},
        {"notes": "bell\u0007"},
        {"parts_used": [{"description": "x\u0000y", "qty": 1}]},
        {"parts_used": [{"part_code": "P\u0000", "description": "fuse", "qty": 1}]},
        {"notes": "\ud800"},
        {"technician_id": "x\udfff"},
        {"parts_used": [{"description": "lone \ud83d surrogate", "qty": 1}]},
    ],
)
def test_T_COMP_9_control_characters_in_free_text_are_422_not_500(
    api: TestClient, t: Tenant, app_engine: Engine, field: dict[str, Any]
) -> None:
    m = t.contractors["marco"]
    wo = _job(app_engine, t)
    res = _post(api, wo, {**BODY, **field}, m)
    assert res.status_code == 422, res.text
    assert res.json()["error"]["code"] == "VALIDATION_ERROR"
    assert _count(app_engine, "completion_reports", wo) == 0


def test_T_COMP_9_newlines_and_tabs_in_notes_are_kept(
    api: TestClient, t: Tenant, app_engine: Engine
) -> None:
    wo = _job(app_engine, t)
    res = _post(api, wo, {**BODY, "notes": "line one\r\n\tline two"}, t.contractors["marco"])
    assert res.status_code == 200, res.text


def test_T_COMP_9_outcome_is_stamped_after_the_latest_committed_event(
    api: TestClient, t: Tenant, app_engine: Engine
) -> None:
    from datetime import timedelta

    from app.clock import clock, wall_now

    m = t.contractors["marco"]
    wo = _job(app_engine, t)
    clock.enable_fake(True)
    try:
        clock.set(wall_now() + timedelta(minutes=5))
        adv = api.post(
            f"/v1/workorders/{wo}/transition",
            json={"action": "advance", "stage": "EN_ROUTE"},
            headers=m.auth,
        )
        assert adv.status_code == 200, adv.text
        clock.set(wall_now())  # earlier than the committed ADVANCE
        assert _post(api, wo, BODY, m).status_code == 200
    finally:
        clock.enable_fake(False)
    with app_engine.connect() as conn:
        rows = conn.execute(
            text("SELECT type, at FROM memory_events WHERE wo_id = :w ORDER BY at, id"), {"w": wo}
        ).all()
        created = conn.execute(
            text("SELECT created_at FROM calibration_records WHERE wo_id = :w"), {"w": wo}
        ).scalar_one()
    assert [r.type for r in rows] == ["ADVANCE", "OUTCOME"]
    assert rows[1].at > rows[0].at
    assert created == rows[1].at


def test_T_IDEM_1_completion_row_stores_the_scope_qualified_key(
    api: TestClient, t: Tenant, app_engine: Engine
) -> None:
    from app.core.idempotency import canonical_hash, idempotency_request
    from app.core.idempotency_store import scoped_event_key

    m = t.contractors["marco"]
    wo = _job(app_engine, t)
    assert _post(api, wo, BODY, m).status_code == 200
    idem = idempotency_request(
        key=KEY,
        user_id=m.user_id,
        method="POST",
        route_template="/v1/workorders/{wo}/complete",
        target_id=wo,
        request_hash=canonical_hash(CompletionReport.model_validate(BODY)),
    )
    assert idem is not None
    with app_engine.connect() as conn:
        stored = conn.execute(
            text("SELECT idempotency_key FROM completion_reports WHERE wo_id = :w"), {"w": wo}
        ).scalar_one()
    assert stored == scoped_event_key(idem)

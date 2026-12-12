"""T-INBOX-1 (B): the inbox card teaser, health score and risk come from the engine (FR-2.3).

A live inbox used to run on an empty teaser source, so the card never said "Likely: X" and
showed no health score or risk even for an asset with a full packet.
"""

import os
from collections.abc import Iterator
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from app.clock import wall_now
from app.contract.schedule import ScheduleResponse
from app.db.models import DecisionPacket
from app.db.session import get_engine
from app.main import create_app
from app.seed import packets
from app.settings import normalize_database_url
from tests.conftest import make_settings
from tests.integration.factories import make_offer, make_tenant

pytestmark = pytest.mark.integration


@pytest.fixture
def api(migrated_db: None) -> Iterator[TestClient]:
    url = normalize_database_url(os.environ["DATABASE_URL"])
    with TestClient(create_app(make_settings(url, env="ci"))) as c:
        yield c
    get_engine.cache_clear()


def test_T_INBOX_1_card_carries_the_packet_teaser_and_risk(
    api: TestClient, app_engine: Engine
) -> None:
    with app_engine.begin() as conn:
        t = make_tenant(conn, ["marco", "ana"])
        m, a = t.contractors["marco"], t.contractors["ana"]
        make_offer(conn, t, [(m, "OFFERED"), (a, "QUEUED")], current=m)
    decision, packet = packets.rtu04(wall_now())
    with Session(app_engine) as s:
        s.add(
            DecisionPacket(
                asset_id=t.asset_id,
                tenant_id=t.tenant_id,
                predicted_failure_code=packets.RTU04_PREDICTED,
                likely_cause=packets.RTU04_LIKELY_CAUSE,
                confidence=Decimal(str(packets.RTU04_CONFIDENCE)),
                decision=decision,
                packet=packet,
            )
        )
        s.commit()

    res = api.get("/v1/me/schedule", headers=m.auth)
    assert res.status_code == 200, res.text
    (card,) = ScheduleResponse.model_validate(res.json()).offers
    assert card.teaser.likely_cause == packets.RTU04_LIKELY_CAUSE
    assert card.teaser.confidence == pytest.approx(packets.RTU04_CONFIDENCE)
    assert card.health_score == 54
    assert card.failure_risk == "HIGH"


def test_T_INBOX_1_card_without_a_packet_has_an_empty_teaser(
    api: TestClient, app_engine: Engine
) -> None:
    with app_engine.begin() as conn:
        t = make_tenant(conn, ["marco", "ana"])
        m, a = t.contractors["marco"], t.contractors["ana"]
        make_offer(conn, t, [(m, "OFFERED"), (a, "QUEUED")], current=m)

    res = api.get("/v1/me/schedule", headers=m.auth)
    assert res.status_code == 200, res.text
    (card,) = ScheduleResponse.model_validate(res.json()).offers
    assert card.teaser.likely_cause is None
    assert card.health_score is None
    assert card.failure_risk is None

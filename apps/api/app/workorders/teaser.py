"""Inbox card teaser, health score and failure risk from the Decision Engine (FR-2.3, FR-2.4).

The schedule used to run on `NullTeaserSource`, so a live inbox never showed "Likely: X", the
health score or the risk badge even for an asset with a full packet (RTU-04). This adapter reads
them from the engine port; an asset without a packet gets the empty teaser (FR-3.4), nothing
fabricated.
"""

from uuid import UUID

from sqlalchemy.orm import Session

from app.contract.schedule import FailureRisk, Teaser
from app.db.models import Asset
from app.decision_engine.port import DecisionEngine
from app.workorders.summary import AssetTeaser


class EngineTeaserSource:
    def __init__(self, db: Session, engine: DecisionEngine) -> None:
        self.db = db
        self.engine = engine
        self._seen: dict[UUID, AssetTeaser] = {}

    def teaser(self, asset_id: UUID) -> AssetTeaser:
        if asset_id not in self._seen:
            self._seen[asset_id] = self._load(asset_id)
        return self._seen[asset_id]

    def _load(self, asset_id: UUID) -> AssetTeaser:
        asset = self.db.get(Asset, asset_id)
        found = self.engine.get_packet(asset) if asset is not None else None
        if found is None:
            return AssetTeaser(Teaser())
        score = found.decision.get("health_score")
        risk = found.decision.get("failure_risk")
        return AssetTeaser(
            Teaser(likely_cause=found.likely_cause, confidence=found.confidence),
            health_score=score if isinstance(score, int) else None,
            failure_risk=FailureRisk(risk) if risk else None,
        )

"""`POST /workorders/{wo}/complete` service (FR-7.1 server side, FR-7.4, FR-7.5; D10 H-3, H-4, M-8).

One transaction, serialised per WO by `SELECT … FOR UPDATE` on the dispatch row, the same lock
`transition()` takes, so completion and a lifecycle advance or undo can never interleave:

1. lock the dispatch row; re-assert under it that the actor is still the bound contractor
   (SLA expiry or reassignment may have moved the WO since the gate ran);
2. idempotent replay of the same (user, scope, key) returns the stored result;
3. an already completed WO → `409 ALREADY_COMPLETED` (a different key, or none);
4. validate the code against the asset subtype's catalog and the photo ids against this WO → 422;
5. write `completion_reports`, set `workorders.failure_code` (once, trigger-backed) and status,
   label calibration from the dispatch-time prediction snapshot, append the OUTCOME memory event
   through `MemorySeam`, move the dispatch to `COMPLETED`, store the idempotency record.

The predicted code is never written to `failure_code`: only the submitted one is.
"""

from datetime import datetime, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.calibration.records import record_calibration
from app.catalog.service import component_groups
from app.contract.common import ErrorCode
from app.contract.workorders import CalibrationLabel, CompletionReport, CompletionResponse
from app.core.errors import ApiError
from app.core.idempotency import IdempotencyRequest
from app.core.idempotency_store import lookup, save, scoped_event_key
from app.db.models import Asset, Dispatch, Photo, WorkOrder
from app.db.models import CompletionReport as CompletionRow
from app.memory.postgres import PostgresMemorySeam
from app.memory.seam import NewEvent
from app.workorders.transition import BOUND_STATES, refused


def complete(
    db: Session,
    *,
    wo_id: UUID,
    actor_user_id: UUID,
    actor_contractor_id: UUID | None,
    body: CompletionReport,
    idem: IdempotencyRequest | None,
    now: datetime,
) -> CompletionResponse | dict[str, Any]:
    """Returns the response model, or the stored body of an idempotent replay."""
    dispatch = db.execute(
        select(Dispatch).where(Dispatch.wo_id == wo_id).with_for_update()
    ).scalar_one()
    if (
        actor_contractor_id is None
        or dispatch.current_contractor_id != actor_contractor_id
        or dispatch.state not in BOUND_STATES
    ):
        raise refused()
    if idem is not None and (stored := lookup(db, idem)) is not None:
        return stored.body
    if dispatch.state == "COMPLETED":
        raise ApiError(409, ErrorCode.ALREADY_COMPLETED)

    seam = PostgresMemorySeam(db)
    # `now` was read before this request waited for the lock: never stamp earlier than a committed
    # event (strictly later, so the (at, id) order never ties), as `transition()` does.
    now = max([now, *(e.at + timedelta(microseconds=1) for e in seam.list(wo_id))])
    wo = db.get_one(WorkOrder, wo_id)
    asset = db.get_one(Asset, wo.asset_id)
    groups = component_groups(db, asset.subtype)
    if body.failure_code not in groups:
        raise ApiError(422, ErrorCode.VALIDATION_ERROR, "failure_code is not in the catalog")
    if len(set(body.photo_ids)) != len(body.photo_ids):
        raise ApiError(422, ErrorCode.VALIDATION_ERROR, "photo_ids must be unique")
    if body.photo_ids:
        owned = db.scalar(
            select(func.count())
            .select_from(Photo)
            .where(Photo.wo_id == wo_id, Photo.id.in_(body.photo_ids))
        )
        if owned != len(body.photo_ids):
            raise ApiError(
                422, ErrorCode.VALIDATION_ERROR, "photo_ids must belong to this work order"
            )

    db.add(
        CompletionRow(
            wo_id=wo_id,
            tenant_id=wo.tenant_id,
            actor_user_id=actor_user_id,
            failure_code=body.failure_code,
            actual_fault_matched=body.actual_fault_matched,
            parts_used=[p.model_dump(mode="json") for p in body.parts_used],
            labor_hours=Decimal(str(body.labor_hours)),
            notes=body.notes,
            technician_id=body.technician_id,
            photo_ids=list(body.photo_ids),
            idempotency_key=scoped_event_key(idem) if idem is not None else None,
            submitted_at=now,
        )
    )
    wo.failure_code = body.failure_code
    wo.status = "COMPLETED"
    wo.completed_at = now
    label = record_calibration(
        db,
        wo=wo,
        actual_code=body.failure_code,
        actual_fault_matched=body.actual_fault_matched,
        actor_user_id=actor_user_id,
        groups=groups,
        at=now,
    )
    seam.append(
        NewEvent(
            wo.tenant_id,
            wo.asset_id,
            wo_id,
            "OUTCOME",
            actor_user_id,
            now,
            idempotency_key=scoped_event_key(idem) if idem is not None else None,
            payload={
                "failure_code": body.failure_code,
                "predicted_code": wo.predicted_failure_code,
                "label": label.value,
                "actual_fault_matched": body.actual_fault_matched,
            },
        )
    )
    dispatch.state = "COMPLETED"
    dispatch.version += 1
    dispatch.updated_at = now
    db.flush()

    response = CompletionResponse(
        calibration_label=CalibrationLabel(label.value), record_updated=True, server_time=now
    )
    if idem is not None:
        save(db, idem, 200, response.model_dump(mode="json", exclude={"server_time"}))
    return response

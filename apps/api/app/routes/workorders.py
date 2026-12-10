"""Work-order routes (spec §5; FR-3, FR-6, FR-7). Detail, photos, complete: M2-T2/T6/T5."""

from typing import Annotated

from fastapi import Depends, Request
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from app.clock import now
from app.contract.common import IdempotencyKeyHeader, error_responses
from app.contract.workorders import (
    CompletionReport,
    CompletionResponse,
    OwnerWorkOrderDetail,
    TransitionRequest,
    TransitionResponse,
    WorkOrderDetail,
)
from app.core.idempotency import canonical_hash, idempotency_request
from app.db.session import get_db
from app.decision_engine.stub import StubDecisionEngine
from app.identity_gate.deps import Authorized, gated_router
from app.identity_gate.policy import Action
from app.routes import API_PREFIX
from app.workorders.completion import complete
from app.workorders.detail import EngineDecisionSource, build_detail
from app.workorders.transition import transition

router = gated_router(prefix=API_PREFIX, tags=["workorders"])
DbSession = Annotated[Session, Depends(get_db)]
TRANSITION_ROUTE = API_PREFIX + "/workorders/{wo}/transition"
COMPLETE_ROUTE = API_PREFIX + "/workorders/{wo}/complete"


@router.get(
    "/workorders/{wo}",
    action=Action.GET_WO,
    operation_id="get_workorder",
    response_model=WorkOrderDetail | OwnerWorkOrderDetail,
    responses=error_responses(401, 403, 404, 422),
)
def get_workorder(target: Authorized, db: DbSession) -> WorkOrderDetail | OwnerWorkOrderDetail:
    """Detail + packet. Contractor view omits `ranked_candidates`; owner/FM view has it (FR-3.5)."""
    assert target.wo is not None  # noqa: S101 — the gate resolved the WO
    return build_detail(
        db,
        target.wo.wo_id,
        contractor_id=target.contractor_id,
        owner_view=target.principal.contractor_id is None,
        now=now(),
        decisions=EngineDecisionSource(db, StubDecisionEngine(db)),
    )


@router.post(
    TRANSITION_ROUTE.removeprefix(API_PREFIX),
    action=Action.TRANSITION,
    operation_id="transition_workorder",
    response_model=TransitionResponse,
    responses=error_responses(401, 403, 404, 409, 422),
)
def transition_workorder(
    target: Authorized,
    body: TransitionRequest,
    request: Request,
    db: DbSession,
    idempotency_key: IdempotencyKeyHeader = None,
) -> TransitionResponse | JSONResponse:
    """Advance EN_ROUTE → ARRIVED, or undo via a CORRECTION event (FR-6.1, FR-6.3, FR-6.4).
    The same `Idempotency-Key` returns the original result (D10 H-3); with a different body,
    422 IDEMPOTENCY_KEY_REUSED (D12)."""
    assert target.wo is not None  # noqa: S101 — the gate allowed a bound contractor (row 14)
    at = now()
    idem = idempotency_request(
        key=idempotency_key,
        user_id=target.principal.user_id,
        method=request.method,
        route_template=TRANSITION_ROUTE,
        target_id=target.wo.wo_id,
        request_hash=canonical_hash(body),
    )
    result = transition(
        db,
        wo_id=target.wo.wo_id,
        actor_user_id=target.principal.user_id,
        actor_contractor_id=target.principal.contractor_id,
        body=body,
        idem=idem,
        now=at,
    )
    db.commit()
    if isinstance(result, dict):  # idempotent replay of the stored response
        return JSONResponse({**result, "server_time": at.isoformat()})
    return result


@router.post(
    COMPLETE_ROUTE.removeprefix(API_PREFIX),
    action=Action.COMPLETE,
    operation_id="complete_workorder",
    response_model=CompletionResponse,
    responses=error_responses(401, 403, 404, 409, 422),
)
def complete_workorder(
    target: Authorized,
    body: CompletionReport,
    request: Request,
    db: DbSession,
    idempotency_key: IdempotencyKeyHeader = None,
) -> CompletionResponse | JSONResponse:
    """Submit the completion report; labels calibration (FR-7.4, FR-7.5). The same
    `Idempotency-Key` returns the original result; another key on a completed WO is
    `409 ALREADY_COMPLETED`."""
    assert target.wo is not None  # noqa: S101 — the gate allowed a bound contractor
    at = now()
    idem = idempotency_request(
        key=idempotency_key,
        user_id=target.principal.user_id,
        method=request.method,
        route_template=COMPLETE_ROUTE,
        target_id=target.wo.wo_id,
        request_hash=canonical_hash(body),
    )
    result = complete(
        db,
        wo_id=target.wo.wo_id,
        actor_user_id=target.principal.user_id,
        actor_contractor_id=target.principal.contractor_id,
        body=body,
        idem=idem,
        now=at,
    )
    db.commit()
    if isinstance(result, dict):  # idempotent replay of the stored response
        return JSONResponse({**result, "server_time": at.isoformat()})
    return result

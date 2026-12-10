"""T-COMP-9 / D10 M-8: free text that Postgres cannot store is a 422 on every request body, never a
500 (NUL, other control characters, lone surrogates). Newline, CR and tab stay allowed."""

import uuid

import pytest
from pydantic import ValidationError

from app.contract.auth import LoginRequest
from app.contract.dispatch import DispatchCreateRequest
from app.contract.schedule import DeclineRequest

BAD = ["a\u0000b", "bell\u0007", "\ud800", "x\udfffy"]


@pytest.mark.parametrize("bad", BAD)
def test_T_COMP_9_decline_note_rejects_unstorable_text(bad: str) -> None:
    with pytest.raises(ValidationError):
        DeclineRequest(note=bad)


@pytest.mark.parametrize("bad", BAD)
def test_T_COMP_9_dispatch_symptom_rejects_unstorable_text(bad: str) -> None:
    with pytest.raises(ValidationError):
        DispatchCreateRequest.model_validate(
            {
                "asset_id": str(uuid.uuid4()),
                "symptom": bad,
                "sla_minutes": 15,
                "candidates": [
                    {"contractor_id": str(uuid.uuid4()), "match_score": 0.9, "reason": "near"}
                ],
            }
        )


@pytest.mark.parametrize("bad", BAD)
def test_T_COMP_9_login_rejects_unstorable_email(bad: str) -> None:
    with pytest.raises(ValidationError):
        LoginRequest(email=bad, password="x")


def test_T_COMP_9_newline_cr_and_tab_are_allowed() -> None:
    assert DeclineRequest(note="a\r\n\tb").note == "a\r\n\tb"

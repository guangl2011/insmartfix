"""Engine options that depend on how the database is reached (M6-T9 staging)."""

from typing import Any

import pytest

from app.db import session


@pytest.mark.parametrize(
    ("url", "prepares"),
    [
        ("postgresql+psycopg://u:p@db.example:5432/postgres", True),
        ("postgresql+psycopg://u:p@db.example/postgres", True),
        ("postgresql+psycopg://u:p@pooler.example:6543/postgres?sslmode=require", False),
    ],
)
def test_transaction_pooler_disables_prepared_statements(
    monkeypatch: pytest.MonkeyPatch, url: str, prepares: bool
) -> None:
    seen: dict[str, Any] = {}

    def fake_create_engine(_url: str, **kwargs: Any) -> object:
        seen.update(kwargs)
        return object()

    monkeypatch.setattr(session, "create_engine", fake_create_engine)
    session.get_engine.__wrapped__(url)

    args = seen["connect_args"]
    assert args["connect_timeout"] == 3
    assert ("prepare_threshold" not in args) is prepares
    if not prepares:
        assert args["prepare_threshold"] is None

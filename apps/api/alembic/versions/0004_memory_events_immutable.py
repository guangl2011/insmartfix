"""Make `memory_events` immutable for every role, in the database (D10 H-5; M2-T3 security review).

Revision ID: 0004_memory_events_immutable
Revises: 0003_decision_packets
Create Date: 2026-12-10

0001 made the table append-only through grants only, so the schema owner (and any role granted
more later) could still rewrite history. These triggers bind every role, including the owner, in
the same style as `trg_workorders_failure_code_set_once`.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0004_memory_events_immutable"
down_revision: str | None = "0003_decision_packets"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute(
        """
        CREATE FUNCTION memory_events_immutable() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION 'memory_events is append-only (% rejected)', TG_OP
                USING ERRCODE = 'insufficient_privilege';
        END
        $$;
        REVOKE ALL ON FUNCTION memory_events_immutable() FROM PUBLIC;
        CREATE TRIGGER trg_memory_events_no_update_delete
            BEFORE UPDATE OR DELETE ON memory_events
            FOR EACH ROW EXECUTE FUNCTION memory_events_immutable();
        CREATE TRIGGER trg_memory_events_no_truncate
            BEFORE TRUNCATE ON memory_events
            FOR EACH STATEMENT EXECUTE FUNCTION memory_events_immutable();
        """
    )


def downgrade() -> None:
    op.execute(
        """
        DROP TRIGGER trg_memory_events_no_truncate ON memory_events;
        DROP TRIGGER trg_memory_events_no_update_delete ON memory_events;
        DROP FUNCTION memory_events_immutable();
        """
    )

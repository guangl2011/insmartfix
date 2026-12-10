"""Reuse the integration fixtures (migrated Postgres, runtime-role engine) for gate HTTP tests."""

from tests.integration.conftest import app_engine, migrated_db

__all__ = ["app_engine", "migrated_db"]

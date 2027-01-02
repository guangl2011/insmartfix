-- InsmartFix staging inside a Supabase project that also serves other products.
--
-- Everything InsmartFix owns lives in schema `insmartfix`. Two roles, as in app/db/roles.py:
--   insmartfix_owner  runs the migrations and owns the schema
--   insmartfix_app    what the API connects as; gets only the grants the migrations give it
-- Neither role is granted anything on `public` or any other schema. `search_path` is set on the
-- roles, so the app and the migrations need no schema names of their own, and it holds through
-- the connection pooler.
--
-- Contains no secrets: the roles cannot log in until `setup.py secrets` is applied. Idempotent.
-- Run as the project's `postgres` role.
BEGIN;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'insmartfix_owner') THEN
        CREATE ROLE insmartfix_owner NOLOGIN NOCREATEROLE NOCREATEDB CONNECTION LIMIT 5;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'insmartfix_app') THEN
        CREATE ROLE insmartfix_app NOLOGIN NOCREATEROLE NOCREATEDB CONNECTION LIMIT 20;
    END IF;
END
$$;

-- Needed to create a schema on the owner's behalf; INHERIT FALSE keeps it from leaking privileges.
GRANT insmartfix_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE;

CREATE SCHEMA IF NOT EXISTS insmartfix AUTHORIZATION insmartfix_owner;

SET LOCAL ROLE insmartfix_owner;
REVOKE ALL ON SCHEMA insmartfix FROM PUBLIC;
GRANT USAGE ON SCHEMA insmartfix TO insmartfix_app;
RESET ROLE;

ALTER ROLE insmartfix_owner SET search_path = insmartfix;
ALTER ROLE insmartfix_app SET search_path = insmartfix;
-- Defaults against a runaway staging query. The app could raise them, so they are not a security
-- boundary: only a separate project fully protects the other products' share of the server.
ALTER ROLE insmartfix_app SET statement_timeout = '30s';
ALTER ROLE insmartfix_app SET idle_in_transaction_session_timeout = '30s';

-- Both roles inherit whatever PUBLIC holds. Refuse to finish if that lets them write elsewhere.
DO $$
DECLARE
    bad text;
BEGIN
    SELECT string_agg(format('%s on %s', r.rolname, n.nspname), ', ') INTO bad
    FROM pg_roles r, pg_namespace n
    WHERE r.rolname IN ('insmartfix_owner', 'insmartfix_app')
      AND n.nspname NOT LIKE 'pg\_%'
      AND has_schema_privilege(r.rolname, n.nspname, 'CREATE')
      AND NOT (r.rolname = 'insmartfix_owner' AND n.nspname = 'insmartfix');
    IF bad IS NOT NULL THEN
        RAISE EXCEPTION 'PUBLIC grants let InsmartFix roles create objects: %', bad;
    END IF;
END
$$;

COMMIT;

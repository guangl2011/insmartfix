#!/usr/bin/env python3
"""One-time and per-deploy steps for InsmartFix staging on Vercel + Supabase (M6-T9).

    setup.py secrets --project-ref REF --pooler-host HOST --origin https://...   generate secrets
    setup.py s3                       store the Supabase S3 key pair (hidden prompts)
    setup.py bypass                   store Vercel's automation bypass secret, for the smoke test
    setup.py push-env                 copy the runtime settings into the linked Vercel project
    setup.py migrate | seed           run the migrations / the test fixtures against staging
    setup.py smoke                    check the deployed app end to end

Secrets live only in `.env.staging.local` at the repo root (git-ignored, mode 0600) and in Vercel.
No command prints one. `secrets` prints SQL that holds SCRAM verifiers, not passwords: the
passwords are 256-bit random, so a verifier cannot be turned back into one.
Standard library only.
"""

from __future__ import annotations

import argparse
import base64
import getpass
import hashlib
import hmac
import http.client
import json
import os
import re
import secrets
import subprocess
import sys
from pathlib import Path
from typing import NoReturn
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[3]
ENV_FILE = ROOT / ".env.staging.local"
BUCKET = "insmartfix-staging"
# Refuse any server that asks for the password itself instead of a SCRAM proof.
TLS = "sslmode=require&require_auth=scram-sha-256"
# Pinned: this CLI is handed every runtime secret. Bump it on purpose, not by accident.
VERCEL = ["npx", "--yes", "vercel@69.10.0"]
SEED_EMAIL = "marco@test.insmart.ai"

# The API has no public route on Vercel (vercel.json), so only the web service can call it. We expect
# those calls to arrive from private or loopback addresses; README "After the first deploy" says how
# to check. If they do not, every login shares one rate-limit bucket: stricter, never spoofable
# (D10 M-7).
PRIVATE_NETWORKS = [
    "127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16",
    "169.254.0.0/16", "100.64.0.0/10", "::1/128", "fc00::/7", "fe80::/10",
]  # fmt: skip

# Copied to Vercel. The owner's database URL and the seed password never are.
RUNTIME_KEYS = [
    "ENV", "PORT", "DATA_SOURCE", "APP_ORIGIN", "TRUSTED_PROXY_HOPS", "TRUSTED_PROXIES",
    "DATABASE_URL", "JWT_SECRET", "S3_ENDPOINT_URL", "S3_REGION", "S3_BUCKET",
    "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY",
]  # fmt: skip


def die(message: str) -> NoReturn:
    raise SystemExit(f"error: {message}")


def scram_verifier(password: str, salt: bytes, iterations: int = 4096) -> str:
    """What Postgres stores for a SCRAM-SHA-256 password (RFC 5803)."""
    salted = hashlib.pbkdf2_hmac("sha256", password.encode("ascii"), salt, iterations)
    client_key = hmac.digest(salted, b"Client Key", "sha256")
    stored = base64.b64encode(hashlib.sha256(client_key).digest()).decode()
    server = base64.b64encode(hmac.digest(salted, b"Server Key", "sha256")).decode()
    return f"SCRAM-SHA-256${iterations}:{base64.b64encode(salt).decode()}${stored}:{server}"


def login_sql(role: str, password: str) -> str:
    return f"ALTER ROLE {role} LOGIN PASSWORD '{scram_verifier(password, secrets.token_bytes(16))}';"


def read_env() -> dict[str, str]:
    if not ENV_FILE.exists():
        die(f"{ENV_FILE.name} does not exist; run `setup.py secrets` first")
    lines = ENV_FILE.read_text().splitlines()
    return dict(line.split("=", 1) for line in lines if line and not line.startswith("#"))


def write_env(values: dict[str, str]) -> None:
    fd = os.open(ENV_FILE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write("# InsmartFix staging secrets. Never commit or share this file.\n")
        f.writelines(f"{k}={v}\n" for k, v in values.items())
    ENV_FILE.chmod(0o600)


def cmd_secrets(args: argparse.Namespace) -> None:
    if ENV_FILE.exists():
        die(f"{ENV_FILE.name} already exists; delete it only if you mean to rotate every secret")
    if not re.fullmatch(r"[a-z0-9]{20}", args.project_ref):
        die("--project-ref must be the 20-character Supabase project ref")
    if not re.fullmatch(r"[a-z0-9.-]+\.pooler\.supabase\.com", args.pooler_host):
        die("--pooler-host must be the *.pooler.supabase.com host from Supabase > Connect")
    if not re.fullmatch(r"https://[a-z0-9.-]+", args.origin):
        die("--origin must be an https origin with no path")
    region = re.fullmatch(r"aws-\d+-([a-z0-9-]+)\.pooler\.supabase\.com", args.pooler_host)
    if region is None:
        die("cannot read the region from --pooler-host")
    app_pw, owner_pw = secrets.token_hex(32), secrets.token_hex(32)

    def url(role: str, password: str, port: int) -> str:
        host = f"{args.pooler_host}:{port}"
        return f"postgresql://{role}.{args.project_ref}:{password}@{host}/postgres?{TLS}"

    write_env(
        {
            "ENV": "staging",
            "PORT": "8000",
            "DATA_SOURCE": "live",
            "APP_ORIGIN": args.origin,
            "TRUSTED_PROXY_HOPS": "1",
            "TRUSTED_PROXIES": json.dumps(PRIVATE_NETWORKS, separators=(",", ":")),
            "DATABASE_URL": url("insmartfix_app", app_pw, 6543),
            "MIGRATIONS_DATABASE_URL": url("insmartfix_owner", owner_pw, 5432),
            "JWT_SECRET": secrets.token_hex(32),
            "SEED_PASSWORD": secrets.token_urlsafe(18),
            "S3_ENDPOINT_URL": f"https://{args.project_ref}.storage.supabase.co/storage/v1/s3",
            "S3_REGION": region.group(1),
            "S3_BUCKET": BUCKET,
        }
    )
    print(f"wrote {ENV_FILE.name}", file=sys.stderr)
    print(login_sql("insmartfix_app", app_pw))
    print(login_sql("insmartfix_owner", owner_pw))


def store_hidden(fields: tuple[tuple[str, str], ...]) -> None:
    env = read_env()
    for key, label in fields:
        value = getpass.getpass(f"{label} (hidden): ").strip()
        if not re.fullmatch(r"[\x21-\x7e]{16,}", value):
            die(f"{label} looks wrong; nothing was saved")
        env[key] = value
    write_env(env)
    print("saved", file=sys.stderr)


def cmd_s3(_: argparse.Namespace) -> None:
    store_hidden((("S3_ACCESS_KEY_ID", "Access key ID"), ("S3_SECRET_ACCESS_KEY", "Secret")))


def cmd_bypass(_: argparse.Namespace) -> None:
    store_hidden((("VERCEL_AUTOMATION_BYPASS_SECRET", "Vercel bypass secret"),))


def cmd_push_env(_: argparse.Namespace) -> None:
    env = read_env()
    missing = [k for k in RUNTIME_KEYS if not env.get(k)]
    if missing:
        die("missing in the env file: " + ", ".join(missing))
    for key in RUNTIME_KEYS:
        # The value goes through stdin, so it is never in the process list.
        cmd = [*VERCEL, "env", "add", key, "production", "--force"]
        done = subprocess.run(  # noqa: S603
            [*cmd, "--sensitive"], input=env[key], text=True, cwd=ROOT, capture_output=True
        )
        if done.returncode != 0:
            die(f"vercel env add {key} failed: {done.stderr.replace(env[key], '***').strip()}")
        print(f"set {key}", file=sys.stderr)


def run_api(command: list[str]) -> None:
    env = {**os.environ, **read_env()}
    done = subprocess.run(["uv", "run", "--frozen", *command], cwd=ROOT / "apps/api", env=env)  # noqa: S603, S607
    raise SystemExit(done.returncode)


def cmd_smoke(_: argparse.Namespace) -> None:
    """Login and read the schedule through the web server: proves web, API and database."""
    env = read_env()
    origin = env["APP_ORIGIN"]
    host = urlsplit(origin).netloc
    # Vercel Authentication guards the site; its "Protection Bypass for Automation" secret lets
    # this script through. Optional, for a project without that protection.
    bypass = env.get("VERCEL_AUTOMATION_BYPASS_SECRET", "")

    def call(method: str, path: str, body: str | None = None, cookie: str = ""):  # noqa: ANN202
        conn = http.client.HTTPSConnection(host, timeout=60)
        headers = {"Origin": origin, "Accept": "application/json"}
        if bypass:
            headers["x-vercel-protection-bypass"] = bypass
        if body is not None:
            headers["Content-Type"] = "application/json"
        if cookie:
            headers["Cookie"] = cookie
        conn.request(method, path, body, headers)
        res = conn.getresponse()
        res.read()
        return res

    def check(label: str, ok: bool, detail: object) -> None:
        if not ok:
            die(f"smoke: {label} failed ({detail})")
        print(f"smoke: {label} ok")

    res = call("GET", "/api/healthz")
    check("web health", res.status == 200, res.status)
    res = call("GET", "/login")
    for name in ("strict-transport-security", "content-security-policy"):
        check(name, res.status == 200 and bool(res.getheader(name)), res.status)
    for path in ("/v1/readyz", "/openapi.json"):
        res = call("GET", path)
        # The web server owns every public path: unknown pages go to /login, unknown files are 404.
        check(f"API is not public at {path}", res.status in (307, 404), res.status)
    res = call("GET", "/api/v1/me")
    check("signed-out request is refused", res.status == 401, res.status)
    creds = {"email": SEED_EMAIL, "password": env["SEED_PASSWORD"]}
    res = call("POST", "/api/auth/login", json.dumps(creds))
    cookie = (res.getheader("set-cookie") or "").split(";")[0]
    check("seeded login", res.status == 200 and bool(cookie), res.status)
    for path in ("/api/v1/me", "/api/v1/me/schedule"):
        res = call("GET", path, cookie=cookie)
        check(path, res.status == 200, res.status)
    print("smoke: passed")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="command", required=True)
    p = sub.add_parser("secrets")
    p.add_argument("--project-ref", required=True)
    p.add_argument("--pooler-host", required=True)
    p.add_argument("--origin", required=True)
    p.set_defaults(run=cmd_secrets)
    for name, run in (
        ("s3", cmd_s3),
        ("bypass", cmd_bypass),
        ("push-env", cmd_push_env),
        ("migrate", lambda _: run_api(["alembic", "upgrade", "head"])),
        ("seed", lambda _: run_api(["python", "-m", "app.seed"])),
        ("smoke", cmd_smoke),
    ):
        sub.add_parser(name).set_defaults(run=run)
    args = parser.parse_args()
    args.run(args)


if __name__ == "__main__":
    main()

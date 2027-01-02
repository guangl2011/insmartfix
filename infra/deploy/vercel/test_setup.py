#!/usr/bin/env python3
"""Offline tests for the Vercel staging setup (M6-T9). Run: python3 -I infra/deploy/vercel/test_setup.py"""

import argparse
import contextlib
import importlib.util
import io
import json
import stat
import tempfile
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
spec = importlib.util.spec_from_file_location("vercel_setup", HERE / "setup.py")
setup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(setup)

ARGS = argparse.Namespace(
    project_ref="a" * 20,
    pooler_host="aws-0-us-west-2.pooler.supabase.com",
    origin="https://insmartfix-staging.vercel.app",
)


class ScramTest(unittest.TestCase):
    def test_rfc7677_vector(self):
        """RFC 7677 section 3: the server signature key for user/pencil gives the known signature."""
        import base64
        import hashlib
        import hmac

        salt = base64.b64decode("W22ZaJ0SNY7soEsUEjb6gQ==")
        verifier = setup.scram_verifier("pencil", salt)
        server_key = base64.b64decode(verifier.rsplit(":", 1)[1])
        auth_message = (
            "n=user,r=rOprNGfwEbeRWgbNEkqO,"
            "r=rOprNGfwEbeRWgbNEkqO%hvYDpWUa2RaTCAfuxFIlj)hNlF$k0,"
            "s=W22ZaJ0SNY7soEsUEjb6gQ==,i=4096,"
            "c=biws,r=rOprNGfwEbeRWgbNEkqO%hvYDpWUa2RaTCAfuxFIlj)hNlF$k0"
        )
        signature = hmac.digest(server_key, auth_message.encode(), hashlib.sha256)
        self.assertEqual(
            base64.b64encode(signature).decode(), "6rriTRBi23WpRR/wtup+mMhUZUn/dB5nLTJRsjl95G4="
        )


class SecretsTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        patcher = mock.patch.object(setup, "ENV_FILE", Path(tmp.name) / ".env.staging.local")
        patcher.start()
        self.addCleanup(patcher.stop)

    def generate(self):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            setup.cmd_secrets(ARGS)
        return out.getvalue() + err.getvalue(), setup.read_env()

    def test_no_secret_is_printed_and_the_file_is_private(self):
        printed, env = self.generate()
        app_pw = env["DATABASE_URL"].split(":")[2].split("@")[0]
        owner_pw = env["MIGRATIONS_DATABASE_URL"].split(":")[2].split("@")[0]
        for secret in (app_pw, owner_pw, env["JWT_SECRET"], env["SEED_PASSWORD"]):
            self.assertGreaterEqual(len(secret), 24)
            self.assertNotIn(secret, printed)
        self.assertEqual(stat.S_IMODE(setup.ENV_FILE.stat().st_mode), 0o600)
        self.assertEqual(printed.count("SCRAM-SHA-256$4096:"), 2)

    def test_roles_and_poolers(self):
        _, env = self.generate()
        self.assertIn("//insmartfix_app." + "a" * 20, env["DATABASE_URL"])
        self.assertIn(":6543/postgres?sslmode=require&require_auth=scram-sha-256", env["DATABASE_URL"])
        self.assertIn("//insmartfix_owner." + "a" * 20, env["MIGRATIONS_DATABASE_URL"])
        self.assertIn(":5432/postgres?sslmode=require&require_auth=scram-sha-256", env["MIGRATIONS_DATABASE_URL"])
        self.assertEqual(env["S3_REGION"], "us-west-2")

    def test_never_overwrites_existing_secrets(self):
        _, before = self.generate()
        with self.assertRaises(SystemExit):
            setup.cmd_secrets(ARGS)
        self.assertEqual(setup.read_env(), before)

    def test_push_sends_only_runtime_keys_and_hides_values(self):
        _, env = self.generate()
        setup.write_env({**env, "S3_ACCESS_KEY_ID": "k" * 20, "S3_SECRET_ACCESS_KEY": "s" * 40})
        ok = mock.Mock(returncode=0, stderr="")
        with mock.patch.object(setup.subprocess, "run", return_value=ok) as run:
            with contextlib.redirect_stderr(io.StringIO()):
                setup.cmd_push_env(None)
        sent = [c.args[0][len(setup.VERCEL) + 2] for c in run.call_args_list]
        self.assertEqual(sent, setup.RUNTIME_KEYS)
        for never in ("MIGRATIONS_DATABASE_URL", "SEED_PASSWORD"):
            self.assertNotIn(never, sent)
        for call in run.call_args_list:
            self.assertNotIn(call.kwargs["input"], [a for a in call.args[0] if a != "production"])


class ConfigTest(unittest.TestCase):
    def test_vercel_cli_is_pinned(self):
        self.assertRegex(setup.VERCEL[-1], r"^vercel@\d+\.\d+\.\d+$")
        self.assertNotIn("vercel@latest", (HERE / "README.md").read_text())

    config = json.loads((ROOT / "vercel.json").read_text())

    def test_api_is_private(self):
        """TRUSTED_PROXIES trusts private peers only because no public route reaches the API."""
        targets = {r["destination"]["service"] for r in self.config["rewrites"]}
        self.assertEqual(targets, {"web"})

    def test_pushes_do_not_deploy(self):
        self.assertIs(self.config["git"]["deploymentEnabled"], False)

    def test_api_uses_the_image_without_the_test_clock(self):
        self.assertEqual(self.config["services"]["api"]["entrypoint"], "Dockerfile")
        dockerfile = (ROOT / "apps/api/Dockerfile").read_text()
        self.assertIn("rm -rf ./app/testing", dockerfile.rsplit("\nFROM ", 1)[1])

    def test_env_files_are_never_uploaded(self):
        ignored = (ROOT / ".vercelignore").read_text().splitlines()
        self.assertIn(".env.*", ignored)

    def test_provisioning_never_touches_other_schemas(self):
        sql = "\n".join(
            line
            for line in (HERE / "provision.sql").read_text().splitlines()
            if not line.lstrip().startswith("--")
        )
        self.assertNotIn("SCHEMA public", sql)
        self.assertNotRegex(sql, r"(?i)\bpublic\.|\bdrop\b|password")


if __name__ == "__main__":
    unittest.main()

"""Self-test of the M6-T7 security check scripts (stdlib only, no network beyond loopback).

    python3 -I infra/security/test_checks.py   (from the repo root)
"""

import http.server
import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PII = ROOT / "infra/security/pii_scan.py"
ALERTS = ROOT / "infra/zap/check_alerts.py"
HEADERS = ROOT / "infra/security/check_headers.sh"

GOOD_CSP = (
    "default-src 'self'; script-src 'self' 'unsafe-inline'; object-src 'none'; "
    "base-uri 'self'; frame-ancestors 'none'"
)
GOOD = {
    "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
    "Content-Security-Policy": GOOD_CSP,
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
}


def run(*args: str, env: dict[str, str] | None = None) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        list(args), capture_output=True, text=True, env={**os.environ, **(env or {})}, check=False
    )


class PiiScan(unittest.TestCase):
    def scan(self, text: str, needles: str = "") -> subprocess.CompletedProcess[str]:
        with tempfile.NamedTemporaryFile("w", suffix=".log", delete=False) as f:
            f.write(text)
        try:
            return run(sys.executable, "-I", str(PII), f.name, env={"SCAN_NEEDLES": needles})
        finally:
            os.unlink(f.name)

    def test_clean_redacted_logs_pass(self) -> None:
        r = self.scan(
            '{"msg":"login failed for [EMAIL]","authorization":"[REDACTED]","password":"[REDACTED]"}\n'
            "INFO: 127.0.0.1 - POST /v1/auth/login 401\n"
        )
        self.assertEqual(r.returncode, 0, r.stdout)

    def test_findings_are_flagged_without_echoing_the_value(self) -> None:
        # Credential-shaped fixtures are assembled at runtime so secret scanners do not flag them.
        for bad in (
            "user marco@test.insmart.ai signed in",
            "Authorization: " + "Bear" + "er " + "abcdefghijklmnop" + "12345",
            "token " + "eyJ" + "hbGciOiJI." + "eyJ" + "zdWIiOiIx.c2ln",
            "pass" + 'word="' + "hunter2" + 'hunter2"',
            "refresh_" + "token=" + "abcdef" + "123456",
            "pass" + "word=" + "Nonesuch" + "99",
        ):
            r = self.scan(bad + "\n")
            self.assertEqual(r.returncode, 1, bad)
            for part in ("marco@", "abcdefghijklmnop", "eyJhbGci", "hunter2"):
                self.assertNotIn(part, r.stdout)

    def test_needles(self) -> None:
        r = self.scan("seeded value k6-local-password-123 appeared\n", "k6-local-password-123")
        self.assertEqual(r.returncode, 1)
        self.assertNotIn("k6-local-password-123", r.stdout)

    def test_missing_file_is_not_a_pass(self) -> None:
        self.assertEqual(run(sys.executable, "-I", str(PII), "/nonexistent.log").returncode, 2)


class ZapGate(unittest.TestCase):
    def report(self, *riskcodes: str) -> str:
        site = {"alerts": [{"name": f"a{c}", "riskcode": c, "instances": [{}]} for c in riskcodes]}
        f = tempfile.NamedTemporaryFile("w", suffix=".json", delete=False)
        json.dump({"site": [site]}, f)
        f.close()
        self.addCleanup(os.unlink, f.name)
        return f.name

    def test_medium_and_below_pass(self) -> None:
        r = run(sys.executable, "-I", str(ALERTS), self.report("2", "1", "0"))
        self.assertEqual(r.returncode, 0, r.stdout)

    def test_high_fails(self) -> None:
        r = run(sys.executable, "-I", str(ALERTS), self.report("3", "1"))
        self.assertEqual(r.returncode, 1)
        self.assertIn("HIGH a3", r.stdout)

    def test_no_alerts_passes_and_missing_report_does_not(self) -> None:
        self.assertEqual(run(sys.executable, "-I", str(ALERTS), self.report()).returncode, 0)
        empty = tempfile.NamedTemporaryFile("w", suffix=".json", delete=False)
        empty.write('{"site": []}')
        empty.close()
        self.addCleanup(os.unlink, empty.name)
        self.assertEqual(run(sys.executable, "-I", str(ALERTS), empty.name).returncode, 2)
        self.assertEqual(run(sys.executable, "-I", str(ALERTS), "/nonexistent.json").returncode, 2)


class Headers(unittest.TestCase):
    def serve(self, headers: dict[str, str]) -> str:
        class H(http.server.BaseHTTPRequestHandler):
            def do_GET(self) -> None:
                self.send_response(200)
                for k, v in headers.items():
                    self.send_header(k, v)
                self.end_headers()

            def log_message(self, *a: object) -> None:
                pass

        srv = http.server.HTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        self.addCleanup(srv.server_close)
        self.addCleanup(srv.shutdown)
        return f"http://127.0.0.1:{srv.server_port}"

    def test_the_web_header_set_passes_with_a_warning(self) -> None:
        r = run("bash", str(HEADERS), self.serve(GOOD))
        self.assertEqual(r.returncode, 0, r.stdout)
        self.assertIn("WARN", r.stdout)

    def test_strict_csp_fails_on_unsafe_inline(self) -> None:
        r = run("bash", str(HEADERS), self.serve(GOOD), env={"STRICT_CSP": "1"})
        self.assertEqual(r.returncode, 1)

    def test_each_missing_or_weak_header_fails(self) -> None:
        weak = {
            "no hsts": {k: v for k, v in GOOD.items() if k != "Strict-Transport-Security"},
            "short hsts": {**GOOD, "Strict-Transport-Security": "max-age=60; includeSubDomains"},
            "no csp": {k: v for k, v in GOOD.items() if k != "Content-Security-Policy"},
            "wildcard": {**GOOD, "Content-Security-Policy": GOOD_CSP + "; img-src *"},
            "host wildcard": {**GOOD, "Content-Security-Policy": GOOD_CSP + "; connect-src *.example.com"},
            "eval": {**GOOD, "Content-Security-Policy": GOOD_CSP.replace("'unsafe-inline'", "'unsafe-eval'")},
            "frame": {**GOOD, "Content-Security-Policy": GOOD_CSP.replace("frame-ancestors 'none'", "")},
            "nosniff": {k: v for k, v in GOOD.items() if k != "X-Content-Type-Options"},
            "powered-by": {**GOOD, "X-Powered-By": "Next.js"},
        }
        for name, headers in weak.items():
            with self.subTest(name):
                self.assertEqual(run("bash", str(HEADERS), self.serve(headers)).returncode, 1)


if __name__ == "__main__":
    unittest.main()

"""Scan log text for PII and secrets (NFR-6 "no PII in logs"; M6-T7).

    python3 infra/security/pii_scan.py app.log [more.log ...]
    SCAN_NEEDLES='secret1,someone@example.com' python3 infra/security/pii_scan.py app.log

Flags email addresses, JWTs, bearer tokens, `password`/`token`/`secret`/`api_key` style assignments
with a value that is not a redaction marker, and any literal in SCAN_NEEDLES (use it for the seed
password and the test accounts' emails). Findings print as file:line and the rule name only, never
the matching text. Exit 1 on any finding, 2 when a file is unreadable.
"""

import os
import re
import sys

REDACTION = r"((\[REDACTED\]|\[EMAIL\]|\*{3,}|null|None|<redacted>)(?=[\s\"',}]|$))"
RULES: list[tuple[str, re.Pattern[str]]] = [
    ("email address", re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}")),
    ("jwt", re.compile(r"eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*")),
    ("bearer token", re.compile(r"(?i)bearer\s+(?!\[REDACTED\])[A-Za-z0-9._~+/=-]{8,}")),
    (
        "credential assignment",
        re.compile(
            r"(?i)[\"']?(password|passwd|access_token|refresh_token|token|jwt_secret|secret|api[_-]?key)[\"']?\s*[:=]\s*"
            rf"[\"']?(?!{REDACTION})[^\s\"',}}]{{4,}}"
        ),
    ),
    ("session cookie", re.compile(r"(?i)(__Host-)?session=(?!\[REDACTED\])[A-Za-z0-9._~+/=-]{16,}")),
]


def scan(lines: list[str], needles: list[str]) -> list[tuple[int, str]]:
    found: list[tuple[int, str]] = []
    for number, line in enumerate(lines, 1):
        for name, pattern in RULES:
            if pattern.search(line):
                found.append((number, name))
        for needle in needles:
            if needle and needle in line:
                found.append((number, "known sensitive value"))
    return found


def main(argv: list[str]) -> int:
    if not argv:
        print("usage: pii_scan.py logfile [...]", file=sys.stderr)
        return 2
    needles = [n for n in os.environ.get("SCAN_NEEDLES", "").split(",") if n]
    total = 0
    for path in argv:
        try:
            with open(path, encoding="utf-8", errors="replace") as f:
                lines = f.read().splitlines()
        except OSError as exc:
            print(f"{path}: cannot read ({type(exc).__name__})", file=sys.stderr)
            return 2
        findings = scan(lines, needles)
        print(f"{path}: {len(lines)} line(s) scanned, {len(findings)} finding(s)")
        for number, name in findings[:50]:
            print(f"  {path}:{number} {name}")
        total += len(findings)
    return 1 if total else 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))

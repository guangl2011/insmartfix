"""Gate a ZAP JSON report on High-risk alerts (TEST_PLAN §8.4: 0 high; M6-T7).

    python3 infra/zap/check_alerts.py report_json.json [more.json ...]

Prints alert counts by risk and each High alert's name and instance count, never response bodies.
Exits 1 when any High (riskcode 3) alert is present, 2 when a report is missing or unreadable (an
absent report is not a pass).
"""

import json
import sys
from collections import Counter

RISK = {"3": "High", "2": "Medium", "1": "Low", "0": "Informational"}


def summarize(report: dict) -> tuple[Counter[str], list[tuple[str, int]]]:
    counts: Counter[str] = Counter()
    high: list[tuple[str, int]] = []
    for site in report.get("site", []):
        for alert in site.get("alerts", []):
            code = str(alert.get("riskcode", ""))
            counts[RISK.get(code, f"risk {code}")] += 1
            if code == "3":
                high.append((str(alert.get("name", "?")), len(alert.get("instances", []))))
    return counts, high


def main(argv: list[str]) -> int:
    if not argv:
        print("usage: check_alerts.py report.json [...]", file=sys.stderr)
        return 2
    total_high = 0
    for path in argv:
        try:
            with open(path, encoding="utf-8") as f:
                report = json.load(f)
        except (OSError, ValueError) as exc:
            print(f"{path}: cannot read ZAP report ({type(exc).__name__})", file=sys.stderr)
            return 2
        if not report.get("site"):
            print(f"{path}: report has no scanned site, nothing was scanned", file=sys.stderr)
            return 2
        counts, high = summarize(report)
        summary = ", ".join(f"{k} {v}" for k, v in sorted(counts.items())) or "no alerts"
        print(f"{path}: {summary}")
        for name, instances in high:
            print(f"  HIGH {name} ({instances} instance(s))")
        total_high += len(high)
    print(f"ZAP high-risk alerts: {total_high}")
    return 1 if total_high else 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))

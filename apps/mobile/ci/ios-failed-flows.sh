#!/usr/bin/env bash
# Diagnostics only: re-runs each flow that failed in the junit report, printing Maestro's
# per-command statuses and the on-screen texts where it stops, so the log shows which step failed
# and what was on screen. It never changes the job result (the Maestro step already failed).
REPORT="${1:-maestro-ios.xml}"
[ -f "$REPORT" ] || { echo "no $REPORT"; exit 0; }
python3 - "$REPORT" <<'PY' > failed-flows.txt
import sys, xml.etree.ElementTree as ET
for tc in ET.parse(sys.argv[1]).getroot().iter("testcase"):
    if tc.find("failure") is not None or tc.find("error") is not None:
        print(tc.get("name") or tc.get("id"))
PY
while IFS= read -r NAME; do
  [ -n "$NAME" ] || continue
  FILE=$(grep -lE "^name: ${NAME}\$" apps/mobile/e2e/*.yaml | head -1)
  echo "::group::re-run: ${NAME} (${FILE:-flow file not found})"
  if [ -n "$FILE" ]; then
    maestro test "$FILE" 2>&1 | tail -40
    maestro hierarchy 2>&1 | grep -oE '"(accessibilityText|text|resource-id|label)" *: *"[^"]+"' | sort -u | head -80
  fi
  echo "::endgroup::"
done < failed-flows.txt
exit 0

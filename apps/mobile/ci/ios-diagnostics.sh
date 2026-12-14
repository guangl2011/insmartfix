#!/usr/bin/env bash
# Prints the app's signing entitlements (the keychain needs application-identifier on the
# simulator) and its own log, so a failed nightly can be diagnosed from the job log.
APP=apps/mobile/ios/build/Build/Products/Release-iphonesimulator/InsmartFix.app
echo "::group::entitlements"
codesign -d --entitlements :- "$APP" 2>&1 | head -40
echo "::endgroup::"
echo "::group::app log (last 30 min)"
xcrun simctl spawn booted log show --last 30m --style compact \
  --predicate 'process == "InsmartFix"' 2>&1 | grep -viE "CoreData|CFNetwork.*(trust|cache)" | tail -250
echo "::endgroup::"
exit 0

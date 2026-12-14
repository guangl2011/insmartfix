#!/usr/bin/env bash
# Runs the Maestro suite on the booted emulator, then prints what the app itself logged so a
# failed nightly can be diagnosed from the job log (artifacts are not always retrievable).
set -u
maestro test apps/mobile/e2e --format junit --output maestro-android.xml
code=$?
if [ "$code" -ne 0 ]; then
  echo "::group::logcat crash buffer"
  adb logcat -d -b crash -v time | tail -80
  echo "::endgroup::"
  echo "::group::logcat app (ReactNativeJS, AndroidRuntime, ActivityManager)"
  adb logcat -d -v time ReactNativeJS:V ReactNative:W AndroidRuntime:E ActivityManager:W '*:S' | tail -200
  echo "::endgroup::"
fi
exit "$code"

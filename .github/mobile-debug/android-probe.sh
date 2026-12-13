#!/usr/bin/env bash
# TEMPORARY diagnostics (removed before merge): launch the release APK and dump what the device says.
set -x
adb install -r apps/mobile/android/app/build/outputs/apk/release/app-release.apk
adb logcat -c
adb shell am start -W -n ai.insmart.fix/.MainActivity
sleep 30
echo "=== pid"; adb shell pidof ai.insmart.fix || echo "NO PROCESS"
echo "=== logcat (app, RN, crashes)"
adb logcat -d -v time | grep -E "ReactNativeJS|AndroidRuntime|FATAL|ai\.insmart\.fix|ReactHost|Hermes|libc  |DEBUG|ActivityManager.*insmart" | tail -250
echo "=== ui hierarchy"
adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; adb shell cat /sdcard/ui.xml | head -c 4000
adb exec-out screencap -p > probe-android.png
echo "=== maestro launch flow"
maestro test apps/mobile/e2e/launch.yaml --debug-output maestro-debug --flatten-debug-output || true
adb logcat -d -v time | grep -E "ReactNativeJS|AndroidRuntime|FATAL" | tail -100

#!/usr/bin/env bash
# TEMPORARY diagnostics (removed before merge).
set -x
adb shell settings put global hide_error_dialogs 1
adb install -r apps/mobile/android/app/build/outputs/apk/release/app-release.apk
adb logcat -c
adb shell am start -W -n ai.insmart.fix/.MainActivity
sleep 25
echo "=== focus"; adb shell dumpsys window | grep -E "mCurrentFocus|mFocusedApp" | head
echo "=== pid"; adb shell pidof ai.insmart.fix || echo "NO PROCESS"
echo "=== ui texts"
adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1
adb shell cat /sdcard/ui.xml | grep -o 'package="[^"]*"\|text="[^"]\+"\|resource-id="[^"]\+"\|content-desc="[^"]\+"' | sort | uniq -c | head -60
echo "=== logcat JS/ANR"
adb logcat -d -v time | grep -E "ReactNativeJS|AndroidRuntime|FATAL|ANR in|not responding" | tail -60
echo "=== maestro launch flow"
maestro test apps/mobile/e2e/launch.yaml --debug-output maestro-debug --flatten-debug-output || true
adb shell uiautomator dump /sdcard/ui2.xml >/dev/null 2>&1
adb shell cat /sdcard/ui2.xml | grep -o 'package="[^"]*"\|text="[^"]\+"\|resource-id="[^"]\+"' | sort | uniq -c | head -40
adb logcat -d -v time | grep -E "ReactNativeJS|AndroidRuntime|FATAL|ANR in" | tail -60

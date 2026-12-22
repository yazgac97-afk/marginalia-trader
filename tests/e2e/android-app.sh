#!/usr/bin/env bash
# Installs the test APK on the emulator and starts it: does it run, does it stay alive, what does it look like.
set -x
mkdir -p app-screens
APK=$(ls Marginalia-Trader-*-TEST.apk | head -1)
adb install -r "$APK" || exit 1
PKG=$(adb shell pm list packages | tr -d '\r' | sed 's/package://' | grep -i trader | head -1)
echo "package: $PKG"
adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1
sleep 25
adb exec-out screencap -p > "app-screens/android 1 start.png"
adb shell pidof "$PKG" || { echo "NOT RUNNING"; adb logcat -d | grep -iE "AndroidRuntime|FATAL" | tail -20; exit 1; }
adb shell dumpsys package "$PKG" | grep -E "versionName|versionCode" | head -2
adb shell input keyevent KEYCODE_BACK; sleep 3
adb exec-out screencap -p > "app-screens/android 2 after back.png"
echo "android start: ok"

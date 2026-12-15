#!/usr/bin/env bash
# Run only against the isolated SDK/AVD prepared in mobile-smoke.yml.
set -euo pipefail
mode="${1:-}"
case "$mode" in
  preflight) details=emulator-preflight-diagnostics.txt;;
  exercise) details=emulator-diagnostics.txt;;
  *) echo 'Expected preflight or exercise.' >&2; exit 2;;
esac
[[ "${GITHUB_ACTIONS:-}" == true && "${ANDROID_SERIAL:-}" == emulator-5554 ]] \
  || { echo 'Use only the isolated GitHub Actions AVD.' >&2; exit 2; }
emulator_bin="${ANDROID_HOME:?}/emulator/emulator"
mkdir -p dist/android-smoke
avd_log="${RUNNER_TEMP:?}/avd-$mode.log"
diagnostics="dist/android-smoke/$details"
"$emulator_bin" -list-avds | grep -Fx wmind \
  || { echo '::error::AVD registration missing.'; exit 1; }

# Read the package metadata, not emulator -version, which can invoke a
# GUI-linked loader and demand libpulse on otherwise headless CI runners.
sdk_info="$(grep -E '^Pkg.Revision[[:space:]]*=' "$ANDROID_HOME/emulator/source.properties" 2>/dev/null || true)"
gpu_help="$(timeout 12 "$emulator_bin" -no-window -help-gpu 2>&1 || true)"
if ! grep -Eq '(^|[^[:alnum:]_])lavapipe([^[:alnum:]_]|$)' <<< "$gpu_help"; then
  printf '::error::The headless emulator does not advertise the required Lavapipe GPU mode.\n%s\n' "$gpu_help" >&2
  exit 1
fi
printf '%s\n' "${sdk_info:-No SDK revision metadata}"
adb start-server
# Never replace the real shader path with an application fallback in this test.
"$emulator_bin" -avd wmind -port 5554 -accel on \
  -gpu lavapipe -no-snapshot -no-window -no-audio -no-boot-anim \
  -cores 2 -memory 3072 -camera-back none -camera-front none \
  > "$avd_log" 2>&1 &
emulator=$!
gles=''
finish_avd() {
  status=$?
  trap - EXIT
  {
    printf 'Requested GPU: lavapipe; %s exit: %s\n%s\n%s\n' "$mode" "$status" "$sdk_info" "$gles"
    # Only selected lines from the disposable emulator, no environment or crash core.
    grep -Ei 'lavapipe|swiftshader|gles|graphics backend|vulkan|renderer|segfault|SIGSEGV|fatal|error' "$avd_log" \
      | tail -45 | sed -E 's@https?://[^ ]+@[url]@g' || true
    if ! kill -0 "$emulator" 2>/dev/null; then
      wait "$emulator" || printf 'Emulator host exit: %s\n' "$?"
    fi
  } > "$diagnostics"
  if kill -0 "$emulator" 2>/dev/null; then
    timeout 8 adb emu kill >/dev/null 2>&1 || kill "$emulator" 2>/dev/null || true
    # Release the guest port before the next phase, but never wait indefinitely.
    for _ in {1..12}; do
      if ! kill -0 "$emulator" 2>/dev/null; then break; fi
      sleep 1
    done
    kill "$emulator" 2>/dev/null || true
  fi
  exit "$status"
}
trap finish_avd EXIT
for _ in {1..65}; do
  if ! kill -0 "$emulator" 2>/dev/null; then break; fi
  if [[ "$(timeout 3 adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" == 1 ]]; then
    booted=yes
    break
  fi
  sleep 2
done
if [[ "${booted:-}" != yes ]]; then
  echo '::error::Android emulator did not finish booting.'
  grep -Ei 'error|failed|fatal|kvm' "$avd_log" | tail -20 || true
  exit 1
fi
# Confirm a real guest reported a renderer, not just that -help named one.
if ! gles="$(timeout 15 adb shell "dumpsys SurfaceFlinger | grep -m1 -E '^[[:space:]]*GLES:'")" || [[ -z "$gles" ]]; then
  echo '::error::Booted guest did not report a GLES renderer.'
  exit 1
fi
printf '%s\n' "$gles"
if [[ "$mode" == preflight ]]; then exit 0; fi
adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard
adb shell settings put system screen_off_timeout 900000
for scale in window_animation_scale transition_animation_scale animator_duration_scale; do
  adb shell settings put global "$scale" 0
done
adb shell cmd connectivity airplane-mode enable
adb shell svc wifi disable
adb install --no-streaming mobile/android/app/build/outputs/apk/release/app-release.apk
smoke_status=0
python3 -B scripts/mobile/android_smoke.py || smoke_status=$?
if (( smoke_status != 0 )); then
  # Independently gather the editor AI diagnostic if the earlier reopen
  # checkpoint proved a synthetic map exists. Never clear or reseed its data
  # and never convert the original failed main smoke into success.
  if [[ -s dist/android-smoke/reopen-editor.png ]] &&
     [[ "$(timeout 8 adb shell getprop ro.kernel.qemu | tr -d '\r')" == 1 ]] &&
     [[ "$(timeout 8 adb shell settings get global airplane_mode_on | tr -d '\r')" == 1 ]] &&
     [[ "$(timeout 8 adb shell settings get global wifi_on | tr -d '\r')" == 0 ]] &&
     timeout 8 adb shell am force-stop app.wmind.mobile &&
     timeout 20 adb shell am start -W -n app.wmind.mobile/.MainActivity; then
    echo 'Independent offline AI diagnostic; main Android smoke remains failed.'
    echo 'Independent offline AI diagnostic after the main Android smoke failed.' >> dist/android-smoke/diagnostics.txt
    if python3 -B scripts/mobile/android_ai_smoke.py; then
      echo 'Independent offline AI diagnostic passed.' >> dist/android-smoke/diagnostics.txt
    else
      echo 'Independent offline AI diagnostic separately failed.' >> dist/android-smoke/diagnostics.txt
    fi
  fi
  exit "$smoke_status"
fi
python3 -B scripts/mobile/android_ai_smoke.py

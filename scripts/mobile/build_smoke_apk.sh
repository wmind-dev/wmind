#!/usr/bin/env bash
# For AVD and unsigned ARM compilation only. Never invoked by the credential/signing job.
set -euo pipefail
log="${RUNNER_TEMP:?Run from an isolated Android build job}/wmind-gradle-smoke.log"
plugin=org.gradle.toolchains.foojay-resolver-convention
marker="$plugin:$plugin.gradle.plugin:1.0.0"
portal="https://plugins.gradle.org/m2/org/gradle/toolchains/foojay-resolver-convention/$plugin.gradle.plugin/1.0.0/$plugin.gradle.plugin-1.0.0.pom"

for attempt in 1 2 3; do
  options=(--console=plain)
  if (( attempt > 1 )); then options+=(--refresh-dependencies); fi
  if ./gradlew "${options[@]}" "$@" 2>&1 | tee "$log"; then
    exit 0
  else
    result=$?
  fi
  if ! grep -Fq "Plugin [id: '$plugin', version: '1.0.0'] was not found" "$log" ||
     ! grep -Fq "could not resolve plugin artifact '$marker'" "$log"; then
    exit "$result"
  fi
  # Read-only, canonical HTTPS marker probe. Never download/execute a substitute,
  # change repository order or retry an explicit authorization/rate-limit error.
  code="$(curl --head --location --silent --show-error --proto '=https' --proto-redir '=https' \
    --connect-timeout 4 --max-time 8 --output /dev/null --write-out '%{http_code}' "$portal" || true)"
  printf 'Official Foojay marker on attempt %s/3: HTTP %s\n' "$attempt" "${code:-000}"
  case "$code" in 401|403|407|429) exit "$result";; esac
  if (( attempt == 3 )); then exit "$result"; fi
  sleep "$(( attempt * 10 ))"
done

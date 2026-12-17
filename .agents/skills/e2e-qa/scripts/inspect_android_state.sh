#!/usr/bin/env bash
set -euo pipefail

SERIAL="${1:-}"
PACKAGE_NAME="${2:-com.hotupdaterexample}"

ADB_ARGS=()
if [[ -n "${SERIAL}" ]]; then
  ADB_ARGS+=(-s "${SERIAL}")
fi

STORE_REL="files/bundle-store"

echo "serial=${SERIAL:-default}"
echo "package_name=${PACKAGE_NAME}"
echo "store_dir=/data/data/${PACKAGE_NAME}/${STORE_REL}"
echo

read_file() {
  local rel="$1"
  echo "== ${rel} =="
  if adb "${ADB_ARGS[@]}" shell "run-as '${PACKAGE_NAME}' test -f '${rel}'" >/dev/null 2>&1; then
    adb "${ADB_ARGS[@]}" shell "run-as '${PACKAGE_NAME}' cat '${rel}'"
  else
    echo "MISSING"
  fi
  echo
}

read_file "${STORE_REL}/metadata.json"
read_file "${STORE_REL}/launch-report.json"
read_file "${STORE_REL}/crashed-history.json"

echo "== bundle-store files =="
if adb "${ADB_ARGS[@]}" shell "run-as '${PACKAGE_NAME}' test -d '${STORE_REL}'" >/dev/null 2>&1; then
  adb "${ADB_ARGS[@]}" shell "run-as '${PACKAGE_NAME}' find '${STORE_REL}' -maxdepth 2 -type f" | sort
else
  echo "MISSING"
fi

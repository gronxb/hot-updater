#!/bin/zsh
# Writes this build's MIN_BUNDLE_ID before every build of HotUpdater:
# - CocoaPods: HotUpdater.podspec runs it as a script phase, which writes
#   $(DERIVED_FILE_DIR)/HotUpdaterBuildMinBundleId.h for
#   HotUpdaterMinBundleId.m.
# - Swift Package Manager: Package.swift's build tool plugin runs it with
#   `--swift <dir>`, which writes <dir>/HotUpdaterBuildMinBundleId.swift.
# Both define HotUpdaterBuildMinBundleId(), which HotUpdater.mm returns in
# Release.
#
# MIN_BUNDLE_ID is a UUIDv7 with zeroed random bits on the same epoch
# millisecond clock as the bundle IDs `hot-updater deploy` issues, so a bundle
# built after this native build sorts after it. The hot-updater CLI passes its
# own value as HOT_UPDATER_MIN_BUNDLE_ID, which wins.
set -eu
zmodload zsh/datetime

min_bundle_id="${HOT_UPDATER_MIN_BUNDLE_ID:-}"

if [[ -n "$min_bundle_id" ]]; then
  min_bundle_id="${min_bundle_id:l}"
  if [[ ! "$min_bundle_id" =~ '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' ]]; then
    echo "error: HOT_UPDATER_MIN_BUNDLE_ID must be a UUIDv7, got: ${HOT_UPDATER_MIN_BUNDLE_ID}"
    exit 1
  fi
else
  # Each read of $epochtime reads the clock again, so copy both elements at
  # once to keep the seconds and nanoseconds from the same instant.
  now=($epochtime)
  integer timestamp_ms=$(( now[1] * 1000 + now[2] / 1000000 ))
  min_bundle_id=$(printf '%08x-%04x-7000-8000-000000000000' \
    $(( timestamp_ms >> 16 )) $(( timestamp_ms & 0xffff )))
fi

if [[ "${1:-}" == "--swift" ]]; then
  # Marks MIN_BUNDLE_ID among the app's other UUIDv7 strings for
  # `native-build import`, as HotUpdaterMinBundleId.m does: one literal in the
  # binary, whose marker is dropped at runtime.
  marker="HOT_UPDATER_MIN_BUNDLE_ID:"
  output="${2:?usage: generate-min-bundle-id.zsh --swift <output dir>}/HotUpdaterBuildMinBundleId.swift"
  mkdir -p "${output:h}"
  printf '%s\n' \
    'import Foundation' \
    '' \
    '@_cdecl("HotUpdaterBuildMinBundleId")' \
    'public func hotUpdaterBuildMinBundleId() -> NSString {' \
    "    let embedded: NSString = \"$marker$min_bundle_id\"" \
    "    return embedded.substring(from: ${#marker}) as NSString" \
    '}' > "$output"
else
  output="${DERIVED_FILE_DIR}/HotUpdaterBuildMinBundleId.h"
  mkdir -p "${output:h}"
  printf '#define HOT_UPDATER_BUILD_MIN_BUNDLE_ID "%s"\n' "$min_bundle_id" > "$output"
fi

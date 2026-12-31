#!/bin/zsh
# Writes the fingerprint this build of the app embeds, before every build of
# HotUpdaterNitro:
# Swift Package Manager's HotUpdaterFingerprintPlugin runs it with
# `--swift <dir> <app root>`, which writes
# <dir>/HotUpdaterBuildFingerprintHash.swift.
#
# If HOT_UPDATER_FINGERPRINT_HASH is set in the environment, that value wins
# (an explicit empty value forces appVersion isolation). Otherwise, without a
# fingerprint.json in <app root>, the fingerprint is empty. A Debug build
# embeds the hash fingerprint.json holds; Release (and configuration-agnostic
# SwiftPM) builds run `hot-updater fingerprint hash -p ios`.
set -eu

output_dir="${2:?usage: generate-fingerprint-hash.zsh --swift <output dir> <app root>}"
app_root="${HOT_UPDATER_APP_ROOT:-${3:-}}"

if [[ -n "${TMPDIR:-}" ]]; then
  mkdir -p "$TMPDIR"
fi

fingerprint_hash=""
if [[ -n "${HOT_UPDATER_FINGERPRINT_HASH+x}" ]]; then
  fingerprint_hash="${HOT_UPDATER_FINGERPRINT_HASH}"
elif [[ -n "$app_root" && -f "$app_root/fingerprint.json" ]]; then
  app_root="${app_root:A}"
  [[ -f "$app_root/ios/.xcode.env" ]] && source "$app_root/ios/.xcode.env"
  [[ -f "$app_root/ios/.xcode.env.local" ]] && source "$app_root/ios/.xcode.env.local"

  # Pick up the Bun path Nitro UI recorded during `bun run nitro-ui prepare` so
  # Xcode GUI builds and non-default Bun installs (mise/asdf) find `bun`.
  nitro_bun=""
  if [[ -f "$app_root/.nitro/NitroUI.xcconfig" ]]; then
    nitro_bun=$(sed -nE 's/^NITRO_BUN_BINARY[[:space:]]*=[[:space:]]*(.*)$/\1/p' "$app_root/.nitro/NitroUI.xcconfig" | tail -n 1 | tr -d '"')
  fi
  export PATH="${nitro_bun:+${nitro_bun:h}:}${HOME:+$HOME/.bun/bin:}/opt/homebrew/bin:/usr/local/bin${PATH:+:$PATH}"

  runtime_binary="${NODE_BINARY:-$(command -v node || echo "${nitro_bun}" || true)}"
  if [[ -z "$runtime_binary" ]]; then
    runtime_binary="$(command -v bun || true)"
  fi
  if [[ -z "$runtime_binary" ]]; then
    echo "error: [HotUpdater] neither node nor bun was found. Set NODE_BINARY in ios/.xcode.env.local."
    exit 1
  fi
  export PATH="${runtime_binary:h}:$PATH"

  has_inputs=$("$runtime_binary" -e \
    'console.log(require(process.argv[1]).inputs ? "yes" : "")' \
    "$app_root/fingerprint.json")
  if [[ "${CONFIGURATION:-}" == "Debug" || -z "$has_inputs" ]]; then
    if [[ "${CONFIGURATION:-}" != "Debug" ]]; then
      echo "warning: [HotUpdater] fingerprint.json records no inputs, so the build embeds the hash it holds. Run \`bunx hot-updater fingerprint create\` with this version of hot-updater."
    fi
    fingerprint_hash=$("$runtime_binary" -e \
      'console.log(require(process.argv[1]).ios?.hash ?? "")' \
      "$app_root/fingerprint.json")
  else
    cli=$("$runtime_binary" -e '
      const path = require("node:path");
      const manifest = require.resolve("hot-updater/package.json", { paths: [process.argv[1]] });
      const { bin } = require(manifest);
      console.log(path.join(path.dirname(manifest), typeof bin === "string" ? bin : bin["hot-updater"]));
    ' "$app_root")
    fingerprint_hash=$(cd "$app_root" && "$runtime_binary" "$cli" fingerprint hash -p ios)
  fi
fi

# Marks the fingerprint among the app's other SHA-256 strings for
# `native-build import`: one literal in the binary whose marker is dropped at runtime.
marker="HOT_UPDATER_FINGERPRINT:"
output="$output_dir/HotUpdaterBuildFingerprintHash.swift"
mkdir -p "${output:h}"
printf '%s\n' \
  'public import Foundation' \
  '' \
  '@_cdecl("HotUpdaterBuildFingerprintHash")' \
  'public func hotUpdaterBuildFingerprintHash() -> NSString {' \
  "    let embedded: NSString = \"$marker$fingerprint_hash\"" \
  "    return embedded.substring(from: ${#marker}) as NSString" \
  '}' > "$output"

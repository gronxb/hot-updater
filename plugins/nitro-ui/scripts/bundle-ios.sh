#!/bin/sh
set -eu

# Nitro generates the C framework unit and asset catalog expected by its native project.
"$NITRO_BUN_BINARY" "$NITRO_CLI_PATH" bundle --root "$NITRO_PROJECT_ROOT" --xcode
if [ "$CONFIGURATION" != Debug ]; then
  # Hot Updater patches from the actual store entry. Compile that entry with
  # the same standalone module layout the adapter uses for every OTA release,
  # and put its images in assets/ beside it, where an OTA reuses them.
  resources="$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH"
  "$NITRO_BUN_BINARY" "$NITRO_CLI_PATH" bundle --root "$NITRO_PROJECT_ROOT" \
    --release --platform ios \
    --output "$resources/main.hbc" \
    --asset-catalog "$DERIVED_FILE_DIR/NitroUIImages.xcassets" \
    --bundle-assets-dir "$resources/assets"
fi

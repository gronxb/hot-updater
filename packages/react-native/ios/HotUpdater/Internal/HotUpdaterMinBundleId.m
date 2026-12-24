#import <Foundation/Foundation.h>

// Generated before every compile by ios/scripts/generate-min-bundle-id.zsh,
// so this file is the only one rebuilt when the value changes.
#import "HotUpdaterBuildMinBundleId.h"

// Marks MIN_BUNDLE_ID among the app's other UUIDv7 strings for
// `native-build import`: MIN_BUNDLE_ID_CODE_MARKER in @hot-updater/protocol.
#define HOT_UPDATER_MIN_BUNDLE_ID_CODE_MARKER "HOT_UPDATER_MIN_BUNDLE_ID:"

NSString *HotUpdaterBuildMinBundleId(void)
{
  // One literal in the binary, whose marker is dropped at runtime.
  NSString *embedded = @HOT_UPDATER_MIN_BUNDLE_ID_CODE_MARKER HOT_UPDATER_BUILD_MIN_BUNDLE_ID;
  return [embedded substringFromIndex:sizeof(HOT_UPDATER_MIN_BUNDLE_ID_CODE_MARKER) - 1];
}

#import <Foundation/Foundation.h>

// Generated before every compile by ios/scripts/generate-fingerprint-hash.zsh,
// so this file is the only one rebuilt when the value changes.
#import "HotUpdaterBuildFingerprintHash.h"

// Marks the fingerprint among the app's other SHA-256 strings for
// `native-build import`: FINGERPRINT_CODE_MARKER in @hot-updater/protocol.
#define HOT_UPDATER_FINGERPRINT_CODE_MARKER "HOT_UPDATER_FINGERPRINT:"

NSString *HotUpdaterBuildFingerprintHash(void)
{
  // One literal in the binary, whose marker is dropped at runtime.
  NSString *embedded = @HOT_UPDATER_FINGERPRINT_CODE_MARKER HOT_UPDATER_BUILD_FINGERPRINT_HASH;
  return [embedded substringFromIndex:sizeof(HOT_UPDATER_FINGERPRINT_CODE_MARKER) - 1];
}

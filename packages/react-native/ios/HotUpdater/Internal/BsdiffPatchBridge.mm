#import "BsdiffPatchBridge.h"
#include "Bsdiff/include/HotUpdaterPatch.h"

@implementation BsdiffPatchBridge
+ (BOOL)applyPatchAtPath:(NSString *)patchPath
             toBaseAtPath:(NSString *)basePath
             outputAtPath:(NSString *)outputPath
                    error:(NSError **)error {
  const char *message = nullptr;
  if (HotUpdaterApplyPatch(patchPath.fileSystemRepresentation, basePath.fileSystemRepresentation,
                           outputPath.fileSystemRepresentation, &message)) {
    return YES;
  }
  if (error) {
    *error = [NSError errorWithDomain:@"HotUpdater.Bsdiff" code:1
                             userInfo:@{NSLocalizedDescriptionKey: message ? @(message) : @"Patch failed"}];
  }
  return NO;
}
@end

extern "C" BOOL HotUpdaterApplyBsdiffPatch(NSString *patchPath, NSString *basePath, NSString *outputPath) {
  return [BsdiffPatchBridge applyPatchAtPath:patchPath toBaseAtPath:basePath outputAtPath:outputPath error:nil];
}

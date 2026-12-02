#import <React/RCTBridgeModule.h>
@import HotUpdaterE2EWake;
#import "HUE2EBackgroundWake.h"

BOOL HUE2EHandleBackgroundSession(NSString *identifier, void (^completion)(void), BOOL (^run)(void))
{
  return [[HUE2EBackgroundTransfer shared] handleSession:identifier completion:completion run:run];
}

/// Exposes `-KEY value` process arguments, as `simctl launch` passes them, as
/// the constant `value`.
@interface E2ELaunchArguments : NSObject <RCTBridgeModule>
@end

@implementation E2ELaunchArguments

RCT_EXPORT_MODULE()

RCT_EXPORT_METHOD(armBackgroundTransfer:(NSString *)value
                  resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)
{
  dispatch_async(dispatch_get_main_queue(), ^{
    NSURL *url = [NSURL URLWithString:value];
    NSError *error = nil;
    if (url && [[HUE2EBackgroundTransfer shared] armWithURL:url error:&error]) {
      resolve(@YES);
    } else {
      reject(@"E2E_BACKGROUND_TRANSFER", @"Unable to schedule the background download", error);
    }
  });
}

+ (BOOL)requiresMainQueueSetup
{
  return NO;
}

- (NSDictionary *)constantsToExport
{
  NSArray<NSString *> *arguments = [[NSProcessInfo processInfo] arguments];
  NSMutableDictionary<NSString *, NSString *> *values = [NSMutableDictionary dictionary];
  for (NSUInteger index = 1; index + 1 < arguments.count; index += 1) {
    NSString *key = arguments[index];
    NSString *value = arguments[index + 1];
    if ([key hasPrefix:@"-"] && ![key hasPrefix:@"--"] && ![value hasPrefix:@"-"]) {
      values[[key substringFromIndex:1]] = value;
      index += 1;
    }
  }
  return @{@"value": values};
}

@end

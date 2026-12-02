#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

/// Forward the system's background URLSession delegate callback from an Objective-C++ app delegate.
FOUNDATION_EXPORT BOOL HUE2EHandleBackgroundSession(NSString *identifier,
                                                  void (^completion)(void),
                                                  BOOL (^run)(void));

NS_ASSUME_NONNULL_END

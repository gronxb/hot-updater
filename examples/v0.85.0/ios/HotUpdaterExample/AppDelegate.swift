import UIKit
import React
import React_RCTAppDelegate
import ReactAppDependencyProvider
import HotUpdater
import HotUpdaterE2EWake


@main
class AppDelegate: UIResponder, UIApplicationDelegate {
  var window: UIWindow?

  var reactNativeDelegate: ReactNativeDelegate?
  var reactNativeFactory: RCTReactNativeFactory?

  func application(
    _ application: UIApplication,
    handleEventsForBackgroundURLSession identifier: String,
    completionHandler: @escaping () -> Void
  ) {
    // A background launch runs our headless React root. Its actual
    // bundle marker and the download delegate's nonce must agree in the test.
    if !E2EBackgroundTransfer.shared.handle(session: identifier, completion: completionHandler, run: {
      application.applicationState == .background
    }) {
      completionHandler()
    }
  }

  func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    let delegate = ReactNativeDelegate()
    let factory = RCTReactNativeFactory(delegate: delegate)
    delegate.dependencyProvider = RCTAppDependencyProvider()

    reactNativeDelegate = delegate
    reactNativeFactory = factory

    window = UIWindow(frame: UIScreen.main.bounds)

    // E2E: the system can launch the app in the background. Like React Native
    // Firebase, tell the root so it renders nothing for that launch.
    factory.startReactNative(
      withModuleName: "HotUpdaterExample",
      in: window,
      initialProperties: ["isHeadless": application.applicationState == .background],
      launchOptions: launchOptions
    )

    return true
  }

  func application(
    _ app: UIApplication,
    open url: URL,
    options: [UIApplication.OpenURLOptionsKey: Any] = [:]
  ) -> Bool {
    return RCTLinkingManager.application(app, open: url, options: options)
  }
}

class ReactNativeDelegate: RCTDefaultReactNativeFactoryDelegate {
//  var hotUpdater = HotUpdaterImpl(identifier: "main")
  
  override func sourceURL(for bridge: RCTBridge) -> URL? {
    self.bundleURL()
  }

  override func bundleURL() -> URL? {
#if DEBUG
    RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: "index")
#else
    HotUpdater.bundleURL()
#endif
  }
}

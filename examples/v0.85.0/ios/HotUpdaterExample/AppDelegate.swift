import HotUpdater
import HotUpdaterE2EWake
import React
import React_RCTAppDelegate
import ReactAppDependencyProvider
import UIKit

@main
class AppDelegate: UIResponder, UIApplicationDelegate {
  private let reactNativeDelegate = ReactNativeDelegate()
  lazy var reactNativeFactory: RCTReactNativeFactory = {
    reactNativeDelegate.dependencyProvider = RCTAppDependencyProvider()
    return RCTReactNativeFactory(delegate: reactNativeDelegate)
  }()
  private var headlessRoot: UIView?
  private(set) var launchOptions: [UIApplication.LaunchOptionsKey: Any]?

  func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    self.launchOptions = launchOptions
    return true
  }

  func application(
    _ application: UIApplication,
    handleEventsForBackgroundURLSession identifier: String,
    completionHandler: @escaping () -> Void
  ) {
    if !E2EBackgroundTransfer.shared.handle(session: identifier, completion: completionHandler, run: {
      self.startHeadlessIfNeeded(application)
    }) {
      completionHandler()
    }
  }

  func application(
    _ application: UIApplication,
    didReceiveRemoteNotification userInfo: [AnyHashable: Any],
    fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void
  ) {
    completionHandler(startHeadlessIfNeeded(application) ? .newData : .noData)
  }

  private func startHeadlessIfNeeded(_ application: UIApplication) -> Bool {
    guard application.applicationState == .background,
          !application.connectedScenes.contains(where: { ($0.delegate as? SceneDelegate)?.window != nil })
    else { return false }
    if headlessRoot == nil {
      headlessRoot = reactNativeFactory.rootViewFactory.view(
        withModuleName: "HotUpdaterExample",
        initialProperties: ["isHeadless": true],
        launchOptions: launchOptions
      )
    }
    return true
  }
}

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?
  private var initialURL: URL?

  func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    initialURL = connectionOptions.urlContexts.first?.url
    if scene.activationState == .foregroundActive || scene.activationState == .foregroundInactive {
      sceneWillEnterForeground(scene)
    }
  }

  func sceneWillEnterForeground(_ scene: UIScene) {
    guard window == nil, let windowScene = scene as? UIWindowScene,
          let app = UIApplication.shared.delegate as? AppDelegate else { return }
    let window = UIWindow(windowScene: windowScene)
    self.window = window
    var launchOptions = app.launchOptions ?? [:]
    if let initialURL {
      launchOptions[.url] = initialURL
      self.initialURL = nil
    }
    app.reactNativeFactory.startReactNative(
      withModuleName: "HotUpdaterExample",
      in: window,
      initialProperties: ["isHeadless": false],
      launchOptions: launchOptions
    )
  }

  func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
    guard let url = contexts.first?.url else { return }
    if window == nil {
      initialURL = url
    } else {
      RCTLinkingManager.application(UIApplication.shared, open: url, options: [:])
    }
  }
}

class ReactNativeDelegate: RCTDefaultReactNativeFactoryDelegate {
  override func sourceURL(for bridge: RCTBridge) -> URL? {
    bundleURL()
  }

  override func bundleURL() -> URL? {
    #if DEBUG
    RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: "index")
    #else
    HotUpdater.bundleURL()
    #endif
  }
}

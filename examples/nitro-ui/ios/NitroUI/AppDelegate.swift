import HotUpdaterCore
@_spi(Testing) import HotUpdaterNitro
import HotUpdaterOTA
import NitroUIApp
import NitroUIDev
import NitroUIRuntime
import QAHost
import UIKit

@main
final class AppDelegate: NitroUIAppDelegate {
  override var runtimeModules: [RuntimeModule] {
    return .app + .installed
  }

  private var hasForegroundRuntime = false
  /// True once the deferred runtime has run its JavaScript and mounted the connected scenes.
  private(set) var hasMountedRuntime = false

  // QA only: the controller picks each launch's channel and signing key. An app
  // leaves the client to HotUpdater.register(), which reads Info.plist.
  lazy var updater: HotUpdaterBridge.Client = {
    let arguments = UserDefaults.standard
    let suppliedChannel = arguments.string(forKey: "NITRO_QA_DEFAULT_CHANNEL")
    if !QALaunch.shared.isHeadless { arguments.set(suppliedChannel, forKey: "lastQAChannel") }
    guard let value = Bundle.main.object(forInfoDictionaryKey: "HOT_UPDATER_MIN_BUNDLE_ID") as? String,
          let floor = UUID(uuidString: value) else {
      preconditionFailure("Pass a fresh UUIDv7 as HOT_UPDATER_MIN_BUNDLE_ID when building the example.")
    }
    return try! HotUpdaterBridge.makeClient(
      // JavaScript passes the server to HotUpdater.init.
      builtInBundleId: floor,
      channel: suppliedChannel ?? arguments.string(forKey: "lastQAChannel"),
      publicKey: arguments.string(forKey: "NITRO_QA_PUBLIC_KEY")
    )
  }()

  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    registerDevLoader()
    // A Debug build runs the dev server's JavaScript at launch.
    guard Self.devLoader == nil else {
      hasForegroundRuntime = true
      hasMountedRuntime = true
      HotUpdaterBridge.configure(updater)
      HotUpdater.register()
      return super.application(application, didFinishLaunchingWithOptions: launchOptions)
    }
    // QA only: a background launch runs runHeadlessBundle()'s separate runtime,
    // so the UI runtime waits for startForegroundRuntime(). An app calls
    // HotUpdater.register() and super.application(...).
    return true
  }

  // A scene-based app can report .background in didFinishLaunching even when
  // the user is opening it. Only a foreground scene starts the visible runtime.
  func startForegroundRuntime() {
    guard !hasForegroundRuntime else { return }
    hasForegroundRuntime = true
    HotUpdaterBridge.configure(updater)
    HotUpdater.register()
    // Runs the JavaScript in a new runtime, then mounts every connected scene.
    // Both run in one main-queue block, which this one follows.
    reloadRuntime()
    DispatchQueue.main.async { self.hasMountedRuntime = true }
  }

  func application(
    _ application: UIApplication,
    didReceiveRemoteNotification userInfo: [AnyHashable: Any],
    fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void
  ) {
    completionHandler(runHeadlessBundle() ? .newData : .noData)
  }

  func application(
    _ application: UIApplication,
    handleEventsForBackgroundURLSession identifier: String,
    completionHandler: @escaping () -> Void
  ) {
    let handled = E2EBackgroundTransfer.shared.handle(session: identifier, completion: completionHandler) { [weak self] in
      self?.runHeadlessBundle() == true
    }
    if !handled { completionHandler() }
  }

  private func runHeadlessBundle() -> Bool {
    guard !hasForegroundRuntime, !UIApplication.shared.connectedScenes.contains(where: {
      ($0.delegate as? SceneDelegate)?.window != nil
    }) else { return false }
    QALaunch.shared.isHeadless = true
    defer { QALaunch.shared.isHeadless = false }
    HotUpdaterBridge.configure(updater)
    let embedded = Bundle.main.bundleURL.appendingPathComponent("main.hbc")
    let selected = updater.beginRuntime(embedded: embedded, verifiesContent: false)
    let sourceURL = URL(string: "app:///main.hbc") ?? selected
    do {
      let runtime = JSRuntime(modules: runtimeModules)
      _ = try runtime.runJavaScript(fromFileURL: selected, sourceURL: sourceURL)
      return true
    } catch {
      return false
    }
  }
}

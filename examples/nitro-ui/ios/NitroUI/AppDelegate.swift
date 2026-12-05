import HotUpdaterCore
@_spi(Testing) import HotUpdaterNitro
import NitroUIApp
import NitroUIDev
import NitroUIRuntime
import QAHost
import UIKit

@main
final class AppDelegate: NitroUIAppDelegate {
  private var hasForegroundRuntime = false
  /// True once the deferred runtime has run its JavaScript and mounted the connected scenes.
  private(set) var hasMountedRuntime = false

  // QA only: the controller picks each launch's channel and signing key. An app
  // leaves the client to HotUpdater.bundle(), which reads Info.plist.
  lazy var updater: HotUpdaterClient = {
    let arguments = UserDefaults.standard
    let suppliedChannel = arguments.string(forKey: "NITRO_QA_DEFAULT_CHANNEL")
    if !QALaunch.shared.isHeadless { arguments.set(suppliedChannel, forKey: "lastQAChannel") }
    guard let value = Bundle.main.object(forInfoDictionaryKey: "HOT_UPDATER_MIN_BUNDLE_ID") as? String,
          let floor = UUID(uuidString: value) else {
      preconditionFailure("Pass a fresh UUIDv7 as HOT_UPDATER_MIN_BUNDLE_ID when building the example.")
    }
    return try! HotUpdaterBridge.makeClient(
      // JavaScript passes the server to HotUpdater.init.
      options: HotUpdaterOptions(
        baseURL: "",
        channel: suppliedChannel ?? arguments.string(forKey: "lastQAChannel"),
        publicKey: arguments.string(forKey: "NITRO_QA_PUBLIC_KEY")
      ),
      builtInBundleId: floor
    )
  }()

  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    nitroUIRegisterAppModules()
    registerDevLoader()
    // A Debug build runs the dev server's JavaScript at launch.
    guard Self.devLoader == nil else {
      hasForegroundRuntime = true
      hasMountedRuntime = true
      HotUpdaterBridge.configure(updater)
      return super.application(application, didFinishLaunchingWithOptions: launchOptions)
    }
    // QA only: a background launch runs runHeadlessBundle()'s separate runtime,
    // so the UI runtime waits for startForegroundRuntime(). An app calls super;
    // HotUpdater.bundle() counts a background launch once the app comes to the foreground.
    return true
  }

  // A scene-based app can report .background in didFinishLaunching even when
  // the user is opening it. Only a foreground scene starts the visible runtime.
  func startForegroundRuntime() {
    guard !hasForegroundRuntime else { return }
    hasForegroundRuntime = true
    HotUpdaterBridge.configure(updater)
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
    let selected = updater.beginRuntime(embedded: super.releaseBundleURL(), verifiesContent: false)
    do {
      let runtime = JSRuntime()
      _ = try runtime.runJavaScript(fromFileURL: selected, sourceURL: selected)
      return true
    } catch {
      return false
    }
  }

  override func releaseBundleURL() -> URL { HotUpdater.bundle() }
}

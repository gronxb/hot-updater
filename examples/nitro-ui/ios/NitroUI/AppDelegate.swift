import HotUpdaterCore
import HotUpdaterNitro
import NitroUIApp
import NitroUIDev
import NitroUIRuntime
import QAHost
import UIKit

@main
final class AppDelegate: NitroUIAppDelegate {
  override var startsRuntimeAtLaunch: Bool { false }
  private var hasForegroundRuntime = false

  // QA only: the controller picks each launch's channel and signing key. An app
  // leaves the client to HotUpdater.bundleURL(replacing:), which reads Info.plist.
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
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  // A scene-based app can report .background in didFinishLaunching even when
  // the user is opening it. Only a foreground scene starts the visible runtime.
  func startForegroundRuntime() {
    guard !hasForegroundRuntime else { return }
    hasForegroundRuntime = true
    HotUpdaterBridge.configure(updater)
    startRuntime()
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
    let selected = updater.beginRuntime(embedded: super.releaseBundleURL(replacing: nil), verifiesContent: false)
    do {
      let runtime = JSRuntime()
      _ = try runtime.runJavaScript(fromFileURL: selected, sourceURL: selected)
      return true
    } catch {
      return false
    }
  }

  override func releaseBundleURL(replacing failed: URL?) -> URL { HotUpdater.bundleURL(replacing: failed) }
}

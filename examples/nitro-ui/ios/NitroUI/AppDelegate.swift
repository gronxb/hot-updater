import HotUpdaterCore
import HotUpdaterNitro
import NitroUIApp
import NitroUIDev
import QAHost
import NitroUIRuntime
import UIKit

@main
final class AppDelegate: NitroUIAppDelegate {
  lazy var updater: HotUpdaterClient = {
    let arguments = UserDefaults.standard
    let port = arguments.string(forKey: "NITRO_QA_PORT").flatMap(UInt16.init) ?? 49628
    let suppliedChannel = arguments.string(forKey: "NITRO_QA_DEFAULT_CHANNEL")
    if !QALaunch.shared.isHeadless { arguments.set(suppliedChannel, forKey: "lastQAChannel") }
    let clientKey = arguments.string(forKey: "NITRO_QA_CLIENT_KEY")
    guard let value = Bundle.main.object(forInfoDictionaryKey: "HOT_UPDATER_MIN_BUNDLE_ID") as? String,
          let floor = UUID(uuidString: value) else {
      preconditionFailure("Pass a fresh UUIDv7 as HOT_UPDATER_MIN_BUNDLE_ID when building the example.")
    }
    return try! HotUpdaterClient(
      options: HotUpdaterOptions(
        baseURL: arguments.string(forKey: "NITRO_QA_BASE_URL") ?? "http://127.0.0.1:\(port)",
        requestHeaders: clientKey.map { ["x-api-key": $0] } ?? [:],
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
    QALaunch.shared.isHeadless = application.applicationState == .background
    nitroUIRegisterAppModules()
    registerDevLoader()
    HotUpdaterBridge.configure(updater)
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  override func shouldRetryReleaseBundle(at url: URL, after error: Error) -> Bool {
    updater.rejectFailedLaunch(url)
  }

  override func releaseBundleURL() -> URL {
    updater.beginRuntime(embedded: super.releaseBundleURL(), verifiesContent: !QALaunch.shared.isHeadless)
  }
}

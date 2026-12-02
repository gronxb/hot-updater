import HotUpdaterCore
import HotUpdaterNitro
import NitroUIApp
import NitroUIDev
import NitroUIRuntime
import UIKit

@main
final class AppDelegate: NitroUIAppDelegate {
  let updater: HotUpdaterClient = {
    let arguments = UserDefaults.standard
    let port = arguments.string(forKey: "NITRO_QA_PORT").flatMap(UInt16.init) ?? 49628
    let clientKey = arguments.string(forKey: "NITRO_QA_CLIENT_KEY")
    guard let value = Bundle.main.object(forInfoDictionaryKey: "HOT_UPDATER_MIN_BUNDLE_ID") as? String,
          let floor = UUID(uuidString: value) else {
      preconditionFailure("Pass a fresh UUIDv7 as HOT_UPDATER_MIN_BUNDLE_ID when building the example.")
    }
    return try! HotUpdaterClient(
      options: HotUpdaterOptions(
        baseURL: "http://127.0.0.1:\(port)",
        requestHeaders: clientKey.map { ["x-api-key": $0] } ?? [:],
        channel: "nitro-qa"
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
    HotUpdaterBridge.configure(updater)
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  override func releaseBundleURL() -> URL {
    updater.launchURL(embedded: super.releaseBundleURL())
  }
}

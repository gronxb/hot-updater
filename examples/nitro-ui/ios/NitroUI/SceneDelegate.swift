import HotUpdaterCore
import NitroUIRuntime
import QAHost
import UIKit

final class SceneDelegate: NitroUISceneDelegate {
  private var awaitingForeground = false

  override func didMountRootWindow(_ window: UIWindow) {
    awaitingForeground = UIApplication.shared.applicationState == .background
    guard !awaitingForeground, !QALaunch.shared.isHeadless else { return }
    (UIApplication.shared.delegate as? AppDelegate)?.updater.markLaunchCompleted()
  }

  override func sceneDidBecomeActive(_ scene: UIScene) {
    super.sceneDidBecomeActive(scene)
    if QALaunch.shared.isHeadless {
      // A silent push evaluated JS without a visible app. Start the UI in a fresh runtime.
      QALaunch.shared.isHeadless = false
      (UIApplication.shared.delegate as? AppDelegate)?.reloadRuntime()
    } else if let window, awaitingForeground {
      didMountRootWindow(window)
    }
  }
}

import HotUpdaterCore
import NitroUIRuntime
import UIKit

final class SceneDelegate: NitroUISceneDelegate {
  override func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    super.scene(scene, willConnectTo: session, options: connectionOptions)
    if window != nil {
      (UIApplication.shared.delegate as? AppDelegate)?.updater.markLaunchCompleted()
    }
  }
}

import NitroUIRuntime
import UIKit

final class SceneDelegate: NitroUISceneDelegate {
  override func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    // Until the deferred runtime has started there is no root to mount;
    // starting it mounts every connected scene.
    guard (UIApplication.shared.delegate as? AppDelegate)?.hasMountedRuntime == true else {
      if scene.activationState == .foregroundActive || scene.activationState == .foregroundInactive {
        startForegroundRuntime()
      }
      return
    }
    super.scene(scene, willConnectTo: session, options: connectionOptions)
  }

  override func sceneWillEnterForeground(_ scene: UIScene) {
    startForegroundRuntime()
    super.sceneWillEnterForeground(scene)
  }

  override func sceneDidBecomeActive(_ scene: UIScene) {
    startForegroundRuntime()
    super.sceneDidBecomeActive(scene)
  }

  private func startForegroundRuntime() {
    (UIApplication.shared.delegate as? AppDelegate)?.startForegroundRuntime()
  }
}

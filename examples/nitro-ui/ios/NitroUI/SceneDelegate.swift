import NitroUIRenderer
import NitroUIRuntime
import UIKit

final class SceneDelegate: NitroUISceneDelegate {
  override func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    // Before the app delegate starts the deferred runtime there is no root to
    // mount; starting it mounts every connected scene.
    guard NitroUIAppDelegate.devLoader != nil || RegisterRootCallback.isRegistered else {
      if scene.activationState == .foregroundActive || scene.activationState == .foregroundInactive {
        startForegroundRuntime()
      }
      return
    }
    super.scene(scene, willConnectTo: session, options: connectionOptions)
  }

  func sceneWillEnterForeground(_ scene: UIScene) {
    startForegroundRuntime()
  }

  override func sceneDidBecomeActive(_ scene: UIScene) {
    startForegroundRuntime()
    super.sceneDidBecomeActive(scene)
  }

  private func startForegroundRuntime() {
    (UIApplication.shared.delegate as? AppDelegate)?.startForegroundRuntime()
  }
}

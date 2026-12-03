import NitroUIRuntime
import UIKit

// The app delegate defers its runtime; a scene that connects first mounts its root when it starts.
final class SceneDelegate: NitroUISceneDelegate {
  override func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    super.scene(scene, willConnectTo: session, options: connectionOptions)
    if scene.activationState == .foregroundActive || scene.activationState == .foregroundInactive {
      startForegroundRuntime()
    }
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

import HotUpdaterCore
import NitroUIRuntime
import UIKit

final class SceneDelegate: NitroUISceneDelegate {
  private var connection: (UISceneSession, UIScene.ConnectionOptions)?

  override func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    connection = (session, connectionOptions)
    if scene.activationState == .foregroundActive || scene.activationState == .foregroundInactive {
      connectForegroundScene(scene)
    }
  }

  func sceneWillEnterForeground(_ scene: UIScene) {
    connectForegroundScene(scene)
  }

  override func sceneDidBecomeActive(_ scene: UIScene) {
    connectForegroundScene(scene)
    super.sceneDidBecomeActive(scene)
  }

  private func connectForegroundScene(_ scene: UIScene) {
    guard let (session, options) = connection else { return }
    connection = nil
    (UIApplication.shared.delegate as? AppDelegate)?.startForegroundRuntime()
    super.scene(scene, willConnectTo: session, options: options)
  }

  override func didMountRootWindow(_ window: UIWindow) {
    (UIApplication.shared.delegate as? AppDelegate)?.updater.markLaunchCompleted()
  }
}

import UIKit

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    open(connectionOptions.urlContexts)
    if scene.activationState == .foregroundActive || scene.activationState == .foregroundInactive {
      sceneWillEnterForeground(scene)
    }
  }

  func sceneWillEnterForeground(_ scene: UIScene) {
    guard let windowScene = scene as? UIWindowScene,
          let host = UIApplication.shared.delegate as? AppDelegate else { return }
    window = host.show(in: windowScene)
  }

  func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
    open(contexts)
  }

  private func open(_ contexts: Set<UIOpenURLContext>) {
    guard let host = UIApplication.shared.delegate as? AppDelegate else { return }
    for context in contexts { host.open(context) }
  }
}

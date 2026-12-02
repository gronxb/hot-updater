import Foundation
internal import NitroModules
import UIKit
import os

public final class QALaunch: @unchecked Sendable {
  public static let shared = QALaunch()
  private let lock = NSLock()
  private var headless = false

  private init() {}

  public var isHeadless: Bool {
    get { lock.withLock { headless } }
    set { lock.withLock { headless = newValue } }
  }
}

final class HybridQAHost: HybridQAHostSpec {
  static func isHeadless() throws -> Bool { QALaunch.shared.isHeadless }

  static func postContentFatal(bundleId: String) throws {
    Logger(subsystem: "com.example.nitrohotupdateqa", category: "OTA")
      .info("HotUpdaterE2EPostContentCrash:\(bundleId, privacy: .public)")
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
      fatalError("Nitro UI E2E post-content crash")
    }
  }

  static func reportHeadlessTask(bundleId: String) throws {
    Logger(subsystem: "com.example.nitrohotupdateqa", category: "OTA")
      .info("HotUpdaterE2EHeadlessTask:\(bundleId, privacy: .public)")
  }

  static func armBackgroundTransfer(url: String) throws -> any Promise<Void> {
    .async {
      guard let target = URL(string: url) else { throw RuntimeError("Invalid background transfer URL") }
      try await E2EBackgroundTransfer.shared.arm(url: target)
    }
  }

  static func runtimeConfigURL() throws -> String? {
    UserDefaults.standard.string(forKey: "HOT_UPDATER_E2E_RUNTIME_CONFIG_URL")
  }

  static func waitForBackground() throws -> any Promise<Void> {
    .async {
      for await _ in NotificationCenter.default.notifications(named: UIApplication.willResignActiveNotification) {
        return
      }
    }
  }
}

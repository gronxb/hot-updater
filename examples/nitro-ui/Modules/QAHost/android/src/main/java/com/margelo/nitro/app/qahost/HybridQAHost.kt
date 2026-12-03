package com.margelo.nitro.app.qahost

import android.os.Handler
import android.os.Looper
import android.util.Log
import com.margelo.nitro.core.Promise

object QALaunch {
  var isHeadless = false
  var runtimeConfigURL: String? = null
  /** The launch's QA server, which JavaScript passes to HotUpdater.init. */
  var baseURL = "http://127.0.0.1:49628"
  var clientKey: String? = null
  private var background: Promise<Unit>? = null

  fun waitForBackground(): Promise<Unit> = background ?: Promise<Unit>().also { background = it }

  fun didBackground() {
    val pending = background
    background = null
    pending?.resolve(Unit)
  }
}

class HybridQAHost : HybridQAHostSpec() {
  companion object : HybridQAHostSpec.Companion {
    override fun isHeadless() = QALaunch.isHeadless

    override fun postContentFatal(bundleId: String) {
      Log.i("HotUpdaterE2E", "HotUpdaterE2EPostContentCrash:$bundleId")
      Handler(Looper.getMainLooper()).postDelayed({
        throw IllegalStateException("Nitro UI E2E post-content crash")
      }, 500)
    }

    override fun reportHeadlessTask(bundleId: String) {
      Log.i("HotUpdaterE2E", "HotUpdaterE2EHeadlessTask:$bundleId")
    }

    override fun armBackgroundTransfer(url: String): Promise<Unit> =
      Promise.rejected(UnsupportedOperationException("Android uses its background broadcast receiver."))

    override fun runtimeConfigURL() = QALaunch.runtimeConfigURL

    override fun updateServer(): String =
      org.json.JSONObject().put("baseURL", QALaunch.baseURL).put("clientKey", QALaunch.clientKey).toString()

    override fun waitForBackground() = QALaunch.waitForBackground()
  }
}

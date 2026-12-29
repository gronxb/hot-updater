@file:OptIn(HotUpdaterTestingApi::class)

package com.example.nitrohotupdateqa

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.margelo.nitro.app.qahost.QALaunch
import com.margelo.nitro.hotupdater.HotUpdaterBridge
import com.margelo.nitro.hotupdater.HotUpdaterTestingApi
import com.margelo.nitroui.runtime.JSRuntime

/** Evaluate the staged application bundle for a background broadcast without creating an Activity or window. */
class HeadlessTaskReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    // The headless entry point is for a process without an Activity-owned runtime.
    if (ExampleUpdater.hasUiClient) return
    val updater = ExampleUpdater.client(context, null)
    HotUpdaterBridge.configure(updater)
    QALaunch.isHeadless = true
    try {
      val file = updater.beginRuntime(verifiesContent = false)
      JSRuntime(context).use { runtime ->
        if (file != null) {
          runtime.evaluateFile(file.absolutePath, file.toURI().toString())
        } else {
          runtime.evaluateAsset(context.assets, "main.js", "app:///main.hbc")
        }
      }
    } finally {
      QALaunch.isHeadless = false
    }
  }
}

@file:OptIn(HotUpdaterTestingApi::class)

package com.example.nitrohotupdateqa

import android.content.BroadcastReceiver
import android.content.Context
import android.content.MutableContextWrapper
import android.content.Intent
import com.margelo.nitro.app.qahost.QALaunch
import com.margelo.nitro.hotupdater.HotUpdaterBridge
import com.margelo.nitro.hotupdater.HotUpdaterTestingApi
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitroui.runtime.JSRuntime
import com.margelo.nitroui.runtime.NitroRuntimeLibrary

/** Evaluate the staged application bundle for a background broadcast without creating an Activity or window. */
class HeadlessTaskReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    // The headless entry point is for a process without an Activity-owned runtime.
    if (ExampleUpdater.hasUiClient) return
    val updater = ExampleUpdater.client(context, null)
    HotUpdaterBridge.configure(updater)
    QALaunch.isHeadless = true
    NitroRuntimeLibrary.ensureLoaded()
    // Nitro UI 0.8's full-surface static framework eagerly instantiates HybridAppearance
    // during JSRuntime init, which reads AndroidHost.context before any Activity attaches.
    val viewContextField =
      AndroidHost::class.java.declaredFields
        .firstOrNull { it.type == MutableContextWrapper::class.java }
        ?.apply { isAccessible = true }
    val installedHeadlessContext =
      viewContextField != null && viewContextField.get(AndroidHost) == null
    if (installedHeadlessContext) {
      viewContextField.set(AndroidHost, MutableContextWrapper(context.applicationContext))
    }
    try {
      val file = updater.beginRuntime(verifiesContent = false)
      JSRuntime(context).use { runtime ->
        if (file != null) {
          runtime.evaluateFile(file.absolutePath, "app:///main.hbc")
        } else {
          runtime.evaluateAsset(context.assets, "main.js", "app:///main.hbc")
        }
      }
    } finally {
      if (installedHeadlessContext) {
        AndroidHost.clearSession()
        viewContextField?.set(AndroidHost, null)
      }
      QALaunch.isHeadless = false
    }
  }
}

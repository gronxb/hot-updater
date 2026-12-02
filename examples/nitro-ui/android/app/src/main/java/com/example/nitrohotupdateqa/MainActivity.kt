package com.example.nitrohotupdateqa

import android.os.Bundle
import com.margelo.nitro.hotupdater.HotUpdaterBridge
import com.margelo.nitro.app.qahost.QALaunch
import com.margelo.nitroui.runtime.NitroActivity
import java.io.File

class MainActivity : NitroActivity() {
  private val updater get() = ExampleUpdater.client(applicationContext, intent)

  override fun onCreate(savedInstanceState: Bundle?) {
    QALaunch.isHeadless = false
    QALaunch.runtimeConfigURL = intent.getStringExtra("HOT_UPDATER_E2E_RUNTIME_CONFIG_URL")
    HotUpdaterBridge.configure(updater)
    super.onCreate(savedInstanceState)
  }

  override fun shouldRetryReleaseBundle(source: File, error: Exception): Boolean =
    updater.rejectFailedLaunch(source)

  override fun releaseBundleFile(): File = updater.beginRuntime() ?: super.releaseBundleFile()

  override fun onPause() {
    super.onPause()
    QALaunch.didBackground()
  }

  override fun onReleaseWindowShown() = updater.markLaunchCompleted()
}

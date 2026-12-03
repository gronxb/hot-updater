package com.example.nitrohotupdateqa

import android.os.Bundle
import com.margelo.nitro.app.qahost.QALaunch
import com.margelo.nitro.hotupdater.HotUpdater
import com.margelo.nitro.hotupdater.HotUpdaterBridge
import com.margelo.nitroui.runtime.NitroActivity
import java.io.File

class MainActivity : NitroActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    QALaunch.isHeadless = false
    QALaunch.runtimeConfigURL = intent.getStringExtra("HOT_UPDATER_E2E_RUNTIME_CONFIG_URL")
    HotUpdaterBridge.configure(ExampleUpdater.client(applicationContext, intent))
    super.onCreate(savedInstanceState)
  }

  override fun releaseBundleFile(failed: File?) = HotUpdater.getJSBundleFile(this, failed) ?: super.releaseBundleFile(failed)

  override fun onPause() {
    super.onPause()
    QALaunch.didBackground()
  }
}

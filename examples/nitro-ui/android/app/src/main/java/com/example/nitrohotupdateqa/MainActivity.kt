@file:OptIn(HotUpdaterTestingApi::class)

package com.example.nitrohotupdateqa

import android.os.Bundle
import com.margelo.nitro.app.qahost.QALaunch
import com.margelo.nitro.hotupdater.HotUpdater
import com.margelo.nitro.hotupdater.HotUpdaterBridge
import com.margelo.nitro.hotupdater.HotUpdaterTestingApi
import com.margelo.nitroui.runtime.NitroActivity

class MainActivity : NitroActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    QALaunch.isHeadless = false
    QALaunch.runtimeConfigURL = intent.getStringExtra("HOT_UPDATER_E2E_RUNTIME_CONFIG_URL")
    HotUpdaterBridge.configure(ExampleUpdater.client(applicationContext, intent))
    super.onCreate(savedInstanceState)
  }

  override fun releaseBundleFile() = HotUpdater.bundle(this)

  override fun onPause() {
    super.onPause()
    QALaunch.didBackground()
  }
}

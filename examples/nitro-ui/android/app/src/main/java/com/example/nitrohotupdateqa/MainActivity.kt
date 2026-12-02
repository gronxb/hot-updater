package com.example.nitrohotupdateqa

import android.os.Bundle
import com.hotupdater.HotUpdaterClient
import com.hotupdater.HotUpdaterOptions
import com.margelo.nitro.hotupdater.HotUpdaterBridge
import com.margelo.nitroui.runtime.NitroActivity
import java.io.File

class MainActivity : NitroActivity() {
  companion object {
    private var client: HotUpdaterClient? = null
  }

  private val updater: HotUpdaterClient
    get() {
      client?.let { return it }
      val port = intent.getStringExtra("NITRO_QA_PORT")?.toUShortOrNull()?.toInt() ?: 49628
      val clientKey = intent.getStringExtra("NITRO_QA_CLIENT_KEY")
      return HotUpdaterClient(
        applicationContext,
        HotUpdaterOptions(
          baseURL = "http://127.0.0.1:$port",
          requestHeaders = clientKey?.let { mapOf("x-api-key" to it) } ?: emptyMap(),
          channel = "nitro-qa",
          bundleAssetName = "main.js",
        ),
      ).also { client = it }
    }

  override fun onCreate(savedInstanceState: Bundle?) {
    HotUpdaterBridge.configure(updater)
    super.onCreate(savedInstanceState)
  }

  override fun releaseBundleFile(): File = updater.launchFile() ?: super.releaseBundleFile()

  override fun onReleaseWindowShown() = updater.markLaunchCompleted()
}

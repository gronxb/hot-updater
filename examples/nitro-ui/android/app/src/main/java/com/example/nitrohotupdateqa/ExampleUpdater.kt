@file:OptIn(HotUpdaterTestingApi::class)

package com.example.nitrohotupdateqa

import android.content.Context
import android.content.Intent
import com.hotupdater.HotUpdaterClient
import com.margelo.nitro.hotupdater.HotUpdaterBridge
import com.margelo.nitro.hotupdater.HotUpdaterTestingApi
import com.hotupdater.HotUpdaterOptions
import com.margelo.nitro.app.qahost.QALaunch

/**
 * QA only: the controller picks each launch's channel and signing key. An app
 * leaves the client to HotUpdater.register(this), which reads the manifest.
 * The Activity and the background entry point use the same bundle store.
 */
object ExampleUpdater {
  private var current: HotUpdaterClient? = null
  val hasUiClient get() = current != null

  fun client(context: Context, launch: Intent?): HotUpdaterClient {
    current?.let { return it }
    val preferences = context.getSharedPreferences("nitro-qa", Context.MODE_PRIVATE)
    val channel = launch?.getStringExtra("NITRO_QA_DEFAULT_CHANNEL")
    if (launch != null) preferences.edit().putString("lastQAChannel", channel).apply()
    if (launch != null) {
      val port = launch.getStringExtra("NITRO_QA_PORT")?.toUShortOrNull()?.toInt() ?: 49628
      QALaunch.baseURL = launch.getStringExtra("NITRO_QA_BASE_URL") ?: "http://127.0.0.1:$port"
      QALaunch.clientKey = launch.getStringExtra("NITRO_QA_CLIENT_KEY")
    }
    val client = HotUpdaterBridge.makeClient(
      context.applicationContext,
      HotUpdaterOptions(
        // JavaScript passes the server to HotUpdater.init.
        baseURL = "",
        channel = channel ?: preferences.getString("lastQAChannel", null),
        publicKey = launch?.getStringExtra("NITRO_QA_PUBLIC_KEY"),
        bundleAssetName = "main.js",
      ),
    )
    // A background-only runtime must not supply network configuration to a later Activity.
    if (launch != null) current = client
    return client
  }
}

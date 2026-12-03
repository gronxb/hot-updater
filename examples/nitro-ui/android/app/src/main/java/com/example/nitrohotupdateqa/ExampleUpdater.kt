package com.example.nitrohotupdateqa

import android.content.Context
import android.content.Intent
import com.hotupdater.HotUpdaterClient
import com.margelo.nitro.hotupdater.HotUpdaterBridge
import com.hotupdater.HotUpdaterOptions

/** The Activity and the background entry point use the same bundle store. */
object ExampleUpdater {
  private var current: HotUpdaterClient? = null
  val hasUiClient get() = current != null

  fun client(context: Context, launch: Intent?): HotUpdaterClient {
    current?.let { return it }
    val preferences = context.getSharedPreferences("nitro-qa", Context.MODE_PRIVATE)
    val channel = launch?.getStringExtra("NITRO_QA_DEFAULT_CHANNEL")
    if (launch != null) preferences.edit().putString("lastQAChannel", channel).apply()
    val port = launch?.getStringExtra("NITRO_QA_PORT")?.toUShortOrNull()?.toInt() ?: 49628
    val clientKey = launch?.getStringExtra("NITRO_QA_CLIENT_KEY")
    val client = HotUpdaterBridge.makeClient(
      context.applicationContext,
      HotUpdaterOptions(
        baseURL = launch?.getStringExtra("NITRO_QA_BASE_URL") ?: "http://127.0.0.1:$port",
        requestHeaders = clientKey?.let { mapOf("x-api-key" to it) } ?: emptyMap(),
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

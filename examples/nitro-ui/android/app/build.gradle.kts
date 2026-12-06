plugins {
  id("com.android.application")
  id("org.jetbrains.kotlin.android")
  id("com.margelo.nitroui")
}

android {
  namespace = "com.example.nitrohotupdateqa"
  compileSdk = 36
  ndkVersion = "29.0.14206865"
  defaultConfig {
    applicationId = "com.example.nitrohotupdateqa"
    minSdk = 26
    targetSdk = 36
    versionCode = 1
    versionName = "1.0"
  }
  // The bot inspects the bundle store with run-as while exercising the optimized release.
  if (providers.gradleProperty("hotUpdaterE2eInspectable").orNull == "true") {
    sourceSets.named("release") { manifest.srcFile("src/inspectable/AndroidManifest.xml") }
  }
  buildTypes {
    getByName("release") {
      isMinifyEnabled = true
      proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
      signingConfig = signingConfigs.getByName("debug")
    }
  }
}

dependencies {
  implementation(project(":runtime"))
  // The QA harness imports native-core types directly. Regular apps don't.
  implementation(project(":hot-updater-core"))
}

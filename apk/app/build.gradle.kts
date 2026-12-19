import com.google.gms.googleservices.GoogleServicesPlugin.MissingGoogleServicesStrategy
import org.gradle.api.tasks.testing.logging.TestExceptionFormat
import org.gradle.api.tasks.testing.logging.TestLogEvent

plugins {
  alias(libs.plugins.android.application)
  alias(libs.plugins.kotlin.compose)
  alias(libs.plugins.google.devtools.ksp)
  alias(libs.plugins.secrets)
  alias(libs.plugins.google.services)
}

android {
  namespace = "com.example"
  compileSdk { version = release(36) { minorApiLevel = 1 } }

  fun envOrNull(vararg names: String): String? =
    names.firstNotNullOfOrNull { name ->
      providers.environmentVariable(name).orNull?.trim()?.takeIf { it.isNotEmpty() }
    }

  fun propOrEnv(propName: String, vararg envNames: String): String? =
    providers.gradleProperty(propName).orNull?.trim()?.takeIf { it.isNotEmpty() }
      ?: envOrNull(*envNames)

  val defaultVersionCode = 10100
  val defaultVersionName = "1.1"
  val resolvedVersionName = propOrEnv("appVersionName", "APP_VERSION_NAME") ?: defaultVersionName
  val resolvedVersionCode =
    propOrEnv("appVersionCode", "APP_VERSION_CODE")?.toIntOrNull()?.takeIf { it > 0 }
      ?: defaultVersionCode

  defaultConfig {
    applicationId = "com.chatocong"
    minSdk = 24
    targetSdk = 36
    versionCode = resolvedVersionCode
    versionName = resolvedVersionName

    testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    buildConfigField("String", "GOOGLE_CLIENT_ID", "\"490492976996-lfjolc5n6j0u1ftq18k28oefgondu8j7.apps.googleusercontent.com\"")
    buildConfigField("String", "GOOGLE_WEB_CLIENT_ID", "\"490492976996-lfjolc5n6j0u1ftq18k28oefgondu8j7.apps.googleusercontent.com\"")
    buildConfigField("String", "GOOGLE_ANDROID_CLIENT_ID", "\"490492976996-f9j2cdltlghl5bvrm582qb870c8tacm9.apps.googleusercontent.com\"")
  }

  val releaseKeystorePath = envOrNull("KEYSTORE_PATH", "ANDROID_KEYSTORE_PATH")
  val releaseStorePassword = envOrNull("STORE_PASSWORD", "ANDROID_KEYSTORE_PASSWORD")
  val releaseKeystoreFile = releaseKeystorePath?.let { file(it) }
  val isAiStudioManagedKeystore =
    releaseKeystoreFile?.name?.let { name ->
      name == "aistudio-upload-keystore.jks" ||
        (name.startsWith("keystore-") && name.endsWith(".jks"))
    } == true
  val releaseKeyAlias =
    envOrNull("KEY_ALIAS", "ANDROID_KEY_ALIAS")
      ?: if (isAiStudioManagedKeystore) "upload" else null
  val releaseKeyPassword = envOrNull("KEY_PASSWORD", "ANDROID_KEY_PASSWORD")
  val releaseSigningSha1 =
    envOrNull("RELEASE_SIGNING_SHA1", "EXPECTED_RELEASE_SHA1", "RELEASE_SHA1").orEmpty()

  // Do not remove or modify these signingConfigs. They are necessary for building, installing,
  // and updating Android apps in AI Studio.
  signingConfigs {
    create("release") {
      if (releaseKeystoreFile != null) {
        storeFile = releaseKeystoreFile
      }
      storePassword = releaseStorePassword
      keyAlias = releaseKeyAlias
      keyPassword = releaseKeyPassword
    }
  }

  buildTypes {
    release {
      isCrunchPngs = false
      isMinifyEnabled = false
      proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
      buildConfigField("String", "SIGNING_SHA1", "\"$releaseSigningSha1\"")
      // Do not remove or modify this signingConfig assignment. It is necessary for Android apps in
      // AI Studio.
      signingConfig = signingConfigs.getByName("release")
    }
    debug {
      buildConfigField("String", "SIGNING_SHA1", "\"\"")
      signingConfig = signingConfigs.getByName("debug")
    }
  }

  val missingReleaseSigningEnv = buildList {
    if (releaseKeystorePath == null) add("KEYSTORE_PATH / ANDROID_KEYSTORE_PATH")
    if (releaseStorePassword == null) add("STORE_PASSWORD / ANDROID_KEYSTORE_PASSWORD")
    if (releaseKeyAlias == null) add("KEY_ALIAS / ANDROID_KEY_ALIAS")
    if (releaseKeyPassword == null) add("KEY_PASSWORD / ANDROID_KEY_PASSWORD")
  }
  tasks.matching {
    it.name == "preReleaseBuild" ||
      it.name == "validateSigningRelease" ||
      it.name == "assembleRelease" ||
      it.name == "bundleRelease" ||
      it.name == "packageRelease"
  }.configureEach {
    doFirst {
      if (missingReleaseSigningEnv.isNotEmpty()) {
        throw GradleException(
          "Build Release dibatalkan: konfigurasi permanent signing key tidak tersedia (${missingReleaseSigningEnv.joinToString(", ")}). Tidak ada fallback keystore yang dibuat.",
        )
      }
      val ksFile = releaseKeystoreFile
      if (ksFile == null || !ksFile.isFile || ksFile.length() == 0L) {
        throw GradleException(
          "Build Release dibatalkan: file permanent keystore tidak ditemukan atau kosong di '${releaseKeystorePath.orEmpty()}'.",
        )
      }
      if (
        ksFile.name.equals("debug.keystore", ignoreCase = true) ||
          releaseKeyAlias.equals("androiddebugkey", ignoreCase = true)
      ) {
        throw GradleException(
          "Build Release dibatalkan: debug.keystore / alias androiddebugkey dilarang digunakan untuk build Release.",
        )
      }
    }
  }
  compileOptions {
    sourceCompatibility = JavaVersion.VERSION_11
    targetCompatibility = JavaVersion.VERSION_11
  }
  buildFeatures {
    compose = true
    buildConfig = true
  }
  testOptions {
    unitTests {
      isIncludeAndroidResources = true
      all { test ->
        test.systemProperty(
          "robolectric.dependency.repo.url",
          "https://maven-central.storage-download.googleapis.com/maven2",
        )
        test.maxHeapSize = "2g"
        test.forkEvery = 1L
        test.maxParallelForks = 1
        test.jvmArgs("-Dfile.encoding=UTF-8")
        test.testLogging {
          events(
            TestLogEvent.STARTED,
            TestLogEvent.PASSED,
            TestLogEvent.SKIPPED,
            TestLogEvent.FAILED,
            TestLogEvent.STANDARD_OUT,
            TestLogEvent.STANDARD_ERROR,
          )
          showExceptions = true
          showCauses = true
          showStackTraces = true
          exceptionFormat = TestExceptionFormat.FULL
        }
      }
    }
  }
  dependenciesInfo {
    includeInApk = false
    includeInBundle = true
  }
}

// Configure the Secrets Gradle Plugin to use .env and .env.example files
// to match the convention used in Web projects.
secrets {
  propertiesFileName = ".env"
  defaultPropertiesFileName = ".env.example"
  ignoreList.add("FIREBASE_APPCHECK_DEBUG_TOKEN")
  ignoreList.add("GOOGLE_CLIENT_ID")
  ignoreList.add("GOOGLE_WEB_CLIENT_ID")
  ignoreList.add("GOOGLE_ANDROID_CLIENT_ID")
}

googleServices { missingGoogleServicesStrategy = MissingGoogleServicesStrategy.WARN }

// Some unused dependencies are commented out below instead of being removed.
// This makes it easy to add them back in the future if needed.
dependencies {
  implementation(platform(libs.androidx.compose.bom))
  // implementation(platform(libs.firebase.bom))
  // implementation(libs.accompanist.permissions)
  implementation(libs.androidx.activity.compose)
  implementation(libs.androidx.camera.camera2)
  implementation(libs.androidx.camera.core)
  implementation(libs.androidx.camera.lifecycle)
  implementation(libs.androidx.camera.video)
  implementation(libs.androidx.camera.view)
  implementation(libs.androidx.compose.material.icons.core)
  implementation(libs.androidx.compose.material.icons.extended)
  implementation(libs.androidx.compose.material3)
  implementation(libs.androidx.compose.ui)
  implementation(libs.androidx.compose.ui.graphics)
  implementation(libs.androidx.compose.ui.tooling.preview)
  implementation(libs.androidx.core.ktx)
  implementation(libs.androidx.core.splashscreen)
  implementation(libs.androidx.datastore.preferences)
  implementation(libs.androidx.lifecycle.runtime.compose)
  implementation(libs.androidx.lifecycle.runtime.ktx)
  implementation(libs.androidx.lifecycle.viewmodel.compose)
  implementation(libs.androidx.navigation.compose)
  implementation(libs.androidx.room.ktx)
  implementation(libs.androidx.room.runtime)
  implementation(libs.coil.compose)
  implementation(libs.converter.moshi)
  // implementation(libs.firebase.ai)
  // Uncomment to use Firestore:
  // implementation(libs.firebase.firestore)

  // Uncomment ALL FOUR of the following dependencies together to use Firebase Auth and Google
  // Sign-In via Credential Manager:
  // implementation(libs.firebase.auth)
  implementation(libs.androidx.credentials)
  implementation(libs.androidx.credentials.play.services)
  implementation(libs.googleid)
  // implementation(libs.firebase.appcheck.recaptcha)
  // implementation(libs.firebase.appcheck.debug)
  implementation(libs.kotlinx.coroutines.android)
  implementation(libs.kotlinx.coroutines.core)
  implementation(libs.logging.interceptor)
  implementation(libs.moshi.kotlin)
  implementation(libs.okhttp)
  // implementation(libs.play.services.location)
  implementation(libs.retrofit)
  testImplementation(libs.androidx.compose.ui.test.junit4)
  testImplementation(libs.androidx.core)
  testImplementation(libs.androidx.junit)
  testImplementation(libs.junit)
  testImplementation(libs.kotlinx.coroutines.test)
  testImplementation(libs.robolectric)
  androidTestImplementation(platform(libs.androidx.compose.bom))
  androidTestImplementation(libs.androidx.compose.ui.test.junit4)
  androidTestImplementation(libs.androidx.espresso.core)
  androidTestImplementation(libs.androidx.junit)
  androidTestImplementation(libs.androidx.runner)
  debugImplementation(libs.androidx.compose.ui.test.manifest)
  debugImplementation(libs.androidx.compose.ui.tooling)
  "ksp"(libs.androidx.room.compiler)
  "ksp"(libs.moshi.kotlin.codegen)
}

plugins { id("com.android.application") }

val keyFile: String? = System.getenv("ORSAKO_KEY_FILE")

android {
    namespace = "com.orsako.app"
    compileSdk = 37
    defaultConfig {
        applicationId = "com.orsako.app"
        minSdk = 24
        targetSdk = 36
        versionCode = 1
        versionName = "1.0.0"
    }
    // Google Play does not allow a cloud service to be paid outside its own billing, so that version has no GPU rent and no wallet.
    flavorDimensions += "store"
    productFlavors {
        create("play") { dimension = "store"; resValue("string", "start", "https://app.orsako.com/?store=play") }
        create("solana") { dimension = "store"; resValue("string", "start", "https://app.orsako.com/?store=solana") }
    }
    buildFeatures { resValues = true }
    signingConfigs {
        if (keyFile != null) create("release") {
            storeFile = file(keyFile)
            storeType = "pkcs12"
            storePassword = System.getenv("ORSAKO_KEY_PASSWORD")
            keyAlias = "orsako"
            keyPassword = System.getenv("ORSAKO_KEY_PASSWORD")
        }
    }
    buildTypes {
        release { signingConfig = signingConfigs.getByName(if (keyFile != null) "release" else "debug") }
    }
}

dependencies { implementation("com.google.androidbrowserhelper:androidbrowserhelper:2.8.0") }

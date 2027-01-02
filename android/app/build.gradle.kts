import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

val keystoreProps = Properties()
val keystorePropsFile = rootProject.file("keystore.properties")
if (keystorePropsFile.exists()) {
    keystorePropsFile.inputStream().use { keystoreProps.load(it) }
}
val relKeystorePath = System.getenv("DARSVOICE_ANDROID_KEYSTORE_PATH")
    ?: keystoreProps.getProperty("storeFile")
val relKeystorePassword = System.getenv("DARSVOICE_ANDROID_KEYSTORE_PASSWORD")
    ?: keystoreProps.getProperty("storePassword")
val relKeyAlias = System.getenv("DARSVOICE_ANDROID_KEY_ALIAS")
    ?: keystoreProps.getProperty("keyAlias")
val relKeyPassword = System.getenv("DARSVOICE_ANDROID_KEY_PASSWORD")
    ?: keystoreProps.getProperty("keyPassword")
val hasReleaseSigning = !relKeystorePath.isNullOrBlank() &&
    file(relKeystorePath).exists() &&
    !relKeystorePassword.isNullOrBlank() &&
    !relKeyAlias.isNullOrBlank() &&
    !relKeyPassword.isNullOrBlank()

android {
    namespace = "com.darsvoice.companion"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.darsvoice.companion"
        minSdk = 29
        targetSdk = 35
        versionCode = (project.findProperty("DV_VERSION_CODE") as String?)?.toIntOrNull() ?: 5
        versionName = (project.findProperty("DV_VERSION_NAME") as String?) ?: "2.6.2"

        buildConfigField(
            "String",
            "UPDATE_MANIFEST_URL",
            "\"https://darsvoice.pages.dev/releases/android/latest.json\""
        )

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    signingConfigs {
        if (hasReleaseSigning) {
            create("release") {
                storeFile = file(relKeystorePath!!)
                storePassword = relKeystorePassword
                keyAlias = relKeyAlias
                keyPassword = relKeyPassword
                enableV2Signing = true
                enableV3Signing = true
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            if (hasReleaseSigning) {
                signingConfig = signingConfigs.getByName("release")
            }
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2024.10.01")
    implementation(composeBom)
    androidTestImplementation(composeBom)

    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.8.7")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")

    implementation("androidx.media:media:1.7.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}

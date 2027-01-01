import groovy.json.JsonOutput
import groovy.json.JsonSlurper
import java.io.File
import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

fun readEnvLocal(file: File): Map<String, String> {
    if (!file.exists()) return emptyMap()
    val map = mutableMapOf<String, String>()
    file.readLines().forEach { raw ->
        val line = raw.trim()
        if (line.isEmpty() || line.startsWith("#")) return@forEach
        val idx = line.indexOf('=')
        if (idx <= 0) return@forEach
        val key = line.substring(0, idx).trim()
        val value = line.substring(idx + 1).trim().removeSurrounding("\"").removeSurrounding("'")
        map[key] = value
    }
    return map
}

fun escapeBuildConfigString(value: String): String =
    "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"") + "\""

val frontendEnv = readEnvLocal(rootProject.file("../frontend/.env.local"))
val defaultSupabaseUrl = frontendEnv["VITE_SUPABASE_URL"].orEmpty()
val defaultSupabaseAnonKey = frontendEnv["VITE_SUPABASE_ANON_KEY"].orEmpty()

val releaseKeystorePropsFile = listOf(
    File(System.getProperty("user.home"), ".tcg-pocket-scanner/keystore.properties"),
    rootProject.file("keystore.properties"),
).firstOrNull { it.exists() }
val releaseKeystoreProps = Properties().apply {
    if (releaseKeystorePropsFile != null) {
        releaseKeystorePropsFile.inputStream().use { load(it) }
    }
}

android {
    namespace = "com.tcgpocket.scanner"
    compileSdk = 36
    buildToolsVersion = "35.0.0"

    defaultConfig {
        applicationId = "com.tcgpocket.scanner"
        minSdk = 29
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"

        buildConfigField("String", "DEFAULT_SUPABASE_URL", escapeBuildConfigString(defaultSupabaseUrl))
        buildConfigField("String", "DEFAULT_SUPABASE_ANON_KEY", escapeBuildConfigString(defaultSupabaseAnonKey))
    }

    signingConfigs {
        val storePath = releaseKeystoreProps.getProperty("storeFile")
        val storePass = releaseKeystoreProps.getProperty("storePassword")
        val alias = releaseKeystoreProps.getProperty("keyAlias")
        val keyPass = releaseKeystoreProps.getProperty("keyPassword")
        if (!storePath.isNullOrBlank() && !storePass.isNullOrBlank() && !alias.isNullOrBlank() && !keyPass.isNullOrBlank()) {
            create("release") {
                storeFile = File(storePath)
                storePassword = storePass
                keyAlias = alias
                keyPassword = keyPass
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
            signingConfig = signingConfigs.findByName("release")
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

    testOptions {
        unitTests.isIncludeAndroidResources = false
        unitTests.isReturnDefaultValues = true
    }
}

val syncCardCatalog = tasks.register("syncCardCatalog") {
    val hashesSrc = rootProject.file("../frontend/public/hashes/en-US/hashes.json")
    val cardsSrc = rootProject.file("../frontend/assets/cards.json")
    val outDir = layout.projectDirectory.dir("src/main/assets/generated").asFile
    val hashesDst = File(outDir, "hashes.json")
    val cardsDst = File(outDir, "cards_index.json")

    inputs.files(hashesSrc, cardsSrc)
    outputs.dir(outDir)

    doLast {
        outDir.mkdirs()
        if (hashesSrc.exists()) {
            hashesSrc.copyTo(hashesDst, overwrite = true)
        }
        if (cardsSrc.exists()) {
            @Suppress("UNCHECKED_CAST")
            val parsed = JsonSlurper().parse(cardsSrc) as List<Map<String, Any?>>
            val slim = parsed.map { c ->
                mapOf(
                    "internal_id" to c["internal_id"],
                    "card_id" to c["card_id"],
                    "name" to c["name"],
                    "expansion" to c["expansion"],
                    "rarity" to c["rarity"],
                    "foil" to (c["foil"] ?: false),
                    "image" to (c["image"] ?: ""),
                )
            }
            cardsDst.writeText(JsonOutput.toJson(slim))
        }
    }
}

tasks.named("preBuild") {
    dependsOn(syncCardCatalog)
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2025.06.01")
    implementation(composeBom)
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.activity:activity-compose:1.10.1")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.9.1")
    implementation("androidx.core:core-ktx:1.16.0")
    implementation("androidx.browser:browser:1.8.0")

    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}

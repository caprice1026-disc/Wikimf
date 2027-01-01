import java.security.KeyStore
import java.security.MessageDigest
import java.security.cert.X509Certificate

plugins { id("com.android.application"); id("org.jetbrains.kotlin.android"); id("org.jetbrains.kotlin.plugin.compose") }

val releaseSigning = listOf("WIKIMF_SIGNING_KEYSTORE", "WIKIMF_SIGNING_STORE_PASSWORD", "WIKIMF_SIGNING_KEY_ALIAS", "WIKIMF_SIGNING_KEY_PASSWORD")
    .associateWith { providers.environmentVariable(it).orNull?.takeIf(String::isNotBlank) }
check(releaseSigning.values.all { it == null } || releaseSigning.values.all { it != null }) {
    "Release signing requires all four WIKIMF_SIGNING_* environment variables."
}
val staging = providers.gradleProperty("wikimfStaging").orNull == "true"
val signingFile = releaseSigning["WIKIMF_SIGNING_KEYSTORE"]?.let { rootProject.file(it).canonicalFile }
val stagingFile = rootProject.file(".local/signing/staging.p12").canonicalFile
val uploadSha256 = providers.environmentVariable("WIKIMF_UPLOAD_CERT_SHA256").orNull?.replace(":", "")?.lowercase()
if (staging) {
    check(signingFile == stagingFile && releaseSigning["WIKIMF_SIGNING_KEY_ALIAS"] == "wikimf-staging") {
        "Staging requires the local staging key."
    }
} else if (signingFile != null || uploadSha256 != null) {
    check(signingFile != null && signingFile != stagingFile && signingFile != rootProject.file(".tooling/debug.keystore").canonicalFile &&
        uploadSha256?.matches(Regex("[0-9a-f]{64}")) == true) {
        "Play signing requires a separate upload key and WIKIMF_UPLOAD_CERT_SHA256."
    }
    val alias = releaseSigning.getValue("WIKIMF_SIGNING_KEY_ALIAS")!!
    val store = KeyStore.getInstance("PKCS12")
    signingFile.inputStream().use { store.load(it, releaseSigning.getValue("WIKIMF_SIGNING_STORE_PASSWORD")!!.toCharArray()) }
    val cert = store.getCertificate(alias) as? X509Certificate ?: error("Missing upload certificate.")
    val digest = MessageDigest.getInstance("SHA-256").digest(cert.encoded).joinToString("") { "%02x".format(it) }
    check(store.isKeyEntry(alias) && digest == uploadSha256 && alias.lowercase() !in listOf("androiddebugkey", "wikimf-staging") &&
        !Regex("CN=(Android Debug|wikimf Staging)(,|$)", RegexOption.IGNORE_CASE).containsMatchIn(cert.subjectX500Principal.name)) {
        "Unexpected upload certificate. Debug and staging keys are forbidden."
    }
}

android {
    namespace = "org.wikimf.reader"
    compileSdk = 36
    buildToolsVersion = "36.0.0"
    signingConfigs.getByName("debug") { storeFile = rootProject.file(".tooling/debug.keystore") }
    if (providers.gradleProperty("wikimfIsolatedUiTest").orNull == "true") {
        buildTypes.getByName("debug") { applicationIdSuffix = ".uitest" }
    }
    if (signingFile != null) {
        signingConfigs.create(if (staging) "staging" else "release") {
            storeFile = signingFile
            storeType = "PKCS12"
            storePassword = releaseSigning.getValue("WIKIMF_SIGNING_STORE_PASSWORD")
            keyAlias = releaseSigning.getValue("WIKIMF_SIGNING_KEY_ALIAS")
            keyPassword = releaseSigning.getValue("WIKIMF_SIGNING_KEY_PASSWORD")
        }
    }
    buildTypes.getByName("release") {
        isDebuggable = false
        signingConfig = signingConfigs.findByName("release")
    }
    buildTypes.create("staging") {
        initWith(buildTypes.getByName("release"))
        versionNameSuffix = "-staging"
        signingConfig = signingConfigs.findByName("staging")
        matchingFallbacks += listOf("release")
    }
    buildTypes.create("lan") {
        initWith(buildTypes.getByName("release"))
        applicationIdSuffix = ".lan"
        versionNameSuffix = "-lan"
        isDebuggable = false
        signingConfig = signingConfigs.getByName("debug")
        matchingFallbacks += listOf("release")
        buildConfigField("boolean", "ALLOW_LAN_HTTP", "true")
        buildConfigField("String", "DEFAULT_API_URL", "\"\"")
    }
    buildTypes.create("lanLocal") {
        initWith(buildTypes.getByName("lan"))
        applicationIdSuffix = ".lan.local"
        versionNameSuffix = "-lan-local"
        matchingFallbacks += listOf("lan", "release")
    }
    defaultConfig {
        applicationId = "org.wikimf.reader"
        minSdk = 26
        targetSdk = 36
        versionCode = 12
        versionName = "0.1.8"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        buildConfigField("String", "DEFAULT_API_URL", "\"https://wikimf.yurufuwasystem.dev/api/v1\"")
        buildConfigField("boolean", "ALLOW_LAN_HTTP", "false")
    }
    buildFeatures { compose = true; buildConfig = true }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
    testBuildType = providers.gradleProperty("wikimfTestBuildType").getOrElse("debug")
    check(testBuildType in listOf("debug", "lanLocal")) { "Use debug or the isolated lanLocal variant for instrumentation." }
    testOptions { unitTests.isReturnDefaultValues = true }
    sourceSets["main"].assets.srcDir(layout.buildDirectory.dir("trackerAssets"))
}

val bundleTracker by tasks.registering(Exec::class) {
    workingDir(rootProject.projectDir.resolve("../.."))
    commandLine("node", "packages/tracker/build.js")
}
val copyTracker by tasks.registering(Copy::class) {
    dependsOn(bundleTracker)
    from(rootProject.projectDir.resolve("../../packages/tracker/dist/android-tracker.js"))
    into(layout.buildDirectory.dir("trackerAssets"))
}
tasks.named("preBuild").configure { dependsOn(copyTracker) }

dependencies {
    implementation(platform("androidx.compose:compose-bom:2024.12.01"))
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("androidx.work:work-runtime-ktx:2.10.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
    androidTestImplementation("androidx.test:runner:1.6.2")
    androidTestImplementation("androidx.test.ext:junit:1.2.1")
    androidTestImplementation("com.squareup.okhttp3:mockwebserver:4.12.0")
}

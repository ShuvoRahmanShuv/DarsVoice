package com.darsvoice.companion.update

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import com.darsvoice.companion.BuildConfig
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.util.concurrent.TimeUnit

object AndroidAppUpdater {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(true)
        .build()

    private val _state = MutableStateFlow(
        UpdateUiState(
            installedVersionName = BuildConfig.VERSION_NAME,
            installedVersionCode = BuildConfig.VERSION_CODE,
        )
    )
    val state: StateFlow<UpdateUiState> = _state.asStateFlow()

    @Volatile
    private var activeJob: Job? = null

    @Volatile
    private var activeCall: okhttp3.Call? = null

    @Volatile
    private var pendingInstallAfterPermission = false

    fun initialize(context: Context) {
        val prefs = UpdatePreferences(context.applicationContext)
        _state.update {
            it.copy(
                installedVersionName = BuildConfig.VERSION_NAME,
                installedVersionCode = BuildConfig.VERSION_CODE,
                autoCheckEnabled = prefs.autoCheckEnabled,
                lastCheckedAtMs = prefs.lastCheckedAtMs,
            )
        }
    }

    fun setAutoCheckEnabled(context: Context, enabled: Boolean) {
        UpdatePreferences(context.applicationContext).autoCheckEnabled = enabled
        _state.update { it.copy(autoCheckEnabled = enabled) }
    }

    fun onSessionBecameIdle() {
        val cur = _state.value
        if (cur.queuedUntilSessionEnds &&
            (cur.phase == UpdatePhase.UPDATE_AVAILABLE || cur.phase == UpdatePhase.MANDATORY_UPDATE)
        ) {
            _state.update { it.copy(promptVisible = true, queuedUntilSessionEnds = false) }
        }
    }

    fun checkForUpdates(
        context: Context,
        manual: Boolean,
        isSessionActive: Boolean,
        manifestUrl: String = BuildConfig.UPDATE_MANIFEST_URL,
    ) {
        val appCtx = context.applicationContext
        val prefs = UpdatePreferences(appCtx)
        val now = System.currentTimeMillis()

        if (!manual && !UpdateVerifier.shouldAutoCheck(prefs.autoCheckEnabled, prefs.lastCheckedAtMs, now)) {
            return
        }
        val curPhase = _state.value.phase
        if (curPhase == UpdatePhase.CHECKING || curPhase == UpdatePhase.DOWNLOADING || curPhase == UpdatePhase.VERIFYING || curPhase == UpdatePhase.INSTALLING) {
            return
        }

        _state.update {
            it.copy(
                phase = UpdatePhase.CHECKING,
                errorMessage = null,
                signatureMismatchNote = null,
                autoCheckEnabled = prefs.autoCheckEnabled,
            )
        }

        activeJob = scope.launch {
            try {
                val req = Request.Builder()
                    .url(manifestUrl)
                    .header("Cache-Control", "no-cache")
                    .header("Accept", "application/json")
                    .header("User-Agent", "DarsVoice-Android/${BuildConfig.VERSION_NAME}")
                    .build()
                val raw = httpClient.newCall(req).execute().use { res ->
                    if (res.code == 404) {
                        prefs.lastCheckedAtMs = System.currentTimeMillis()
                        _state.update {
                            it.copy(
                                phase = UpdatePhase.UP_TO_DATE,
                                lastCheckedAtMs = prefs.lastCheckedAtMs,
                                errorMessage = if (manual) "No newer release is currently published." else null,
                            )
                        }
                        return@launch
                    }
                    if (!res.isSuccessful) {
                        error("Update server returned HTTP ${res.code}.")
                    }
                    res.body?.string().orEmpty()
                }

                val parsed = UpdateVerifier.parseManifest(raw).getOrElse { err ->
                    throw IllegalStateException("Invalid update metadata: ${err.message}")
                }
                val checkedAt = System.currentTimeMillis()
                prefs.lastCheckedAtMs = checkedAt

                when (UpdateVerifier.evaluateUpdate(parsed, BuildConfig.VERSION_CODE)) {
                    UpdateDecision.UP_TO_DATE -> {
                        prefs.clearDefer()
                        _state.update {
                            it.copy(
                                phase = UpdatePhase.UP_TO_DATE,
                                manifest = parsed,
                                latestVersionName = parsed.versionName,
                                latestVersionCode = parsed.versionCode,
                                releaseNotes = parsed.releaseNotes,
                                mandatory = false,
                                apkSizeBytes = parsed.apkSizeBytes,
                                lastCheckedAtMs = checkedAt,
                                promptVisible = false,
                                queuedUntilSessionEnds = false,
                                errorMessage = null,
                            )
                        }
                    }
                    UpdateDecision.OPTIONAL_UPDATE -> {
                        val deferred = UpdateVerifier.isDeferred(
                            parsed.versionCode,
                            prefs.deferredVersionCode,
                            prefs.deferredUntilMs,
                            checkedAt,
                            mandatory = false,
                        )
                        val showPrompt = manual || (!deferred && !isSessionActive)
                        _state.update {
                            it.copy(
                                phase = UpdatePhase.UPDATE_AVAILABLE,
                                manifest = parsed,
                                latestVersionName = parsed.versionName,
                                latestVersionCode = parsed.versionCode,
                                releaseNotes = parsed.releaseNotes,
                                mandatory = false,
                                apkSizeBytes = parsed.apkSizeBytes,
                                lastCheckedAtMs = checkedAt,
                                promptVisible = showPrompt,
                                queuedUntilSessionEnds = !manual && !deferred && isSessionActive,
                                errorMessage = null,
                            )
                        }
                    }
                    UpdateDecision.MANDATORY_UPDATE -> {
                        _state.update {
                            it.copy(
                                phase = UpdatePhase.MANDATORY_UPDATE,
                                manifest = parsed,
                                latestVersionName = parsed.versionName,
                                latestVersionCode = parsed.versionCode,
                                releaseNotes = parsed.releaseNotes,
                                mandatory = true,
                                apkSizeBytes = parsed.apkSizeBytes,
                                lastCheckedAtMs = checkedAt,
                                promptVisible = !isSessionActive || manual,
                                queuedUntilSessionEnds = !manual && isSessionActive,
                                errorMessage = null,
                            )
                        }
                    }
                }
            } catch (_: CancellationException) {
                // Cancelled cleanly
            } catch (err: Exception) {
                _state.update {
                    it.copy(
                        phase = if (it.manifest != null && (it.latestVersionCode ?: 0) > BuildConfig.VERSION_CODE) {
                            if (it.mandatory) UpdatePhase.MANDATORY_UPDATE else UpdatePhase.UPDATE_AVAILABLE
                        } else {
                            UpdatePhase.FAILED
                        },
                        errorMessage = if (manual) (err.message ?: "Could not check for updates.") else null,
                    )
                }
            }
        }
    }

    fun showPrompt() {
        if (_state.value.manifest != null && (_state.value.latestVersionCode ?: 0) > BuildConfig.VERSION_CODE) {
            _state.update { it.copy(promptVisible = true) }
        }
    }

    fun deferUpdate(context: Context) {
        val cur = _state.value
        if (cur.mandatory) return
        val code = cur.latestVersionCode ?: 0
        if (code > 0) {
            UpdatePreferences(context.applicationContext).deferVersion(
                code,
                System.currentTimeMillis() + UpdateVerifier.DEFAULT_DEFER_MS,
            )
        }
        _state.update { it.copy(promptVisible = false, queuedUntilSessionEnds = false) }
    }

    fun buildUnknownSourcesSettingsIntent(context: Context): Intent =
        Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES).apply {
            data = Uri.parse("package:${context.packageName}")
        }

    fun onUnknownSourcesResult(context: Context) {
        if (!pendingInstallAfterPermission) return
        pendingInstallAfterPermission = false
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || context.packageManager.canRequestPackageInstalls()) {
            startUpdate(context)
        } else {
            _state.update {
                it.copy(
                    phase = UpdatePhase.PERMISSION_REQUIRED,
                    errorMessage = "Allow \"Install unknown apps\" for DarsVoice to finish installing the update.",
                )
            }
        }
    }

    fun startUpdate(context: Context, onNeedUnknownSourcesPermission: (() -> Unit)? = null) {
        val appCtx = context.applicationContext
        val manifest = _state.value.manifest ?: return

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !appCtx.packageManager.canRequestPackageInstalls()) {
            pendingInstallAfterPermission = true
            _state.update {
                it.copy(
                    phase = UpdatePhase.PERMISSION_REQUIRED,
                    errorMessage = "Allow \"Install unknown apps\" once so Android can install DarsVoice updates.",
                )
            }
            onNeedUnknownSourcesPermission?.invoke()
            return
        }

        cancelDownload(resetPhase = false)
        _state.update {
            it.copy(
                phase = UpdatePhase.DOWNLOADING,
                downloadedBytes = 0L,
                totalBytes = manifest.apkSizeBytes,
                progressPercent = 0,
                errorMessage = null,
                signatureMismatchNote = null,
                promptVisible = true,
            )
        }

        activeJob = scope.launch {
            val outFile = getTempApkFile(appCtx)
            try {
                downloadWithFallback(manifest, outFile)

                _state.update { it.copy(phase = UpdatePhase.VERIFYING, progressPercent = 100) }

                if (!UpdateVerifier.verifySha256(outFile, manifest.sha256)) {
                    outFile.delete()
                    throw IllegalStateException("Downloaded APK checksum did not match. The file was discarded for your safety.")
                }

                verifyArchiveCompatibility(appCtx, outFile, manifest)

                _state.update { it.copy(phase = UpdatePhase.INSTALLING) }
                commitPackageInstallerSession(appCtx, outFile)
            } catch (_: CancellationException) {
                outFile.delete()
                _state.update {
                    it.copy(
                        phase = if (it.mandatory) UpdatePhase.MANDATORY_UPDATE else UpdatePhase.UPDATE_AVAILABLE,
                        downloadedBytes = 0L,
                        progressPercent = 0,
                        errorMessage = "Download cancelled.",
                    )
                }
            } catch (err: SignatureMismatchException) {
                outFile.delete()
                _state.update {
                    it.copy(
                        phase = UpdatePhase.FAILED,
                        signatureMismatchNote = err.message,
                        errorMessage = err.message,
                    )
                }
            } catch (err: Exception) {
                outFile.delete()
                _state.update {
                    it.copy(
                        phase = UpdatePhase.FAILED,
                        errorMessage = err.message ?: "Update download failed. Tap Retry.",
                    )
                }
            }
        }
    }

    fun cancelDownload(resetPhase: Boolean = true) {
        activeCall?.cancel()
        activeCall = null
        activeJob?.cancel()
        activeJob = null
        if (resetPhase) {
            _state.update {
                it.copy(
                    phase = if (it.manifest != null && (it.latestVersionCode ?: 0) > BuildConfig.VERSION_CODE) {
                        if (it.mandatory) UpdatePhase.MANDATORY_UPDATE else UpdatePhase.UPDATE_AVAILABLE
                    } else {
                        UpdatePhase.IDLE
                    },
                    downloadedBytes = 0L,
                    progressPercent = 0,
                )
            }
        }
    }

    private fun downloadWithFallback(manifest: AndroidUpdateManifest, outFile: File) {
        val candidates = listOfNotNull(manifest.apkUrl, manifest.fallbackApkUrl)
        var lastError: Exception? = null
        for (url in candidates) {
            try {
                if (outFile.exists()) outFile.delete()
                val req = Request.Builder()
                    .url(url)
                    .header("User-Agent", "DarsVoice-Android/${BuildConfig.VERSION_NAME}")
                    .build()
                val call = httpClient.newCall(req)
                activeCall = call
                call.execute().use { res ->
                    if (!res.isSuccessful) error("Download returned HTTP ${res.code}.")
                    val body = res.body ?: error("Empty download response.")
                    val expectedTotal = if (body.contentLength() > 0L) body.contentLength() else manifest.apkSizeBytes
                    var totalRead = 0L
                    var lastPct = -1
                    body.byteStream().use { input ->
                        FileOutputStream(outFile).use { output ->
                            val buf = ByteArray(16 * 1024)
                            while (true) {
                                val read = input.read(buf)
                                if (read <= 0) break
                                output.write(buf, 0, read)
                                totalRead += read
                                val pct = if (expectedTotal > 0L) {
                                    ((totalRead * 100L) / expectedTotal).toInt().coerceIn(0, 99)
                                } else {
                                    0
                                }
                                if (pct != lastPct) {
                                    lastPct = pct
                                    _state.update {
                                        it.copy(
                                            downloadedBytes = totalRead,
                                            totalBytes = expectedTotal,
                                            progressPercent = pct,
                                        )
                                    }
                                }
                            }
                            output.flush()
                        }
                    }
                    if (totalRead <= 0L) error("Downloaded file was empty.")
                }
                activeCall = null
                return
            } catch (ce: CancellationException) {
                activeCall = null
                throw ce
            } catch (e: Exception) {
                activeCall = null
                lastError = e
            }
        }
        throw lastError ?: IllegalStateException("Could not download update.")
    }

    private fun verifyArchiveCompatibility(context: Context, apkFile: File, manifest: AndroidUpdateManifest) {
        val pm = context.packageManager
        val flags = PackageManager.GET_SIGNING_CERTIFICATES
        val archiveInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            pm.getPackageArchiveInfo(apkFile.absolutePath, PackageManager.PackageInfoFlags.of(flags.toLong()))
        } else {
            @Suppress("DEPRECATION")
            pm.getPackageArchiveInfo(apkFile.absolutePath, flags)
        } ?: throw IllegalStateException("Downloaded APK archive could not be parsed.")

        if (archiveInfo.packageName != UpdateVerifier.EXPECTED_PACKAGE_NAME) {
            throw IllegalStateException("Package identity mismatch (${archiveInfo.packageName}). Update aborted.")
        }
        val archiveVersionCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            archiveInfo.longVersionCode
        } else {
            @Suppress("DEPRECATION")
            archiveInfo.versionCode.toLong()
        }
        if (archiveVersionCode < manifest.versionCode.toLong()) {
            throw IllegalStateException("Downloaded APK version ($archiveVersionCode) is older than expected (${manifest.versionCode}).")
        }

        val installedCerts = getPackageCertSha256Set(pm, context.packageName)
        val apkCerts = getArchiveCertSha256Set(archiveInfo)
        if (!UpdateVerifier.verifySigningCertMatch(installedCerts, apkCerts)) {
            val migration = manifest.legacyMigrationNote
                ?: "This installed build uses a different signing key (such as an older debug build). Uninstall the old app once, then install the new signed release APK from darsvoice.pages.dev to enable seamless future updates."
            throw SignatureMismatchException(migration)
        }
    }

    private fun getPackageCertSha256Set(pm: PackageManager, pkg: String): Set<String> {
        val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            pm.getPackageInfo(pkg, PackageManager.PackageInfoFlags.of(PackageManager.GET_SIGNING_CERTIFICATES.toLong()))
        } else {
            @Suppress("DEPRECATION")
            pm.getPackageInfo(pkg, PackageManager.GET_SIGNING_CERTIFICATES)
        }
        return getArchiveCertSha256Set(info)
    }

    private fun getArchiveCertSha256Set(info: android.content.pm.PackageInfo): Set<String> {
        val signingInfo = info.signingInfo ?: return emptySet()
        val sigs = if (signingInfo.hasMultipleSigners()) {
            signingInfo.apkContentsSigners
        } else {
            signingInfo.signingCertificateHistory
        } ?: return emptySet()
        return sigs.map { UpdateVerifier.normalizeHexSha256(it.toByteArray()) }.toSet()
    }

    private fun commitPackageInstallerSession(context: Context, apkFile: File) {
        val installer = context.packageManager.packageInstaller
        // Clean abandoned sessions owned by this app
        installer.mySessions.forEach { info ->
            runCatching { installer.abandonSession(info.sessionId) }
        }

        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            setAppPackageName(context.packageName)
            setSize(apkFile.length())
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
            }
        }
        val sessionId = installer.createSession(params)
        val session = installer.openSession(sessionId)
        try {
            FileInputStream(apkFile).use { input ->
                session.openWrite("darsvoice-update.apk", 0, apkFile.length()).use { out ->
                    val buf = ByteArray(16 * 1024)
                    while (true) {
                        val read = input.read(buf)
                        if (read <= 0) break
                        out.write(buf, 0, read)
                    }
                    session.fsync(out)
                }
            }
            val resultIntent = Intent(context, UpdateInstallResultReceiver::class.java).apply {
                action = UpdateInstallResultReceiver.ACTION_INSTALL_RESULT
            }
            // FLAG_MUTABLE is required so Android OS can fill EXTRA_STATUS & EXTRA_INTENT
            val piFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
            } else {
                PendingIntent.FLAG_UPDATE_CURRENT
            }
            val pending = PendingIntent.getBroadcast(context, sessionId, resultIntent, piFlags)
            session.commit(pending.intentSender)
        } finally {
            session.close()
        }
    }

    internal fun onPendingUserConfirmation(context: Context, confirmIntent: Intent) {
        _state.update { it.copy(phase = UpdatePhase.INSTALLING, pendingUserActionIntent = confirmIntent) }
        runCatching {
            confirmIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(confirmIntent)
        }.onFailure {
            _state.update {
                it.copy(
                    phase = UpdatePhase.FAILED,
                    errorMessage = "Tap Retry to open the Android installer confirmation prompt.",
                )
            }
        }
    }

    internal fun onInstallSucceeded(context: Context) {
        runCatching { getTempApkFile(context).delete() }
        _state.update {
            it.copy(
                phase = UpdatePhase.INSTALLED,
                pendingUserActionIntent = null,
                errorMessage = null,
            )
        }
    }

    internal fun onInstallCancelled() {
        _state.update {
            it.copy(
                phase = if (it.mandatory) UpdatePhase.MANDATORY_UPDATE else UpdatePhase.UPDATE_AVAILABLE,
                pendingUserActionIntent = null,
                errorMessage = "Installation cancelled. Tap Update Now to try again.",
            )
        }
    }

    internal fun onSignatureMismatch(message: String) {
        _state.update {
            it.copy(
                phase = UpdatePhase.FAILED,
                pendingUserActionIntent = null,
                signatureMismatchNote = message,
                errorMessage = message,
            )
        }
    }

    internal fun onInstallFailed(message: String) {
        _state.update {
            it.copy(
                phase = UpdatePhase.FAILED,
                pendingUserActionIntent = null,
                errorMessage = message,
            )
        }
    }

    private fun getTempApkFile(context: Context): File {
        val dir = File(context.cacheDir, "updates")
        if (!dir.exists()) dir.mkdirs()
        return File(dir, "darsvoice-update.apk")
    }

    private class SignatureMismatchException(message: String) : IllegalStateException(message)
}

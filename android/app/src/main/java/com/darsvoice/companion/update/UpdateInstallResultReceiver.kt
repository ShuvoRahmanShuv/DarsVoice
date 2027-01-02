package com.darsvoice.companion.update

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build

class UpdateInstallResultReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION_INSTALL_RESULT) return
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        val message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE).orEmpty()

        when (status) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                val confirmIntent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
                } else {
                    @Suppress("DEPRECATION")
                    intent.getParcelableExtra(Intent.EXTRA_INTENT)
                }
                if (confirmIntent != null) {
                    AndroidAppUpdater.onPendingUserConfirmation(context, confirmIntent)
                } else {
                    AndroidAppUpdater.onInstallFailed("Android could not open the update confirmation screen. Tap Retry.")
                }
            }
            PackageInstaller.STATUS_SUCCESS -> {
                AndroidAppUpdater.onInstallSucceeded(context)
            }
            PackageInstaller.STATUS_FAILURE_ABORTED -> {
                AndroidAppUpdater.onInstallCancelled()
            }
            PackageInstaller.STATUS_FAILURE_INCOMPATIBLE,
            PackageInstaller.STATUS_FAILURE_CONFLICT -> {
                AndroidAppUpdater.onSignatureMismatch(
                    "Your installed version uses a different signing certificate (older debug build). Uninstall the old app once and install this signed release to enable seamless future updates."
                )
            }
            PackageInstaller.STATUS_FAILURE_STORAGE -> {
                AndroidAppUpdater.onInstallFailed("Not enough free storage to install the update. Free some space and tap Retry.")
            }
            else -> {
                val detail = message.ifBlank { "Android installer reported status code $status." }
                AndroidAppUpdater.onInstallFailed("Installation failed: $detail")
            }
        }
    }

    companion object {
        const val ACTION_INSTALL_RESULT = "com.darsvoice.companion.ACTION_INSTALL_UPDATE_RESULT"
    }
}

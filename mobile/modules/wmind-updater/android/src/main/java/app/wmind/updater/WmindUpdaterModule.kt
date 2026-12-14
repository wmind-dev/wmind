package app.wmind.updater

import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import com.facebook.react.bridge.ReactContext
import com.facebook.react.common.LifecycleState
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.security.MessageDigest

// GitHub-distributed Android builds only. Never accept an arbitrary URI or installer package.
@Suppress("DEPRECATION")
class WmindUpdaterModule : Module() {
  private val apkName = Regex("""Wmind-(\d+\.\d+\.\d+)-android-(arm64-v8a|armeabi-v7a|release)\.apk""")
  private val releaseCert = "e72412c2630a4c1482e527e0c510085f27f9acdf7d3db538a9613e7ac8ae9dfa"

  override fun definition() = ModuleDefinition {
    Name("WmindUpdater")

    // Check the merged, installed manifest without asking for permission. A custom
    // build may deliberately remove the sideload permission or the URI provider.
    Function("configured") {
      val context = appContext.reactContext ?: return@Function false
      val info = context.packageManager.getPackageInfo(
        context.packageName, PackageManager.GET_PERMISSIONS or PackageManager.GET_PROVIDERS
      )
      info.requestedPermissions.orEmpty().contains("android.permission.REQUEST_INSTALL_PACKAGES") &&
        info.providers.orEmpty().any {
          it.authority == context.packageName + ".FileSystemFileProvider" && !it.exported && it.grantUriPermissions
        }
    }

    AsyncFunction("openPermission") {
      val activity = appContext.throwingActivity
      if (Build.VERSION.SDK_INT >= 26 && !activity.packageManager.canRequestPackageInstalls()) {
        activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + activity.packageName)))
      }
      null
    }

    AsyncFunction("install") { name: String, digest: String ->
      val activity = appContext.throwingActivity
      val manager = activity.packageManager
      val match = apkName.matchEntire(name) ?: return@AsyncFunction "invalid"
      if (match.groupValues[2] != "release" && match.groupValues[2] != Build.SUPPORTED_ABIS.firstOrNull()) {
        return@AsyncFunction "invalid"
      }
      val directory = File(activity.cacheDir.canonicalFile, "wmind-updates")
      val file = File(directory, name)
      if (!file.isFile || file.canonicalFile != file || !matchesHash(file, digest)) return@AsyncFunction "invalid"

      val flags = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
      val installed = manager.getPackageInfo(activity.packageName, flags)
      val update = manager.getPackageArchiveInfo(file.path, flags) ?: return@AsyncFunction "invalid"
      if (installed.packageName != "app.wmind.mobile" || update.packageName != installed.packageName ||
        update.versionName != match.groupValues[1] || build(update) <= build(installed) ||
        !trusted(installed) || !trusted(update) ||
        ((update.applicationInfo?.flags ?: 0) and ApplicationInfo.FLAG_DEBUGGABLE) != 0
      ) return@AsyncFunction "invalid"

      if (Build.VERSION.SDK_INT >= 26 && !manager.canRequestPackageInstalls()) return@AsyncFunction "permission"
      val uri = FileProvider.getUriForFile(activity, activity.packageName + ".FileSystemFileProvider", file)
      val intent = Intent(Intent.ACTION_VIEW)
        .setDataAndType(uri, "application/vnd.android.package-archive")
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      // Never hand the URI to third-party APK viewers. Android performs the final
      // signature check and asks for confirmation; returning here is not success.
      val installer = manager.queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY or PackageManager.MATCH_SYSTEM_ONLY)
        .firstOrNull() ?: return@AsyncFunction "unavailable"
      // A React Native Modal owns window focus even while its host activity is resumed.
      if (appContext.currentActivity !== activity || activity.isFinishing || activity.isDestroyed ||
        (appContext.reactContext as? ReactContext)?.lifecycleState != LifecycleState.RESUMED
      ) return@AsyncFunction "unavailable"
      activity.startActivity(intent.setPackage(installer.activityInfo.packageName))
      "opened"
    }
  }

  private fun build(info: PackageInfo): Long =
    if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else info.versionCode.toLong()

  private fun trusted(info: PackageInfo): Boolean {
    val signers = if (Build.VERSION.SDK_INT >= 28) info.signingInfo?.apkContentsSigners else info.signatures
    val certificate = signers?.singleOrNull()?.toByteArray() ?: return false
    return hex(MessageDigest.getInstance("SHA-256").digest(certificate)) == releaseCert
  }

  private fun matchesHash(file: File, expected: String): Boolean {
    if (file.length() !in 1L..268435456L) return false
    val hash = MessageDigest.getInstance("SHA-256")
    file.inputStream().use { input ->
      val buffer = ByteArray(64 * 1024)
      while (true) {
        val n = input.read(buffer)
        if (n < 0) break
        hash.update(buffer, 0, n)
      }
    }
    return hex(hash.digest()) == expected
  }

  private fun hex(hash: ByteArray): String = hash.joinToString("") { "%02x".format(it) }
}

package com.petshophanoi.hr.ota

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.petshophanoi.hr.BuildConfig
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

/**
 * Native Capacitor plugin for secure in-app OTA APK updates (Bank Bridge pattern + APK cert check):
 * - Checks & requests unknown app source install permission (`canRequestPackageInstalls`)
 * - Downloads APK in background with connect/read/total watchdog timeouts and `%` progress events
 * - Verifies streaming SHA-256 hash + APK signing certificate (`GET_SIGNING_CERTIFICATES`) + packageName + versionCode
 * - Launches 1-tap system installer via [OtaApkFileProvider]
 * - Cleans up old `.apk` and `.tmp` files in `filesDir/ota/`
 */
@CapacitorPlugin(name = "OtaUpdater")
class OtaUpdaterPlugin : Plugin() {

    private val downloadExecutor = Executors.newSingleThreadExecutor { r ->
        Thread(r, "nexus-ota-downloader").apply { isDaemon = true }
    }
    private val watchdogExecutor = Executors.newSingleThreadScheduledExecutor { r ->
        Thread(r, "nexus-ota-watchdog").apply { isDaemon = true }
    }
    private val inProgress = AtomicBoolean(false)

    @PluginMethod
    fun getAppInfo(call: PluginCall) {
        val ctx = context
        val (versionName, versionCode) = readCurrentVersion(ctx)
        val result = JSObject().apply {
            put("appId", ctx.packageName)
            put("canonicalAppId", BuildConfig.APP_CANONICAL_ID)
            put("versionName", versionName)
            put("versionCode", versionCode)
            put("platform", "android")
        }
        call.resolve(result)
    }

    @PluginMethod
    fun canRequestPackageInstalls(call: PluginCall) {
        val allowed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.packageManager.canRequestPackageInstalls()
        } else {
            true
        }
        call.resolve(JSObject().put("allowed", allowed))
    }

    @PluginMethod
    fun openUnknownAppSourcesSettings(call: PluginCall) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val intent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${context.packageName}")
            ).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            call.resolve(JSObject().put("opened", true))
        } else {
            call.resolve(JSObject().put("opened", false))
        }
    }

    @PluginMethod
    fun cleanupOldApks(call: PluginCall) {
        val removed = cleanupOtaDirectory(context)
        call.resolve(JSObject().put("removed", removed))
    }

    @PluginMethod
    fun downloadAndInstall(call: PluginCall) {
        val rawUrl = call.getString("downloadUrl")?.trim().orEmpty()
        val expectedSha256 = call.getString("sha256")?.trim().orEmpty()
        val versionName = call.getString("versionName")?.trim().orEmpty()
        val targetVersionCode = call.getInt("versionCode") ?: 0

        val resolvedUrl = OtaUrlResolver.resolveHttpsDownloadUrl(rawUrl, BuildConfig.APP_SERVER_URL)
        if (resolvedUrl.isEmpty()) {
            call.resolve(
                JSObject()
                    .put("ok", false)
                    .put("message", "Đường dẫn tải APK không hợp lệ (chỉ chấp nhận HTTPS).")
            )
            return
        }

        if (expectedSha256.length != 64) {
            call.resolve(
                JSObject()
                    .put("ok", false)
                    .put("message", "Thiếu mã kiểm tra toàn vẹn SHA-256 cho bản cập nhật.")
            )
            return
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            !context.packageManager.canRequestPackageInstalls()
        ) {
            call.resolve(
                JSObject()
                    .put("ok", false)
                    .put("message", "Vui lòng bật quyền Cho phép cài đặt ứng dụng từ nguồn này.")
            )
            return
        }

        if (!inProgress.compareAndSet(false, true)) {
            call.resolve(
                JSObject()
                    .put("ok", false)
                    .put("message", "Đang tải bản cập nhật, vui lòng chờ hoàn tất.")
            )
            return
        }

        val appContext = context.applicationContext
        downloadExecutor.execute {
            var tmpFile: File? = null
            try {
                emitProgress("downloading", 0, 0L, 0L, "Đang tải bản cập nhật…")

                val otaDir = File(appContext.filesDir, "ota").apply { if (!exists()) mkdirs() }
                tmpFile = File(otaDir, "update.tmp")
                val apkFile = File(otaDir, "update.apk")
                if (tmpFile.exists()) tmpFile.delete()

                val actualSha256 = downloadWithWatchdog(resolvedUrl, tmpFile)
                if (actualSha256 == null) {
                    emitProgress("error", 0, 0L, 0L, "Tải bản cập nhật thất bại.")
                    call.resolve(
                        JSObject().put("ok", false).put("message", "Tải bản cập nhật thất bại.")
                    )
                    return@execute
                }

                emitProgress("verifying", 95, tmpFile.length(), tmpFile.length(), "Đang xác thực tệp cài đặt…")

                if (!OtaVerifier.verifySha256(actualSha256, expectedSha256)) {
                    emitProgress("error", 0, 0L, 0L, "Tệp tải về sai mã kiểm tra SHA-256.")
                    call.resolve(
                        JSObject()
                            .put("ok", false)
                            .put("message", "Tệp tải về sai mã kiểm tra SHA-256.")
                    )
                    return@execute
                }

                val apkCheck = OtaVerifier.verifyApkArchive(
                    context = appContext,
                    apkFile = tmpFile,
                    expectedVersionCode = targetVersionCode.toLong()
                )
                if (!apkCheck.ok) {
                    val err = apkCheck.errorMessage ?: "Xác thực chữ ký APK thất bại."
                    emitProgress("error", 0, 0L, 0L, err)
                    call.resolve(JSObject().put("ok", false).put("message", err))
                    return@execute
                }

                if (apkFile.exists()) apkFile.delete()
                if (!tmpFile.renameTo(apkFile)) {
                    tmpFile.copyTo(apkFile, overwrite = true)
                    tmpFile.delete()
                }

                emitProgress(
                    "installing",
                    100,
                    apkFile.length(),
                    apkFile.length(),
                    "Sẵn sàng cài đặt${if (versionName.isNotEmpty()) " v$versionName" else ""}…"
                )

                launchSystemInstaller(appContext, apkFile)
                call.resolve(
                    JSObject()
                        .put("ok", true)
                        .put("message", "Đã mở trình cài đặt bản cập nhật.")
                )
            } catch (_: SocketTimeoutException) {
                emitProgress("error", 0, 0L, 0L, "Hết thời gian chờ tải bản cập nhật.")
                call.resolve(
                    JSObject()
                        .put("ok", false)
                        .put("message", "Hết thời gian chờ tải bản cập nhật. Vui lòng thử lại.")
                )
            } catch (e: Exception) {
                val msg = e.message ?: "Lỗi khi tải hoặc cài bản cập nhật."
                emitProgress("error", 0, 0L, 0L, msg)
                call.resolve(JSObject().put("ok", false).put("message", msg))
            } finally {
                if (tmpFile != null && tmpFile.exists()) {
                    try {
                        tmpFile.delete()
                    } catch (_: Exception) {
                    }
                }
                inProgress.set(false)
            }
        }
    }

    private fun downloadWithWatchdog(urlStr: String, target: File): String? {
        val activeConn = AtomicReference<HttpURLConnection?>(null)
        val timedOut = AtomicBoolean(false)
        val deadlineMs = System.currentTimeMillis() + MAX_TOTAL_DOWNLOAD_MS

        val watchdog = watchdogExecutor.schedule({
            timedOut.set(true)
            try {
                activeConn.get()?.disconnect()
            } catch (_: Exception) {
            }
        }, MAX_TOTAL_DOWNLOAD_MS, TimeUnit.MILLISECONDS)

        return try {
            val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = CONNECT_TIMEOUT_MS
                readTimeout = READ_TIMEOUT_MS
                instanceFollowRedirects = true
                setRequestProperty("Cache-Control", "no-cache")
            }
            activeConn.set(conn)

            if (timedOut.get() || System.currentTimeMillis() > deadlineMs) {
                throw SocketTimeoutException("OTA total timeout")
            }
            if (conn.responseCode !in 200..299) {
                return null
            }

            val totalBytes = conn.contentLengthLong.coerceAtLeast(0L)
            var downloaded = 0L
            var lastEmittedPct = -1
            var lastEmitTime = 0L

            val md = MessageDigest.getInstance("SHA-256")
            val buf = ByteArray(16 * 1024)
            conn.inputStream.use { input ->
                FileOutputStream(target).use { output ->
                    while (true) {
                        if (timedOut.get() || System.currentTimeMillis() > deadlineMs) {
                            throw SocketTimeoutException("OTA total timeout")
                        }
                        val read = input.read(buf)
                        if (read <= 0) break
                        md.update(buf, 0, read)
                        output.write(buf, 0, read)
                        downloaded += read

                        val pct = if (totalBytes > 0L) {
                            ((downloaded * 94L) / totalBytes).toInt().coerceIn(0, 94)
                        } else {
                            0
                        }
                        val now = System.currentTimeMillis()
                        if (pct != lastEmittedPct && (now - lastEmitTime >= 150L || pct >= 94)) {
                            lastEmittedPct = pct
                            lastEmitTime = now
                            emitProgress(
                                "downloading",
                                pct,
                                downloaded,
                                totalBytes,
                                "Đang tải bản cập nhật…"
                            )
                        }
                    }
                    output.flush()
                }
            }

            if (timedOut.get()) {
                throw SocketTimeoutException("OTA total timeout")
            }

            val digest = md.digest()
            val sb = StringBuilder(digest.size * 2)
            for (b in digest) {
                val v = b.toInt() and 0xFF
                sb.append(HEX[v ushr 4]).append(HEX[v and 0x0F])
            }
            sb.toString()
        } catch (e: SocketTimeoutException) {
            throw e
        } catch (_: Exception) {
            if (timedOut.get()) {
                throw SocketTimeoutException("OTA total timeout")
            }
            null
        } finally {
            watchdog.cancel(false)
            try {
                activeConn.getAndSet(null)?.disconnect()
            } catch (_: Exception) {
            }
        }
    }

    private fun launchSystemInstaller(appContext: Context, apkFile: File) {
        val uri = OtaApkFileProvider.buildUri(appContext, apkFile.name)
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        appContext.startActivity(intent)
    }

    private fun emitProgress(
        stage: String,
        percent: Int,
        downloadedBytes: Long,
        totalBytes: Long,
        message: String
    ) {
        val payload = JSObject().apply {
            put("stage", stage)
            put("percent", percent)
            put("downloadedBytes", downloadedBytes)
            put("totalBytes", totalBytes)
            put("message", message)
        }
        notifyListeners("otaProgress", payload)
    }

    companion object {
        const val CONNECT_TIMEOUT_MS = 10_000
        const val READ_TIMEOUT_MS = 25_000
        const val MAX_TOTAL_DOWNLOAD_MS = 90_000L
        private const val HEX = "0123456789abcdef"

        fun cleanupOtaDirectory(context: Context): Int {
            val otaDir = File(context.filesDir, "ota")
            if (!otaDir.exists() || !otaDir.isDirectory) return 0
            var removed = 0
            otaDir.listFiles()?.forEach { file ->
                if (file.isFile && (file.name.endsWith(".apk", true) || file.name.endsWith(".tmp", true))) {
                    if (file.delete()) removed += 1
                }
            }
            return removed
        }

        @Suppress("DEPRECATION")
        fun readCurrentVersion(context: Context): Pair<String, Int> {
            return try {
                val info = context.packageManager.getPackageInfo(context.packageName, 0)
                val code = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    info.longVersionCode.toInt()
                } else {
                    info.versionCode
                }
                (info.versionName ?: BuildConfig.VERSION_NAME) to code
            } catch (_: Exception) {
                BuildConfig.VERSION_NAME to BuildConfig.VERSION_CODE
            }
        }
    }
}

package com.petshophanoi.hr.web

import android.app.Activity
import android.content.Intent
import android.util.Base64
import android.webkit.CookieManager
import android.webkit.DownloadListener
import android.webkit.URLUtil
import android.webkit.WebView
import android.widget.Toast
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Native DownloadListener for PDF payslips, Excel timesheets, and exported files inside WebView.
 * Supports:
 * - HTTPS downloads (forwards WebView cookies, saves to `filesDir/downloads/`, opens Share/Open chooser)
 * - `blob:` and `data:` downloads (bridges via `FileDownload.saveAndShareBase64`)
 */
class FileDownloadHandler(
    private val activity: Activity,
    private val webView: WebView
) : DownloadListener {

    private val ioExecutor = Executors.newSingleThreadExecutor { r ->
        Thread(r, "nexus-file-download").apply { isDaemon = true }
    }

    override fun onDownloadStart(
        url: String?,
        userAgent: String?,
        contentDisposition: String?,
        mimeType: String?,
        contentLength: Long
    ) {
        val rawUrl = url?.trim().orEmpty()
        if (rawUrl.isEmpty()) return

        val guessedName = sanitizeFileName(
            URLUtil.guessFileName(rawUrl, contentDisposition, mimeType),
            mimeType
        )

        if (rawUrl.startsWith("data:", ignoreCase = true)) {
            handleDataUrl(rawUrl, guessedName, mimeType)
            return
        }

        if (rawUrl.startsWith("blob:", ignoreCase = true)) {
            handleBlobUrl(rawUrl, guessedName, mimeType ?: "application/octet-stream")
            return
        }

        if (!rawUrl.startsWith("https://", ignoreCase = true)) {
            showToast("Chỉ hỗ trợ tải tệp qua kết nối HTTPS bảo mật.")
            return
        }

        val cookies = CookieManager.getInstance().getCookie(rawUrl)
        showToast("Đang tải $guessedName…")

        ioExecutor.execute {
            try {
                val targetFile = createTargetFile(activity, guessedName)
                val conn = (URL(rawUrl).openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 15_000
                    readTimeout = 45_000
                    instanceFollowRedirects = true
                    if (!userAgent.isNullOrBlank()) setRequestProperty("User-Agent", userAgent)
                    if (!cookies.isNullOrBlank()) setRequestProperty("Cookie", cookies)
                }

                try {
                    if (conn.responseCode !in 200..299) {
                        showToast("Không tải được tệp (mã ${conn.responseCode}).")
                        return@execute
                    }
                    val resolvedMime = conn.contentType?.substringBefore(';')?.trim()
                        ?.takeIf { it.isNotEmpty() }
                        ?: mimeType
                        ?: inferMimeType(guessedName)

                    conn.inputStream.use { input ->
                        FileOutputStream(targetFile).use { output ->
                            input.copyTo(output, 16 * 1024)
                            output.flush()
                        }
                    }

                    openOrShareFile(activity, targetFile, resolvedMime)
                } finally {
                    conn.disconnect()
                }
            } catch (_: Exception) {
                showToast("Tải tệp thất bại, vui lòng thử lại.")
            }
        }
    }

    private fun handleDataUrl(dataUrl: String, fileName: String, fallbackMime: String?) {
        ioExecutor.execute {
            try {
                val commaIdx = dataUrl.indexOf(',')
                if (commaIdx <= 0) return@execute
                val header = dataUrl.substring(5, commaIdx)
                val payload = dataUrl.substring(commaIdx + 1)
                val mime = header.substringBefore(';').ifBlank { fallbackMime ?: inferMimeType(fileName) }
                val bytes = if (header.contains(";base64", ignoreCase = true)) {
                    Base64.decode(payload, Base64.DEFAULT)
                } else {
                    payload.toByteArray(Charsets.UTF_8)
                }
                val file = createTargetFile(activity, fileName)
                file.writeBytes(bytes)
                openOrShareFile(activity, file, mime)
            } catch (_: Exception) {
                showToast("Không xuất được tệp tải về.")
            }
        }
    }

    private fun handleBlobUrl(blobUrl: String, fileName: String, mimeType: String) {
        val quotedUrl = JSONObject.quote(blobUrl)
        val quotedName = JSONObject.quote(fileName)
        val quotedMime = JSONObject.quote(mimeType)
        val script = """
            (async function() {
              try {
                const res = await fetch($quotedUrl);
                const blob = await res.blob();
                const reader = new FileReader();
                reader.onloadend = function() {
                  const dataUrl = String(reader.result || '');
                  const idx = dataUrl.indexOf(',');
                  if (idx > 0 && window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.FileDownload) {
                    window.Capacitor.Plugins.FileDownload.saveAndShareBase64({
                      fileName: $quotedName,
                      mimeType: blob.type || $quotedMime,
                      base64Data: dataUrl.slice(idx + 1)
                    });
                  }
                };
                reader.readAsDataURL(blob);
              } catch (e) {}
            })();
        """.trimIndent()
        activity.runOnUiThread {
            webView.evaluateJavascript(script, null)
        }
    }

    private fun showToast(message: String) {
        activity.runOnUiThread {
            Toast.makeText(activity, message, Toast.LENGTH_SHORT).show()
        }
    }

    companion object {
        fun sanitizeFileName(rawName: String?, mimeType: String?): String {
            val base = File(rawName ?: "document").name
                .replace(Regex("[^a-zA-Z0-9._\\-\\u00C0-\\u1EF9 ]"), "_")
                .trim()
                .ifEmpty { "tai-lieu" }
            if (base.contains('.')) return base
            val ext = when (mimeType?.lowercase()) {
                "application/pdf" -> ".pdf"
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" -> ".xlsx"
                "application/vnd.ms-excel" -> ".xls"
                "text/csv" -> ".csv"
                else -> ""
            }
            return "$base$ext"
        }

        fun inferMimeType(fileName: String): String {
            return when {
                fileName.endsWith(".pdf", true) -> "application/pdf"
                fileName.endsWith(".xlsx", true) ->
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                fileName.endsWith(".xls", true) -> "application/vnd.ms-excel"
                fileName.endsWith(".csv", true) -> "text/csv"
                fileName.endsWith(".png", true) -> "image/png"
                fileName.endsWith(".jpg", true) || fileName.endsWith(".jpeg", true) -> "image/jpeg"
                else -> "application/octet-stream"
            }
        }

        fun createTargetFile(activity: Activity, fileName: String): File {
            val dir = File(activity.filesDir, "downloads").apply { if (!exists()) mkdirs() }
            // Keep downloads directory clean by pruning files older than 24h
            val cutoff = System.currentTimeMillis() - 24L * 60L * 60L * 1000L
            dir.listFiles()?.forEach { existing ->
                if (existing.isFile && existing.lastModified() < cutoff) {
                    existing.delete()
                }
            }
            return File(dir, fileName)
        }

        fun openOrShareFile(activity: Activity, file: File, mimeType: String) {
            val uri = FileProvider.getUriForFile(
                activity,
                "${activity.packageName}.fileprovider",
                file
            )

            val viewIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, mimeType)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            val shareIntent = Intent(Intent.ACTION_SEND).apply {
                type = mimeType
                putExtra(Intent.EXTRA_STREAM, uri)
                putExtra(Intent.EXTRA_SUBJECT, file.name)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }

            val chooser = Intent.createChooser(shareIntent, "Mở hoặc chia sẻ ${file.name}").apply {
                putExtra(Intent.EXTRA_INITIAL_INTENTS, arrayOf(viewIntent))
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }

            activity.runOnUiThread {
                try {
                    activity.startActivity(chooser)
                } catch (_: Exception) {
                    Toast.makeText(
                        activity,
                        "Đã lưu tệp ${file.name}, nhưng chưa có ứng dụng mở định dạng này.",
                        Toast.LENGTH_LONG
                    ).show()
                }
            }
        }
    }
}

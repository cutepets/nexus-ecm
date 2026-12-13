package com.petshophanoi.hr.web

import android.util.Base64
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.util.concurrent.Executors

/**
 * Capacitor plugin companion to [FileDownloadHandler] for saving & sharing client-generated
 * Blob/Base64 PDF or Excel exports inside Android WebView.
 */
@CapacitorPlugin(name = "FileDownload")
class FileDownloadPlugin : Plugin() {
    private val ioExecutor = Executors.newSingleThreadExecutor { r ->
        Thread(r, "nexus-blob-download").apply { isDaemon = true }
    }

    @PluginMethod
    fun saveAndShareBase64(call: PluginCall) {
        val base64Data = call.getString("base64Data")?.trim().orEmpty()
        val rawName = call.getString("fileName")
        val rawMime = call.getString("mimeType")
        if (base64Data.isEmpty()) {
            call.reject("Thiếu dữ liệu tệp cần lưu")
            return
        }

        val currentActivity = activity ?: run {
            call.reject("Không có màn hình hoạt động")
            return
        }

        ioExecutor.execute {
            try {
                val safeName = FileDownloadHandler.sanitizeFileName(rawName, rawMime)
                val mime = rawMime?.takeIf { it.isNotBlank() }
                    ?: FileDownloadHandler.inferMimeType(safeName)
                val bytes = Base64.decode(base64Data, Base64.DEFAULT)
                val targetFile = FileDownloadHandler.createTargetFile(currentActivity, safeName)
                targetFile.writeBytes(bytes)
                FileDownloadHandler.openOrShareFile(currentActivity, targetFile, mime)
                call.resolve(JSObject().put("ok", true).put("fileName", safeName))
            } catch (e: Exception) {
                call.reject(e.message ?: "Không lưu được tệp")
            }
        }
    }
}

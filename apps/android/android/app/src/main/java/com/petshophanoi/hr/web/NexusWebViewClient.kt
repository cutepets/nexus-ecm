package com.petshophanoi.hr.web

import android.content.Context
import android.net.Uri
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import com.getcapacitor.Bridge
import com.getcapacitor.BridgeWebViewClient
import com.petshophanoi.hr.BuildConfig
import java.io.IOException
import java.net.URLEncoder

/**
 * Custom BridgeWebViewClient that:
 * 1. Intercepts `/models/v1/` requests on the trusted app host and serves bundled lightweight
 *    face-api weights directly from Android `assets/models/v1/` (<50ms, 0 network traffic).
 * 2. Displays local `file:///android_asset/offline.html` when main-frame navigation fails offline.
 */
class NexusWebViewClient(
    bridge: Bridge,
    private val appContext: Context
) : BridgeWebViewClient(bridge) {

    override fun shouldInterceptRequest(
        view: WebView,
        request: WebResourceRequest
    ): WebResourceResponse? {
        val url = request.url
        if (url != null && isBundledModelRequest(url)) {
            val response = tryServeLocalFaceModel(url)
            if (response != null) {
                return response
            }
        }
        return super.shouldInterceptRequest(view, request)
    }

    override fun onReceivedError(
        view: WebView,
        request: WebResourceRequest,
        error: WebResourceError
    ) {
        if (request.isForMainFrame) {
            val failingUrl = request.url?.toString().orEmpty()
            if (failingUrl.startsWith("https://", ignoreCase = true)) {
                val encodedTarget = try {
                    URLEncoder.encode(failingUrl, "UTF-8")
                } catch (_: Exception) {
                    ""
                }
                val offlineUrl = if (encodedTarget.isNotEmpty()) {
                    "file:///android_asset/offline.html?target=$encodedTarget"
                } else {
                    "file:///android_asset/offline.html"
                }
                view.post {
                    view.loadUrl(offlineUrl)
                }
                return
            }
        }
        super.onReceivedError(view, request, error)
    }

    private fun isBundledModelRequest(uri: Uri): Boolean {
        if (!uri.scheme.equals("https", ignoreCase = true)) return false
        if (!uri.host.equals(BuildConfig.APP_ALLOWED_HOST, ignoreCase = true)) return false
        val path = uri.path ?: return false
        return path.startsWith(MODELS_URL_PREFIX)
    }

    private fun tryServeLocalFaceModel(uri: Uri): WebResourceResponse? {
        val path = uri.path ?: return null
        val relative = path.removePrefix(MODELS_URL_PREFIX)
        if (relative.isBlank() || relative.contains("..") || relative.contains('/') || relative.contains('\\')) {
            return null
        }

        val assetPath = "models/v1/$relative"
        return try {
            val stream = appContext.assets.open(assetPath)
            val mimeType = when {
                relative.endsWith(".json", ignoreCase = true) -> "application/json"
                relative.endsWith(".bin", ignoreCase = true) -> "application/octet-stream"
                else -> "application/octet-stream"
            }
            val headers = mapOf(
                "Access-Control-Allow-Origin" to "https://${BuildConfig.APP_ALLOWED_HOST}",
                "Cache-Control" to "public, max-age=31536000, immutable"
            )
            WebResourceResponse(mimeType, "UTF-8", 200, "OK", headers, stream)
        } catch (_: IOException) {
            null
        }
    }

    companion object {
        private const val MODELS_URL_PREFIX = "/models/v1/"
    }
}

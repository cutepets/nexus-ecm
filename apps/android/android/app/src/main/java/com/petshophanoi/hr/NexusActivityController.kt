package com.petshophanoi.hr

import android.content.Intent
import android.webkit.WebSettings
import android.webkit.WebView
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import com.getcapacitor.BridgeActivity
import com.petshophanoi.hr.ota.OtaUpdaterPlugin
import com.petshophanoi.hr.push.NotificationChannelRegistry
import com.petshophanoi.hr.web.FileDownloadHandler
import com.petshophanoi.hr.web.NexusWebChromeClient
import com.petshophanoi.hr.web.NexusWebViewClient

/**
 * Kotlin controller invoked by [MainActivity] to harden WebView, configure custom UA,
 * install local `/models/v1/` interception, auto-grant Camera/GPS for the trusted origin,
 * attach native PDF/Excel download/share handling, handle App Shortcuts, and prune old OTA APKs.
 */
class NexusActivityController(private val activity: BridgeActivity) {

    private var pendingPermissionCallback: ((Boolean) -> Unit)? = null
    private lateinit var permissionLauncher: ActivityResultLauncher<Array<String>>

    fun initPermissionLauncher() {
        permissionLauncher = activity.registerForActivityResult(
            ActivityResultContracts.RequestMultiplePermissions()
        ) { grants ->
            val callback = pendingPermissionCallback
            pendingPermissionCallback = null
            val allGranted = grants.isNotEmpty() && grants.values.all { it }
            val anyGranted = grants.values.any { it }
            // Location requests ask FINE + COARSE together; either being granted satisfies Geolocation.
            val accepted = if (grants.keys.any { it.contains("LOCATION") }) anyGranted else allGranted
            callback?.invoke(accepted)
        }
    }

    fun configureAfterBridgeReady(initialIntent: Intent?) {
        // 1. Ensure the 4 Android notification channels exist & clean up stale OTA APKs.
        NotificationChannelRegistry.ensureChannelsCreated(activity.applicationContext)
        OtaUpdaterPlugin.cleanupOtaDirectory(activity.applicationContext)

        val bridge = activity.bridge ?: return
        val webView = bridge.webView ?: return

        // 2. Harden WebView settings & append flavor User-Agent token.
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        webView.settings.apply {
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            allowFileAccessFromFileURLs = false
            allowUniversalAccessFromFileURLs = false
            mediaPlaybackRequiresUserGesture = false
            domStorageEnabled = true
            databaseEnabled = true
            setGeolocationEnabled(true)

            val uaSuffix = "${BuildConfig.APP_UA_PRODUCT}/${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})"
            val currentUa = userAgentString.orEmpty()
            if (!currentUa.contains(BuildConfig.APP_UA_PRODUCT, ignoreCase = true)) {
                userAgentString = "$currentUa $uaSuffix".trim()
            }
        }

        // 3. Install custom ChromeClient (WebRTC Camera & GPS auto-grant) and WebViewClient (local models + offline fallback).
        webView.webChromeClient = NexusWebChromeClient(bridge) { permissions, onResult ->
            pendingPermissionCallback = onResult
            permissionLauncher.launch(permissions)
        }
        webView.webViewClient = NexusWebViewClient(bridge, activity.applicationContext)

        // 4. Attach native DownloadListener for PDF/Excel files & Share intent.
        webView.setDownloadListener(FileDownloadHandler(activity, webView))

        // 5. Handle App Shortcut target path on cold start (if launched via shortcut).
        val targetPath = extractShortcutPath(initialIntent)
        if (targetPath != null) {
            webView.post {
                webView.loadUrl(buildTrustedTargetUrl(targetPath))
            }
        } else {
            // Ensure multi-flavor builds always open their flavor's exact HTTPS server URL.
            val currentUrl = webView.url.orEmpty()
            if (currentUrl.isNotEmpty() && !currentUrl.startsWith(BuildConfig.APP_SERVER_URL, ignoreCase = true)) {
                webView.post {
                    webView.loadUrl(BuildConfig.APP_SERVER_URL)
                }
            }
        }
    }

    fun handleNewIntent(intent: Intent?) {
        val targetPath = extractShortcutPath(intent) ?: return
        val webView = activity.bridge?.webView ?: return
        webView.post {
            webView.loadUrl(buildTrustedTargetUrl(targetPath))
        }
    }

    private fun extractShortcutPath(intent: Intent?): String? {
        if (intent == null) return null
        val candidates = listOf(
            intent.getStringExtra(EXTRA_TARGET_PATH),
            intent.getStringExtra("url"),
            intent.getStringExtra("actionUrl")
        )
        for (candidate in candidates) {
            val normalized = normalizeTargetPath(candidate, BuildConfig.APP_SERVER_URL)
            if (normalized != null) return normalized
        }
        return null
    }

    private fun buildTrustedTargetUrl(path: String): String {
        return "${BuildConfig.APP_SERVER_URL.trimEnd('/')}$path"
    }

    companion object {
        const val EXTRA_TARGET_PATH = "extra_target_path"

        fun normalizeTargetPath(raw: String?, allowedOrigin: String): String? {
            val trimmed = raw?.trim().orEmpty()
            if (trimmed.isEmpty()) return null

            val origin = allowedOrigin.trimEnd('/')
            val path = when {
                trimmed.startsWith("/") -> trimmed
                origin.isNotEmpty() && trimmed.startsWith("$origin/", ignoreCase = true) -> {
                    trimmed.substring(origin.length)
                }
                else -> return null
            }

            if (path.startsWith("//") || path.contains("..")) return null
            return path
        }
    }
}

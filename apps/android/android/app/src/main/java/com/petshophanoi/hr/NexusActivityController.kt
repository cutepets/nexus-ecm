package com.petshophanoi.hr

import android.app.Activity
import android.content.Intent
import android.webkit.WebSettings
import android.webkit.WebView
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import com.getcapacitor.BridgeActivity
import com.google.android.gms.common.api.ResolvableApiException
import com.google.android.gms.location.LocationServices
import com.petshophanoi.hr.integrity.LocationServiceResolution
import com.petshophanoi.hr.integrity.LocationSettingsHelper
import com.petshophanoi.hr.ota.OtaUpdaterPlugin
import com.petshophanoi.hr.push.NotificationChannelRegistry
import com.petshophanoi.hr.web.FileDownloadHandler
import com.petshophanoi.hr.web.NexusWebChromeClient
import com.petshophanoi.hr.web.NexusWebViewClient
import java.util.ArrayDeque

/**
 * Kotlin controller invoked by [MainActivity] to harden WebView, configure custom UA,
 * install local `/models/v1/` interception, auto-grant Camera/GPS for the trusted origin,
 * resolve system Location Services (GPS) prompts via Play Services SettingsClient (or Settings fallback),
 * attach native PDF/Excel download/share handling, handle App Shortcuts, and prune old OTA APKs.
 */
class NexusActivityController(private val activity: BridgeActivity) {

    private data class PendingPermissionRequest(
        val permissions: Array<String>,
        val onResult: (Boolean) -> Unit
    )

    private val permissionQueue = ArrayDeque<PendingPermissionRequest>()
    private var activePermissionRequest: PendingPermissionRequest? = null
    private lateinit var permissionLauncher: ActivityResultLauncher<Array<String>>

    private val locationResolutionCallbacks = mutableListOf<(LocationServiceResolution) -> Unit>()
    private var locationResolutionInFlight = false
    private lateinit var locationResolutionLauncher: ActivityResultLauncher<IntentSenderRequest>
    private lateinit var locationSettingsLauncher: ActivityResultLauncher<Intent>

    fun initActivityResultLaunchers() {
        permissionLauncher = activity.registerForActivityResult(
            ActivityResultContracts.RequestMultiplePermissions()
        ) { grants ->
            val current = activePermissionRequest
            activePermissionRequest = null
            val allGranted = grants.isNotEmpty() && grants.values.all { it }
            val anyGranted = grants.values.any { it }
            // Location requests ask FINE + COARSE together; either being granted satisfies Geolocation.
            val accepted = if (grants.keys.any { it.contains("LOCATION") }) anyGranted else allGranted
            current?.onResult?.invoke(accepted)
            drainPermissionQueue()
        }

        locationResolutionLauncher = activity.registerForActivityResult(
            ActivityResultContracts.StartIntentSenderForResult()
        ) { result ->
            val enabledNow = LocationSettingsHelper.isLocationServiceEnabled(activity)
            val outcome = LocationSettingsHelper.classifyDialogOutcome(
                resultCodeOk = result.resultCode == Activity.RESULT_OK,
                serviceNowEnabled = enabledNow
            )
            finishLocationResolution(outcome)
        }

        locationSettingsLauncher = activity.registerForActivityResult(
            ActivityResultContracts.StartActivityForResult()
        ) {
            val enabledNow = LocationSettingsHelper.isLocationServiceEnabled(activity)
            val outcome = LocationSettingsHelper.classifySettingsReturn(enabledNow)
            finishLocationResolution(outcome)
        }
    }

    private fun enqueuePermissionRequest(permissions: Array<String>, onResult: (Boolean) -> Unit) {
        activity.runOnUiThread {
            permissionQueue.addLast(PendingPermissionRequest(permissions, onResult))
            drainPermissionQueue()
        }
    }

    private fun drainPermissionQueue() {
        if (activePermissionRequest != null) return
        val next = permissionQueue.pollFirst() ?: return
        activePermissionRequest = next
        try {
            permissionLauncher.launch(next.permissions)
        } catch (_: Exception) {
            activePermissionRequest = null
            next.onResult(false)
            drainPermissionQueue()
        }
    }

    /**
     * Checks whether Android system Location Services (GPS) are enabled.
     * When disabled, shows Google Play Services' native "Turn on device location" dialog
     * (`SettingsClient` / `LocationSettingsRequest`), falling back to `ACTION_LOCATION_SOURCE_SETTINGS`
     * on devices without Play Services or when in-place resolution is unavailable.
     */
    fun ensureLocationServiceEnabled(onResult: (LocationServiceResolution) -> Unit) {
        activity.runOnUiThread {
            if (LocationSettingsHelper.isLocationServiceEnabled(activity)) {
                onResult(LocationServiceResolution.ALREADY_ENABLED)
                return@runOnUiThread
            }

            locationResolutionCallbacks.add(onResult)
            if (locationResolutionInFlight) {
                return@runOnUiThread
            }
            locationResolutionInFlight = true

            val settingsRequest = LocationSettingsHelper.buildHighAccuracyLocationSettingsRequest()
            try {
                LocationServices.getSettingsClient(activity)
                    .checkLocationSettings(settingsRequest)
                    .addOnSuccessListener(activity) {
                        val enabledNow = LocationSettingsHelper.isLocationServiceEnabled(activity)
                        if (enabledNow) {
                            finishLocationResolution(LocationServiceResolution.ALREADY_ENABLED)
                        } else {
                            launchLocationSettingsFallback()
                        }
                    }
                    .addOnFailureListener(activity) { exception ->
                        if (exception is ResolvableApiException) {
                            try {
                                val senderRequest = IntentSenderRequest.Builder(
                                    exception.resolution.intentSender
                                ).build()
                                locationResolutionLauncher.launch(senderRequest)
                            } catch (_: Exception) {
                                launchLocationSettingsFallback()
                            }
                        } else {
                            launchLocationSettingsFallback()
                        }
                    }
            } catch (_: Exception) {
                launchLocationSettingsFallback()
            }
        }
    }

    fun openLocationSettings(): Boolean {
        return try {
            val intent = LocationSettingsHelper.buildLocationSettingsIntent().apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.startActivity(intent)
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun launchLocationSettingsFallback() {
        try {
            locationSettingsLauncher.launch(LocationSettingsHelper.buildLocationSettingsIntent())
        } catch (_: Exception) {
            finishLocationResolution(LocationServiceResolution.STILL_DISABLED_AFTER_SETTINGS)
        }
    }

    private fun finishLocationResolution(outcome: LocationServiceResolution) {
        val callbacks = locationResolutionCallbacks.toList()
        locationResolutionCallbacks.clear()
        locationResolutionInFlight = false
        for (cb in callbacks) {
            cb(outcome)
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

        // 3. Install custom ChromeClient (WebRTC Camera & GPS auto-grant + system GPS prompt)
        //    and WebViewClient (local models + offline fallback).
        webView.webChromeClient = NexusWebChromeClient(
            capBridge = bridge,
            requestRuntimePermissions = { permissions, onResult ->
                enqueuePermissionRequest(permissions, onResult)
            },
            ensureLocationServiceEnabled = { onResolved ->
                ensureLocationServiceEnabled(onResolved)
            }
        )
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

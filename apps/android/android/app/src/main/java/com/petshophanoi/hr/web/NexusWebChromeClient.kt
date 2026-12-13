package com.petshophanoi.hr.web

import android.Manifest
import android.content.pm.PackageManager
import android.webkit.GeolocationPermissions
import android.webkit.PermissionRequest
import androidx.core.content.ContextCompat
import com.getcapacitor.Bridge
import com.getcapacitor.BridgeWebChromeClient
import com.petshophanoi.hr.BuildConfig
import com.petshophanoi.hr.integrity.LocationServiceResolution
import com.petshophanoi.hr.integrity.LocationSettingsHelper

/**
 * Custom BridgeWebChromeClient that automatically grants WebRTC camera/microphone and
 * Geolocation permissions to the trusted app origin (`https://<APP_ALLOWED_HOST>`)
 * once Android runtime permissions are granted — avoiding repeated WebView permission prompts.
 * Also prompts the system Location Services dialog when GPS/Location is turned off on the device.
 */
class NexusWebChromeClient(
    private val capBridge: Bridge,
    private val requestRuntimePermissions: (Array<String>, (Boolean) -> Unit) -> Unit,
    private val ensureLocationServiceEnabled: ((LocationServiceResolution) -> Unit) -> Unit = { cb ->
        cb(LocationServiceResolution.ALREADY_ENABLED)
    }
) : BridgeWebChromeClient(capBridge) {

    private fun isTrustedOrigin(rawOrigin: String?): Boolean {
        if (rawOrigin.isNullOrBlank()) return false
        val normalized = rawOrigin.trim().trimEnd('/').lowercase()
        val expected = "https://${BuildConfig.APP_ALLOWED_HOST.lowercase()}"
        return normalized == expected
    }

    override fun onPermissionRequest(request: PermissionRequest) {
        val origin = request.origin?.toString()
        if (!isTrustedOrigin(origin)) {
            super.onPermissionRequest(request)
            return
        }

        val requestedResources = request.resources ?: emptyArray()
        val neededAndroidPerms = mutableListOf<String>()
        if (requestedResources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) {
            neededAndroidPerms.add(Manifest.permission.CAMERA)
        }
        if (requestedResources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) {
            neededAndroidPerms.add(Manifest.permission.RECORD_AUDIO)
        }

        if (neededAndroidPerms.isEmpty()) {
            super.onPermissionRequest(request)
            return
        }

        val ctx = capBridge.context
        val missing = neededAndroidPerms.filter { perm ->
            ContextCompat.checkSelfPermission(ctx, perm) != PackageManager.PERMISSION_GRANTED
        }

        if (missing.isEmpty()) {
            capBridge.activity.runOnUiThread {
                request.grant(requestedResources)
            }
            return
        }

        requestRuntimePermissions(missing.toTypedArray()) { granted ->
            capBridge.activity.runOnUiThread {
                if (granted) {
                    request.grant(requestedResources)
                } else {
                    request.deny()
                }
            }
        }
    }

    override fun onGeolocationPermissionsShowPrompt(
        origin: String,
        callback: GeolocationPermissions.Callback
    ) {
        if (!isTrustedOrigin(origin)) {
            callback.invoke(origin, false, false)
            return
        }

        val ctx = capBridge.context
        val hasFine = ContextCompat.checkSelfPermission(
            ctx,
            Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        val hasCoarse = ContextCompat.checkSelfPermission(
            ctx,
            Manifest.permission.ACCESS_COARSE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED

        if (hasFine || hasCoarse) {
            completeGeolocationPromptAfterServiceCheck(origin, callback)
            return
        }

        requestRuntimePermissions(
            arrayOf(
                Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.ACCESS_COARSE_LOCATION
            )
        ) { granted ->
            if (!granted) {
                capBridge.activity.runOnUiThread {
                    callback.invoke(origin, false, false)
                }
                return@requestRuntimePermissions
            }
            completeGeolocationPromptAfterServiceCheck(origin, callback)
        }
    }

    private fun completeGeolocationPromptAfterServiceCheck(
        origin: String,
        callback: GeolocationPermissions.Callback
    ) {
        val ctx = capBridge.context
        if (LocationSettingsHelper.isLocationServiceEnabled(ctx)) {
            capBridge.activity.runOnUiThread {
                callback.invoke(origin, true, true)
            }
            return
        }

        // System Location Service (GPS) is OFF: trigger Play Services / Settings prompt before
        // returning WebView geolocation permission so navigator.geolocation does not fail silently.
        ensureLocationServiceEnabled { _ ->
            capBridge.activity.runOnUiThread {
                callback.invoke(origin, true, true)
            }
        }
    }
}

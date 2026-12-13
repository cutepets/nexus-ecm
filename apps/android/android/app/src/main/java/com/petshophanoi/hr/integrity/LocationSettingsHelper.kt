package com.petshophanoi.hr.integrity

import android.content.Context
import android.content.Intent
import android.location.LocationManager
import android.provider.Settings
import androidx.core.location.LocationManagerCompat
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationSettingsRequest
import com.google.android.gms.location.Priority

enum class LocationServiceResolution(val wireName: String, val isEnabled: Boolean) {
    ALREADY_ENABLED("already_enabled", true),
    ENABLED_VIA_DIALOG("enabled_via_dialog", true),
    ENABLED_VIA_SETTINGS("enabled_via_settings", true),
    USER_DENIED_DIALOG("user_denied", false),
    STILL_DISABLED_AFTER_SETTINGS("still_disabled", false),
    PERMISSION_DENIED("permission_denied", false)
}

/**
 * Pure & Android-wrapper utilities for distinguishing system Location Services (GPS switch)
 * from app runtime location permission, building Google Play Services LocationSettingsRequest,
 * and classifying dialog/settings outcomes cleanly.
 */
object LocationSettingsHelper {
    const val ERROR_CODE_PERMISSION_DENIED = "PERMISSION_DENIED"
    const val ERROR_CODE_SERVICES_DENIED = "LOCATION_SERVICES_DENIED"
    const val ERROR_CODE_SERVICES_DISABLED = "LOCATION_SERVICES_DISABLED"

    fun isLocationServiceEnabled(context: Context): Boolean {
        val locationManager = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
            ?: return false
        return try {
            LocationManagerCompat.isLocationEnabled(locationManager)
        } catch (_: Exception) {
            false
        }
    }

    fun buildHighAccuracyLocationSettingsRequest(): LocationSettingsRequest {
        val locationRequest = LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 5_000L)
            .setMinUpdateIntervalMillis(2_000L)
            .build()
        return LocationSettingsRequest.Builder()
            .addLocationRequest(locationRequest)
            .setAlwaysShow(true)
            .build()
    }

    fun buildLocationSettingsIntent(): Intent {
        return Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS)
    }

    fun classifyDialogOutcome(
        resultCodeOk: Boolean,
        serviceNowEnabled: Boolean
    ): LocationServiceResolution {
        if (resultCodeOk || serviceNowEnabled) {
            return LocationServiceResolution.ENABLED_VIA_DIALOG
        }
        return LocationServiceResolution.USER_DENIED_DIALOG
    }

    fun classifySettingsReturn(serviceNowEnabled: Boolean): LocationServiceResolution {
        return if (serviceNowEnabled) {
            LocationServiceResolution.ENABLED_VIA_SETTINGS
        } else {
            LocationServiceResolution.STILL_DISABLED_AFTER_SETTINGS
        }
    }

    fun errorCodeForResolution(resolution: LocationServiceResolution): String {
        return when (resolution) {
            LocationServiceResolution.PERMISSION_DENIED -> ERROR_CODE_PERMISSION_DENIED
            LocationServiceResolution.USER_DENIED_DIALOG -> ERROR_CODE_SERVICES_DENIED
            LocationServiceResolution.STILL_DISABLED_AFTER_SETTINGS -> ERROR_CODE_SERVICES_DISABLED
            else -> ""
        }
    }

    fun errorMessageForResolution(resolution: LocationServiceResolution): String {
        return when (resolution) {
            LocationServiceResolution.PERMISSION_DENIED ->
                "Quyền Vị trí đang bị từ chối. Hãy cấp quyền Vị trí để chấm công."
            LocationServiceResolution.USER_DENIED_DIALOG ->
                "Bạn đã từ chối bật Dịch vụ định vị (GPS). Hãy bật Vị trí trên điện thoại để chấm công."
            LocationServiceResolution.STILL_DISABLED_AFTER_SETTINGS ->
                "Dịch vụ định vị (GPS) trên điện thoại vẫn đang tắt. Hãy bật Vị trí trong Cài đặt rồi thử lại."
            else -> ""
        }
    }
}

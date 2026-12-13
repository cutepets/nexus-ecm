package com.petshophanoi.hr.integrity

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.core.content.ContextCompat
import androidx.core.location.LocationManagerCompat
import androidx.core.os.CancellationSignal
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.CancellationTokenSource
import com.petshophanoi.hr.BuildConfig
import com.petshophanoi.hr.MainActivity
import java.util.concurrent.atomic.AtomicBoolean

@CapacitorPlugin(
    name = "DeviceIntegrity",
    permissions = [
        Permission(
            alias = "location",
            strings = [
                Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.ACCESS_COARSE_LOCATION
            ]
        )
    ]
)
class DeviceIntegrityPlugin : Plugin() {

    private val mainHandler = Handler(Looper.getMainLooper())

    @PluginMethod
    fun checkDeviceIntegrity(call: PluginCall) {
        val result = DeviceIntegrityChecker.collectDeviceRootCheck(context)
        val payload = JSObject().apply {
            put("isRooted", result.isRooted)
            put("isEmulator", result.isEmulator)
            put("isTampered", result.isTampered)
            put("signals", JSArray(result.signals))
            put("details", JSArray(result.details))
            put("manufacturer", Build.MANUFACTURER.orEmpty())
            put("model", Build.MODEL.orEmpty())
            put("osVersion", Build.VERSION.RELEASE.orEmpty())
            put("sdkInt", Build.VERSION.SDK_INT)
            put("appVersion", BuildConfig.VERSION_NAME)
            put("appVersionCode", BuildConfig.VERSION_CODE)
        }
        call.resolve(payload)
    }

    @PluginMethod
    fun checkLocationStatus(call: PluginCall) {
        val permissionGranted = hasLocationPermission()
        val locationEnabled = LocationSettingsHelper.isLocationServiceEnabled(context)
        val payload = JSObject().apply {
            put("permissionGranted", permissionGranted)
            put("locationEnabled", locationEnabled)
            put("ready", permissionGranted && locationEnabled)
        }
        call.resolve(payload)
    }

    @PluginMethod
    fun ensureLocationEnabled(call: PluginCall) {
        val requestPermission = call.getBoolean("requestPermission", true) ?: true
        if (!hasLocationPermission()) {
            if (!requestPermission) {
                call.resolve(
                    JSObject().apply {
                        put("enabled", false)
                        put("prompted", false)
                        put("resolution", LocationServiceResolution.PERMISSION_DENIED.wireName)
                        put("message", LocationSettingsHelper.errorMessageForResolution(LocationServiceResolution.PERMISSION_DENIED))
                    }
                )
                return
            }
            requestPermissionForAlias("location", call, "handleEnsureLocationPermissionResult")
            return
        }
        resolveLocationServiceForEnsure(call)
    }

    @PermissionCallback
    private fun handleEnsureLocationPermissionResult(call: PluginCall) {
        if (getPermissionState("location") == PermissionState.GRANTED || hasLocationPermission()) {
            resolveLocationServiceForEnsure(call)
        } else {
            call.resolve(
                JSObject().apply {
                    put("enabled", false)
                    put("prompted", true)
                    put("resolution", LocationServiceResolution.PERMISSION_DENIED.wireName)
                    put("message", LocationSettingsHelper.errorMessageForResolution(LocationServiceResolution.PERMISSION_DENIED))
                }
            )
        }
    }

    private fun resolveLocationServiceForEnsure(call: PluginCall) {
        if (LocationSettingsHelper.isLocationServiceEnabled(context)) {
            call.resolve(
                JSObject().apply {
                    put("enabled", true)
                    put("prompted", false)
                    put("resolution", LocationServiceResolution.ALREADY_ENABLED.wireName)
                }
            )
            return
        }

        val mainActivity = activity as? MainActivity
        if (mainActivity == null) {
            call.resolve(
                JSObject().apply {
                    put("enabled", false)
                    put("prompted", false)
                    put("resolution", LocationServiceResolution.STILL_DISABLED_AFTER_SETTINGS.wireName)
                    put(
                        "message",
                        LocationSettingsHelper.errorMessageForResolution(
                            LocationServiceResolution.STILL_DISABLED_AFTER_SETTINGS
                        )
                    )
                }
            )
            return
        }

        mainActivity.ensureLocationServiceEnabled { outcome ->
            call.resolve(
                JSObject().apply {
                    put("enabled", outcome.isEnabled)
                    put("prompted", outcome != LocationServiceResolution.ALREADY_ENABLED)
                    put("resolution", outcome.wireName)
                    if (!outcome.isEnabled) {
                        put("message", LocationSettingsHelper.errorMessageForResolution(outcome))
                    }
                }
            )
        }
    }

    @PluginMethod
    fun openLocationSettings(call: PluginCall) {
        val mainActivity = activity as? MainActivity
        val opened = mainActivity?.openLocationSettings() ?: try {
            val intent = LocationSettingsHelper.buildLocationSettingsIntent().apply {
                addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            true
        } catch (_: Exception) {
            false
        }
        call.resolve(JSObject().apply { put("opened", opened) })
    }

    @PluginMethod
    fun getVerifiedLocation(call: PluginCall) {
        if (!hasLocationPermission()) {
            requestPermissionForAlias("location", call, "handleLocationPermissionResult")
            return
        }
        ensureServiceThenFetchLocation(call)
    }

    @PermissionCallback
    private fun handleLocationPermissionResult(call: PluginCall) {
        if (getPermissionState("location") == PermissionState.GRANTED || hasLocationPermission()) {
            ensureServiceThenFetchLocation(call)
        } else {
            call.reject(
                LocationSettingsHelper.errorMessageForResolution(LocationServiceResolution.PERMISSION_DENIED),
                LocationSettingsHelper.ERROR_CODE_PERMISSION_DENIED
            )
        }
    }

    private fun ensureServiceThenFetchLocation(call: PluginCall) {
        if (LocationSettingsHelper.isLocationServiceEnabled(context)) {
            fetchVerifiedLocation(call, justEnabledLocation = false)
            return
        }

        val promptEnableLocation = call.getBoolean("promptEnableLocation", true) ?: true
        if (!promptEnableLocation) {
            call.reject(
                LocationSettingsHelper.errorMessageForResolution(
                    LocationServiceResolution.STILL_DISABLED_AFTER_SETTINGS
                ),
                LocationSettingsHelper.ERROR_CODE_SERVICES_DISABLED
            )
            return
        }

        val mainActivity = activity as? MainActivity
        if (mainActivity == null) {
            call.reject(
                LocationSettingsHelper.errorMessageForResolution(
                    LocationServiceResolution.STILL_DISABLED_AFTER_SETTINGS
                ),
                LocationSettingsHelper.ERROR_CODE_SERVICES_DISABLED
            )
            return
        }

        mainActivity.ensureLocationServiceEnabled { outcome ->
            if (outcome.isEnabled) {
                fetchVerifiedLocation(call, justEnabledLocation = true)
            } else {
                call.reject(
                    LocationSettingsHelper.errorMessageForResolution(outcome),
                    LocationSettingsHelper.errorCodeForResolution(outcome)
                )
            }
        }
    }

    private fun hasLocationPermission(): Boolean {
        val fine = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED
        val coarse = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED
        return fine || coarse
    }

    @SuppressLint("MissingPermission")
    private fun fetchVerifiedLocation(call: PluginCall, justEnabledLocation: Boolean) {
        val locationManager = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
        if (locationManager == null) {
            call.reject("Thiết bị không hỗ trợ dịch vụ định vị.", "LOCATION_UNAVAILABLE")
            return
        }

        val forceFresh = (call.getBoolean("forceFresh", false) ?: false) || justEnabledLocation
        val defaultTimeout = if (justEnabledLocation) 12_000 else 8_000
        val timeoutMs = (call.getInt("timeoutMs", defaultTimeout) ?: defaultTimeout)
            .coerceIn(2_000, 15_000)
            .toLong()
        val rootCheck = DeviceIntegrityChecker.collectDeviceRootCheck(context)

        if (!forceFresh) {
            val recent = findBestRecentLocation(locationManager, maxAgeMs = 120_000L)
            if (recent != null) {
                call.resolve(buildLocationPayload(recent, rootCheck))
                return
            }
        }

        // Prefer Google Play Services FusedLocationProviderClient first (fastest fix right after
        // enabling Location via SettingsClient dialog) with seamless fallback to LocationManagerCompat.
        val settled = AtomicBoolean(false)
        val gmsCancellation = CancellationTokenSource()
        val legacyCancellation = CancellationSignal()

        val timeoutRunnable = Runnable {
            if (!settled.compareAndSet(false, true)) return@Runnable
            gmsCancellation.cancel()
            legacyCancellation.cancel()
            val fallback = findBestRecentLocation(locationManager, maxAgeMs = 300_000L)
            if (fallback != null) {
                call.resolve(buildLocationPayload(fallback, rootCheck))
            } else if (!LocationSettingsHelper.isLocationServiceEnabled(context)) {
                call.reject(
                    LocationSettingsHelper.errorMessageForResolution(
                        LocationServiceResolution.STILL_DISABLED_AFTER_SETTINGS
                    ),
                    LocationSettingsHelper.ERROR_CODE_SERVICES_DISABLED
                )
            } else {
                call.reject("Hết thời gian định vị GPS. Hãy thử lại ở nơi thoáng hơn.", "TIMEOUT")
            }
        }
        mainHandler.postDelayed(timeoutRunnable, timeoutMs)

        fun fallbackToLocationManager() {
            if (settled.get()) return
            val provider = resolveBestProvider(locationManager)
            if (provider == null) {
                if (!settled.compareAndSet(false, true)) return
                mainHandler.removeCallbacks(timeoutRunnable)
                val fallback = findBestRecentLocation(locationManager, maxAgeMs = 300_000L)
                if (fallback != null) {
                    call.resolve(buildLocationPayload(fallback, rootCheck))
                } else {
                    call.reject(
                        LocationSettingsHelper.errorMessageForResolution(
                            LocationServiceResolution.STILL_DISABLED_AFTER_SETTINGS
                        ),
                        LocationSettingsHelper.ERROR_CODE_SERVICES_DISABLED
                    )
                }
                return
            }

            try {
                LocationManagerCompat.getCurrentLocation(
                    locationManager,
                    provider,
                    legacyCancellation,
                    ContextCompat.getMainExecutor(context)
                ) { location ->
                    if (!settled.compareAndSet(false, true)) return@getCurrentLocation
                    mainHandler.removeCallbacks(timeoutRunnable)
                    val resolved = location ?: findBestRecentLocation(locationManager, maxAgeMs = 300_000L)
                    if (resolved != null) {
                        call.resolve(buildLocationPayload(resolved, rootCheck))
                    } else {
                        call.reject(
                            "Không lấy được vị trí GPS. Hãy bật Dịch vụ định vị và thử lại.",
                            "LOCATION_UNAVAILABLE"
                        )
                    }
                }
            } catch (ex: Exception) {
                if (settled.compareAndSet(false, true)) {
                    mainHandler.removeCallbacks(timeoutRunnable)
                    call.reject(ex.message ?: "Không thể lấy vị trí GPS.", "LOCATION_ERROR")
                }
            }
        }

        try {
            val fusedClient = LocationServices.getFusedLocationProviderClient(context)
            fusedClient.getCurrentLocation(Priority.PRIORITY_HIGH_ACCURACY, gmsCancellation.token)
                .addOnSuccessListener { location ->
                    if (location != null) {
                        if (settled.compareAndSet(false, true)) {
                            mainHandler.removeCallbacks(timeoutRunnable)
                            call.resolve(buildLocationPayload(location, rootCheck))
                        }
                    } else {
                        fallbackToLocationManager()
                    }
                }
                .addOnFailureListener {
                    fallbackToLocationManager()
                }
        } catch (_: Exception) {
            fallbackToLocationManager()
        }
    }

    private fun resolveBestProvider(locationManager: LocationManager): String? {
        val candidates = ArrayList<String>(3)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            candidates.add(LocationManager.FUSED_PROVIDER)
        }
        candidates.add(LocationManager.GPS_PROVIDER)
        candidates.add(LocationManager.NETWORK_PROVIDER)
        return candidates.firstOrNull { provider ->
            try {
                locationManager.isProviderEnabled(provider)
            } catch (_: Exception) {
                false
            }
        }
    }

    @SuppressLint("MissingPermission")
    private fun findBestRecentLocation(locationManager: LocationManager, maxAgeMs: Long): Location? {
        val now = System.currentTimeMillis()
        val providers = try {
            locationManager.getProviders(true)
        } catch (_: Exception) {
            emptyList()
        }

        var best: Location? = null
        for (provider in providers) {
            val candidate = try {
                locationManager.getLastKnownLocation(provider)
            } catch (_: Exception) {
                null
            } ?: continue

            val ageMs = now - candidate.time
            if (ageMs < 0 || ageMs > maxAgeMs) continue
            if (best == null || candidate.accuracy < best.accuracy) {
                best = candidate
            }
        }
        return best
    }

    private fun buildLocationPayload(location: Location, rootCheck: RootCheckResult): JSObject {
        val isMock = DeviceIntegrityChecker.isLocationMock(location)
        return JSObject().apply {
            put("lat", location.latitude)
            put("lng", location.longitude)
            put("accuracyMeters", location.accuracy.toDouble())
            put("timestamp", if (location.time > 0) location.time else System.currentTimeMillis())
            put("elapsedRealtimeNanos", location.elapsedRealtimeNanos)
            put("provider", location.provider ?: "unknown")
            put("isMock", isMock)
            put("isRooted", rootCheck.isRooted)
            put("isEmulator", rootCheck.isEmulator)
            put("isTampered", rootCheck.isTampered)
            put("rootSignals", JSArray(rootCheck.signals))
        }
    }
}

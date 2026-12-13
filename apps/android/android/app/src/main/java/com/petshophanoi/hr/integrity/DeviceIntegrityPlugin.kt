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
import com.petshophanoi.hr.BuildConfig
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
    fun getVerifiedLocation(call: PluginCall) {
        if (!hasLocationPermission()) {
            requestPermissionForAlias("location", call, "handleLocationPermissionResult")
            return
        }
        fetchVerifiedLocation(call)
    }

    @PermissionCallback
    private fun handleLocationPermissionResult(call: PluginCall) {
        if (getPermissionState("location") == PermissionState.GRANTED || hasLocationPermission()) {
            fetchVerifiedLocation(call)
        } else {
            call.reject("Quyền Vị trí đang bị từ chối. Hãy cấp quyền Vị trí để chấm công.", "PERMISSION_DENIED")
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
    private fun fetchVerifiedLocation(call: PluginCall) {
        val locationManager = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
        if (locationManager == null) {
            call.reject("Thiết bị không hỗ trợ dịch vụ định vị.", "LOCATION_UNAVAILABLE")
            return
        }

        val forceFresh = call.getBoolean("forceFresh", false) ?: false
        val timeoutMs = (call.getInt("timeoutMs", 8000) ?: 8000).coerceIn(2000, 15000).toLong()
        val rootCheck = DeviceIntegrityChecker.collectDeviceRootCheck(context)

        if (!forceFresh) {
            val recent = findBestRecentLocation(locationManager, maxAgeMs = 120_000L)
            if (recent != null) {
                call.resolve(buildLocationPayload(recent, rootCheck))
                return
            }
        }

        val provider = resolveBestProvider(locationManager)
        if (provider == null) {
            val fallback = findBestRecentLocation(locationManager, maxAgeMs = 300_000L)
            if (fallback != null) {
                call.resolve(buildLocationPayload(fallback, rootCheck))
            } else {
                call.reject("Vui lòng bật Dịch vụ định vị (GPS) trên điện thoại và thử lại.", "GPS_DISABLED")
            }
            return
        }

        val settled = AtomicBoolean(false)
        val cancellationSignal = CancellationSignal()

        val timeoutRunnable = Runnable {
            if (!settled.compareAndSet(false, true)) return@Runnable
            cancellationSignal.cancel()
            val fallback = findBestRecentLocation(locationManager, maxAgeMs = 300_000L)
            if (fallback != null) {
                call.resolve(buildLocationPayload(fallback, rootCheck))
            } else {
                call.reject("Hết thời gian định vị GPS. Hãy thử lại ở nơi thoáng hơn.", "TIMEOUT")
            }
        }
        mainHandler.postDelayed(timeoutRunnable, timeoutMs)

        try {
            LocationManagerCompat.getCurrentLocation(
                locationManager,
                provider,
                cancellationSignal,
                ContextCompat.getMainExecutor(context)
            ) { location ->
                if (!settled.compareAndSet(false, true)) return@getCurrentLocation
                mainHandler.removeCallbacks(timeoutRunnable)
                val resolved = location ?: findBestRecentLocation(locationManager, maxAgeMs = 300_000L)
                if (resolved != null) {
                    call.resolve(buildLocationPayload(resolved, rootCheck))
                } else {
                    call.reject("Không lấy được vị trí GPS. Hãy bật GPS và thử lại.", "LOCATION_UNAVAILABLE")
                }
            }
        } catch (ex: Exception) {
            if (settled.compareAndSet(false, true)) {
                mainHandler.removeCallbacks(timeoutRunnable)
                call.reject(ex.message ?: "Không thể lấy vị trí GPS.", "LOCATION_ERROR")
            }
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

package com.petshophanoi.hr.integrity

import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.os.Build
import java.io.File

data class RootSignalsInput(
    val suBinaryPathsFound: List<String> = emptyList(),
    val magiskOrKernelSuIndicators: List<String> = emptyList(),
    val buildTags: String? = null,
    val roDebuggable: String? = null,
    val roSecure: String? = null,
    val isEmulator: Boolean = false
)

data class RootCheckResult(
    val isRooted: Boolean,
    val isEmulator: Boolean,
    val isTampered: Boolean,
    val signals: List<String>,
    val details: List<String>
)

data class DeviceFingerprintInput(
    val fingerprint: String = "",
    val model: String = "",
    val manufacturer: String = "",
    val brand: String = "",
    val device: String = "",
    val product: String = "",
    val hardware: String = ""
)

/**
 * Pure-JVM testable security heuristics for Anti-Fake GPS (mock location) and
 * Root / Tamper / Emulator detection.
 */
object DeviceIntegrityChecker {

    private val SU_BINARY_PATHS = listOf(
        "/system/bin/su",
        "/system/xbin/su",
        "/sbin/su",
        "/system/sd/xbin/su",
        "/system/bin/failsafe/su",
        "/data/local/su",
        "/data/local/bin/su",
        "/data/local/xbin/su",
        "/su/bin/su",
        "/magisk/.core/bin/su"
    )

    private val MAGISK_KSU_PATHS = listOf(
        "/sbin/.magisk",
        "/data/adb/magisk",
        "/data/adb/ksu",
        "/data/adb/modules",
        "/cache/.disable_magisk",
        "/dev/.magisk.unblock",
        "/system/bin/magisk"
    )

    private val ROOT_MANAGEMENT_PACKAGES = listOf(
        "com.topjohnwu.magisk",
        "io.github.vvb2060.magisk",
        "me.weishu.kernelsu",
        "me.bmax.apatch",
        "eu.chainfire.supersu",
        "com.noshufou.android.su",
        "com.koushikdutta.superuser",
        "com.zachspong.temprootremovejb",
        "com.ramdroid.appquarantine"
    )

    /**
     * Pure-JVM decision rule for Android Mock Location across API levels:
     * - API 31+ (Android 12+): uses Location.isMock()
     * - API < 31: uses deprecated Location.isFromMockProvider()
     * - Also respects mock flags in Location extras as defense in depth.
     */
    fun evaluateMockLocation(
        sdkInt: Int,
        isMockApi31: Boolean,
        isFromMockProviderLegacy: Boolean,
        extrasMockFlag: Boolean = false
    ): Boolean {
        val osFlag = if (sdkInt >= 31) isMockApi31 else isFromMockProviderLegacy
        return osFlag || extrasMockFlag
    }

    fun isLocationMock(location: Location, sdkInt: Int = Build.VERSION.SDK_INT): Boolean {
        val api31Mock = if (sdkInt >= Build.VERSION_CODES.S) {
            location.isMock
        } else {
            false
        }
        @Suppress("DEPRECATION")
        val legacyMock = if (sdkInt < Build.VERSION_CODES.S) {
            location.isFromMockProvider
        } else {
            false
        }
        val extrasMock = location.extras?.getBoolean("mockLocation", false) == true
        return evaluateMockLocation(
            sdkInt = sdkInt,
            isMockApi31 = api31Mock,
            isFromMockProviderLegacy = legacyMock,
            extrasMockFlag = extrasMock
        )
    }

    fun detectEmulator(input: DeviceFingerprintInput): Boolean {
        val fingerprint = input.fingerprint.lowercase()
        val model = input.model.lowercase()
        val manufacturer = input.manufacturer.lowercase()
        val brand = input.brand.lowercase()
        val device = input.device.lowercase()
        val product = input.product.lowercase()
        val hardware = input.hardware.lowercase()

        return fingerprint.startsWith("generic") ||
            fingerprint.startsWith("unknown") ||
            fingerprint.contains("emulator") ||
            fingerprint.contains("test-keys") && product.contains("sdk") ||
            model.contains("google_sdk") ||
            model.contains("emulator") ||
            model.contains("android sdk built for x86") ||
            manufacturer.contains("genymotion") ||
            manufacturer.contains("bluestacks") ||
            manufacturer.contains("nox") ||
            (brand.startsWith("generic") && device.startsWith("generic")) ||
            product == "google_sdk" ||
            product.contains("sdk_gphone") ||
            product.contains("vbox86p") ||
            hardware.contains("goldfish") ||
            hardware.contains("ranchu") ||
            hardware.contains("vbox86")
    }

    fun evaluateRootSignals(input: RootSignalsInput): RootCheckResult {
        val signals = LinkedHashSet<String>()
        val details = ArrayList<String>()

        if (input.suBinaryPathsFound.isNotEmpty()) {
            signals.add("su_binary")
            details.add("su:${input.suBinaryPathsFound.first()}")
        }
        if (input.magiskOrKernelSuIndicators.isNotEmpty()) {
            signals.add("magisk_or_kernelsu")
            details.add("root_mgr:${input.magiskOrKernelSuIndicators.first()}")
        }
        if (input.buildTags?.contains("test-keys", ignoreCase = true) == true) {
            signals.add("test_keys")
            details.add("build_tags:test-keys")
        }
        if (input.roDebuggable?.trim() == "1") {
            signals.add("ro_debuggable")
            details.add("ro.debuggable=1")
        }
        if (input.roSecure?.trim() == "0") {
            signals.add("ro_secure_0")
            details.add("ro.secure=0")
        }

        val isRooted = signals.isNotEmpty()
        if (input.isEmulator) {
            signals.add("emulator")
            details.add("device:emulator")
        }

        return RootCheckResult(
            isRooted = isRooted,
            isEmulator = input.isEmulator,
            isTampered = isRooted || input.isEmulator,
            signals = signals.toList(),
            details = details
        )
    }

    fun collectDeviceRootCheck(context: Context): RootCheckResult {
        val suPaths = SU_BINARY_PATHS.filter { path -> safeFileExists(path) }
        val magiskPaths = MAGISK_KSU_PATHS.filter { path -> safeFileExists(path) }
        val installedRootPackages = ROOT_MANAGEMENT_PACKAGES.filter { pkg -> isPackageInstalled(context, pkg) }

        val emulator = detectEmulator(
            DeviceFingerprintInput(
                fingerprint = Build.FINGERPRINT.orEmpty(),
                model = Build.MODEL.orEmpty(),
                manufacturer = Build.MANUFACTURER.orEmpty(),
                brand = Build.BRAND.orEmpty(),
                device = Build.DEVICE.orEmpty(),
                product = Build.PRODUCT.orEmpty(),
                hardware = Build.HARDWARE.orEmpty()
            )
        )

        return evaluateRootSignals(
            RootSignalsInput(
                suBinaryPathsFound = suPaths,
                magiskOrKernelSuIndicators = magiskPaths + installedRootPackages,
                buildTags = Build.TAGS,
                roDebuggable = readSystemProperty("ro.debuggable"),
                roSecure = readSystemProperty("ro.secure"),
                isEmulator = emulator
            )
        )
    }

    private fun safeFileExists(path: String): Boolean {
        return try {
            File(path).exists()
        } catch (_: SecurityException) {
            false
        } catch (_: Exception) {
            false
        }
    }

    private fun isPackageInstalled(context: Context, packageName: String): Boolean {
        return try {
            val pm = context.packageManager
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                pm.getPackageInfo(packageName, 0)
            }
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun readSystemProperty(key: String): String? {
        return try {
            val sysProps = Class.forName("android.os.SystemProperties")
            val getMethod = sysProps.getMethod("get", String::class.java)
            (getMethod.invoke(null, key) as? String)?.trim()?.takeIf { it.isNotEmpty() }
        } catch (_: Exception) {
            null
        }
    }
}

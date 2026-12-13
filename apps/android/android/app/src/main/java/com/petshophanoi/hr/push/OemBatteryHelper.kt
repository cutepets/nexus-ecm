package com.petshophanoi.hr.push

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings

enum class OemVendor {
    XIAOMI,
    OPPO_REALME,
    VIVO,
    SAMSUNG,
    OTHER
}

data class OemIntentTarget(
    val packageName: String,
    val className: String
)

data class OemBatteryGuidance(
    val vendor: OemVendor,
    val title: String,
    val steps: List<String>,
    val hasDedicatedAutostartScreen: Boolean,
    val intentTargets: List<OemIntentTarget>
)

/**
 * Pure-JVM vendor detection + OEM Autostart / Battery Optimization deep links
 * for Xiaomi (MIUI/HyperOS), Oppo/Realme (ColorOS), Vivo (OriginOS/FuntouchOS),
 * Samsung (OneUI), and standard Android Doze whitelist.
 */
object OemBatteryHelper {

    fun detectVendor(manufacturer: String?): OemVendor {
        val m = manufacturer?.trim()?.lowercase().orEmpty()
        return when {
            m.contains("xiaomi") || m.contains("redmi") || m.contains("poco") -> OemVendor.XIAOMI
            m.contains("oppo") || m.contains("realme") || m.contains("oneplus") -> OemVendor.OPPO_REALME
            m.contains("vivo") || m.contains("iqoo") -> OemVendor.VIVO
            m.contains("samsung") -> OemVendor.SAMSUNG
            else -> OemVendor.OTHER
        }
    }

    fun guidanceFor(manufacturer: String?): OemBatteryGuidance {
        return when (detectVendor(manufacturer)) {
            OemVendor.XIAOMI -> OemBatteryGuidance(
                vendor = OemVendor.XIAOMI,
                title = "Tối ưu cho Xiaomi / Redmi / POCO (MIUI & HyperOS)",
                steps = listOf(
                    "Bật Tự khởi chạy (Autostart) cho Cutepets HR.",
                    "Vào Thông tin ứng dụng → Tiết kiệm pin → chọn Không hạn chế (No restrictions).",
                    "Bấm \"Gửi thử sau 5 giây\" rồi tắt màn hình để kiểm tra chuông báo."
                ),
                hasDedicatedAutostartScreen = true,
                intentTargets = listOf(
                    OemIntentTarget(
                        "com.miui.securitycenter",
                        "com.miui.permcenter.autostart.AutoStartManagementActivity"
                    ),
                    OemIntentTarget(
                        "com.miui.powerkeeper",
                        "com.miui.powerkeeper.ui.HiddenAppsConfigActivity"
                    )
                )
            )
            OemVendor.OPPO_REALME -> OemBatteryGuidance(
                vendor = OemVendor.OPPO_REALME,
                title = "Tối ưu cho Oppo / Realme / OnePlus (ColorOS)",
                steps = listOf(
                    "Bật Cho phép khởi chạy nền / Tự khởi chạy cho Cutepets HR.",
                    "Vào Sử dụng pin → bật Cho phép hoạt động nền & Cho phép tự khởi chạy.",
                    "Bấm \"Gửi thử sau 5 giây\" rồi khóa màn hình để kiểm tra."
                ),
                hasDedicatedAutostartScreen = true,
                intentTargets = listOf(
                    OemIntentTarget(
                        "com.coloros.safecenter",
                        "com.coloros.safecenter.permission.startup.StartupAppListActivity"
                    ),
                    OemIntentTarget(
                        "com.coloros.safecenter",
                        "com.coloros.safecenter.startupapp.StartupAppListActivity"
                    ),
                    OemIntentTarget(
                        "com.oplus.battery",
                        "com.oplus.powermanager.fuelgaue.PowerUsageModelActivity"
                    ),
                    OemIntentTarget(
                        "com.oppo.safe",
                        "com.oppo.safe.permission.startup.StartupAppListActivity"
                    )
                )
            )
            OemVendor.VIVO -> OemBatteryGuidance(
                vendor = OemVendor.VIVO,
                title = "Tối ưu cho Vivo / iQOO",
                steps = listOf(
                    "Bật Tự khởi chạy (Autostart) và Cho phép chạy nền với mức tiêu thụ cao cho Cutepets HR.",
                    "Tắt giới hạn pin nền để không bị trễ nhắc chấm công.",
                    "Bấm \"Gửi thử sau 5 giây\" rồi tắt màn hình để kiểm tra."
                ),
                hasDedicatedAutostartScreen = true,
                intentTargets = listOf(
                    OemIntentTarget(
                        "com.vivo.permissionmanager",
                        "com.vivo.permissionmanager.activity.BgStartUpManagerActivity"
                    ),
                    OemIntentTarget(
                        "com.iqoo.secure",
                        "com.iqoo.secure.ui.phoneoptimize.BgStartUpManager"
                    ),
                    OemIntentTarget(
                        "com.iqoo.secure",
                        "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity"
                    )
                )
            )
            OemVendor.SAMSUNG -> OemBatteryGuidance(
                vendor = OemVendor.SAMSUNG,
                title = "Tối ưu cho Samsung (OneUI)",
                steps = listOf(
                    "Vào Thông tin ứng dụng → Pin → chọn Không hạn chế (Unrestricted).",
                    "Vào Chăm sóc thiết bị → Pin → Giới hạn sử dụng nền → bỏ Cutepets HR khỏi danh sách Ứng dụng ngủ sâu.",
                    "Bấm \"Gửi thử sau 5 giây\" rồi tắt màn hình để kiểm tra."
                ),
                hasDedicatedAutostartScreen = true,
                intentTargets = listOf(
                    OemIntentTarget(
                        "com.samsung.android.lool",
                        "com.samsung.android.sm.battery.ui.BatteryActivity"
                    ),
                    OemIntentTarget(
                        "com.samsung.android.lool",
                        "com.samsung.android.sm.ui.battery.BatteryActivity"
                    )
                )
            )
            OemVendor.OTHER -> OemBatteryGuidance(
                vendor = OemVendor.OTHER,
                title = "Đảm bảo nhận thông báo khi tắt màn hình",
                steps = listOf(
                    "Cho phép ứng dụng hiển thị thông báo.",
                    "Chọn Không tối ưu hóa pin (Không hạn chế) để nhận nhắc chấm công tức thì.",
                    "Bấm \"Gửi thử sau 5 giây\" rồi tắt màn hình để kiểm tra."
                ),
                hasDedicatedAutostartScreen = false,
                intentTargets = emptyList()
            )
        }
    }

    fun isBatteryOptimizationIgnored(context: Context): Boolean {
        val powerManager = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
            ?: return true
        return powerManager.isIgnoringBatteryOptimizations(context.packageName)
    }

    fun openBatteryOptimizationSettings(context: Context): Boolean {
        val directIntent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
            data = Uri.parse("package:${context.packageName}")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        if (tryStartActivity(context, directIntent)) {
            return true
        }

        val listIntent = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        if (tryStartActivity(context, listIntent)) {
            return true
        }

        return openAppDetailsSettings(context)
    }

    fun openOemAutostartSettings(context: Context): Pair<Boolean, String> {
        val guidance = guidanceFor(Build.MANUFACTURER)
        for (target in guidance.intentTargets) {
            val intent = Intent().apply {
                component = ComponentName(target.packageName, target.className)
                putExtra("package_name", context.packageName)
                putExtra("package_label", "Cutepets HR")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            if (tryStartActivity(context, intent)) {
                return Pair(true, "${target.packageName}/${target.className}")
            }
        }
        val openedFallback = openAppDetailsSettings(context)
        return Pair(openedFallback, "app_details_fallback")
    }

    fun openAppNotificationSettings(context: Context): Boolean {
        val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
        } else {
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                data = Uri.fromParts("package", context.packageName, null)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
        }
        return tryStartActivity(context, intent) || openAppDetailsSettings(context)
    }

    fun openAppDetailsSettings(context: Context): Boolean {
        val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
            data = Uri.fromParts("package", context.packageName, null)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        return tryStartActivity(context, intent)
    }

    private fun tryStartActivity(context: Context, intent: Intent): Boolean {
        return try {
            val resolved = intent.resolveActivity(context.packageManager)
            if (resolved == null) return false
            context.startActivity(intent)
            true
        } catch (_: Exception) {
            false
        }
    }
}

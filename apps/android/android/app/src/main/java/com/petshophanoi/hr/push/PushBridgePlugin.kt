package com.petshophanoi.hr.push

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import java.lang.ref.WeakReference

@CapacitorPlugin(
    name = "PushBridge",
    permissions = [
        Permission(
            alias = "notifications",
            strings = [Manifest.permission.POST_NOTIFICATIONS]
        )
    ]
)
class PushBridgePlugin : Plugin() {

    override fun load() {
        super.load()
        activeInstance = WeakReference(this)
        NotificationChannelRegistry.ensureChannelsCreated(context)
    }

    override fun handleOnDestroy() {
        if (activeInstance?.get() === this) {
            activeInstance = null
        }
        super.handleOnDestroy()
    }

    @PluginMethod
    fun getPushStatus(call: PluginCall) {
        NotificationChannelRegistry.ensureChannelsCreated(context)
        val manufacturer = Build.MANUFACTURER.orEmpty()
        val guidance = OemBatteryHelper.guidanceFor(manufacturer)
        val fcmConfigured = FcmSafeRuntime.isFirebaseConfigured(context)
        val notificationsGranted = hasNotificationPermission()
        val batteryIgnored = OemBatteryHelper.isBatteryOptimizationIgnored(context)

        val channelsArray = JSArray()
        for (spec in NotificationChannelRegistry.SPECS) {
            channelsArray.put(
                JSObject().apply {
                    put("id", spec.id)
                    put("name", spec.name)
                    put("importance", spec.importanceLevel)
                }
            )
        }

        val buildResponse = { token: String? ->
            JSObject().apply {
                put("fcmConfigured", fcmConfigured)
                put("token", token)
                put("notificationsGranted", notificationsGranted)
                put("batteryOptimizationIgnored", batteryIgnored)
                put("sdkInt", Build.VERSION.SDK_INT)
                put("manufacturer", manufacturer)
                put("model", Build.MODEL.orEmpty())
                put("osVersion", Build.VERSION.RELEASE.orEmpty())
                put("oemVendor", guidance.vendor.name)
                put("oemTitle", guidance.title)
                put("oemSteps", JSArray(guidance.steps))
                put("hasOemAutostartScreen", guidance.hasDedicatedAutostartScreen)
                put("channels", channelsArray)
            }
        }

        if (!fcmConfigured) {
            call.resolve(buildResponse(null))
            return
        }

        FcmSafeRuntime.fetchTokenSafely(context) { _, token ->
            call.resolve(buildResponse(token))
        }
    }

    @PluginMethod
    fun requestNotificationPermission(call: PluginCall) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || hasNotificationPermission()) {
            call.resolve(JSObject().apply { put("granted", true) })
            return
        }
        requestPermissionForAlias("notifications", call, "handleNotificationPermissionResult")
    }

    @PermissionCallback
    private fun handleNotificationPermissionResult(call: PluginCall) {
        val granted = getPermissionState("notifications") == PermissionState.GRANTED || hasNotificationPermission()
        call.resolve(JSObject().apply { put("granted", granted) })
    }

    @PluginMethod
    fun getFcmToken(call: PluginCall) {
        FcmSafeRuntime.fetchTokenSafely(context) { configured, token ->
            call.resolve(
                JSObject().apply {
                    put("configured", configured)
                    put("token", token)
                }
            )
        }
    }

    @PluginMethod
    fun deleteFcmToken(call: PluginCall) {
        FcmSafeRuntime.deleteTokenSafely(context) { deleted ->
            call.resolve(JSObject().apply { put("deleted", deleted) })
        }
    }

    @PluginMethod
    fun openBatteryOptimizationSettings(call: PluginCall) {
        val opened = OemBatteryHelper.openBatteryOptimizationSettings(context)
        call.resolve(JSObject().apply { put("opened", opened) })
    }

    @PluginMethod
    fun openOemAutostartSettings(call: PluginCall) {
        val (opened, target) = OemBatteryHelper.openOemAutostartSettings(context)
        call.resolve(
            JSObject().apply {
                put("opened", opened)
                put("target", target)
            }
        )
    }

    @PluginMethod
    fun openAppNotificationSettings(call: PluginCall) {
        val opened = OemBatteryHelper.openAppNotificationSettings(context)
        call.resolve(JSObject().apply { put("opened", opened) })
    }

    @PluginMethod
    fun scheduleLocalTestNotification(call: PluginCall) {
        val delaySeconds = (call.getInt("delaySeconds", 5) ?: 5).coerceIn(0, 30)
        val title = call.getString("title") ?: "Kiểm tra thông báo Cutepets HR"
        val body = call.getString("body")
            ?: "Chuông và thông báo khóa màn hình đã hoạt động ổn định."
        val channelId = NotificationChannelRegistry.resolveChannelId(
            call.getString("channelId"),
            "PUSH_TEST"
        )
        val actionUrl = call.getString("actionUrl") ?: "/dashboard/thong-bao"

        LocalNotificationHelper.scheduleDelayedTest(
            context = context,
            delaySeconds = delaySeconds,
            title = title,
            body = body,
            channelId = channelId,
            actionUrl = actionUrl
        )

        call.resolve(
            JSObject().apply {
                put("scheduled", true)
                put("delaySeconds", delaySeconds)
            }
        )
    }

    private fun hasNotificationPermission(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true
        return ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED
    }

    private fun emitTokenRefresh(token: String) {
        notifyListeners(
            "fcmTokenRefresh",
            JSObject().apply {
                put("token", token)
                put("manufacturer", Build.MANUFACTURER.orEmpty())
                put("model", Build.MODEL.orEmpty())
                put("osVersion", Build.VERSION.RELEASE.orEmpty())
            }
        )
    }

    companion object {
        @Volatile
        private var activeInstance: WeakReference<PushBridgePlugin>? = null

        fun notifyTokenRefresh(token: String) {
            activeInstance?.get()?.emitTokenRefresh(token)
        }
    }
}

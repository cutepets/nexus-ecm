package com.petshophanoi.hr.push

import android.app.Notification
import android.app.NotificationManager
import com.petshophanoi.hr.NexusActivityController
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PushChannelAndOemTest {

    @Test
    fun `NotificationChannelRegistry defines 4 channels with exact importance and privacy`() {
        assertEquals(4, NotificationChannelRegistry.SPECS.size)

        val attendance = NotificationChannelRegistry.specForId(NotificationChannelRegistry.CHANNEL_ATTENDANCE_URGENT)
        assertEquals("HIGH", attendance.importanceLevel)
        assertEquals(NotificationManager.IMPORTANCE_HIGH, attendance.androidImportance)

        val approvals = NotificationChannelRegistry.specForId(NotificationChannelRegistry.CHANNEL_APPROVALS)
        assertEquals("HIGH", approvals.importanceLevel)
        assertEquals(NotificationManager.IMPORTANCE_HIGH, approvals.androidImportance)

        val payroll = NotificationChannelRegistry.specForId(NotificationChannelRegistry.CHANNEL_PAYROLL)
        assertEquals("DEFAULT", payroll.importanceLevel)
        assertEquals(Notification.VISIBILITY_PRIVATE, payroll.lockscreenVisibility)

        val general = NotificationChannelRegistry.specForId(NotificationChannelRegistry.CHANNEL_GENERAL)
        assertEquals("DEFAULT", general.importanceLevel)
    }

    @Test
    fun `resolveChannelId maps event types to matching channels`() {
        assertEquals(
            NotificationChannelRegistry.CHANNEL_ATTENDANCE_URGENT,
            NotificationChannelRegistry.resolveChannelId(null, "ATTENDANCE_CHECKOUT_REMINDER")
        )
        assertEquals(
            NotificationChannelRegistry.CHANNEL_APPROVALS,
            NotificationChannelRegistry.resolveChannelId(null, "LEAVE_APPROVED")
        )
        assertEquals(
            NotificationChannelRegistry.CHANNEL_PAYROLL,
            NotificationChannelRegistry.resolveChannelId(null, "PAYSLIP_PUBLISHED")
        )
        assertEquals(
            NotificationChannelRegistry.CHANNEL_GENERAL,
            NotificationChannelRegistry.resolveChannelId(null, "SYSTEM_NOTICE")
        )
    }

    @Test
    fun `OemBatteryHelper detects Xiaomi, Oppo-Realme, Vivo, Samsung, and generic vendors`() {
        assertEquals(OemVendor.XIAOMI, OemBatteryHelper.detectVendor("Xiaomi"))
        assertEquals(OemVendor.XIAOMI, OemBatteryHelper.detectVendor("Redmi"))
        assertEquals(OemVendor.OPPO_REALME, OemBatteryHelper.detectVendor("OPPO"))
        assertEquals(OemVendor.OPPO_REALME, OemBatteryHelper.detectVendor("realme"))
        assertEquals(OemVendor.VIVO, OemBatteryHelper.detectVendor("vivo"))
        assertEquals(OemVendor.SAMSUNG, OemBatteryHelper.detectVendor("samsung"))
        assertEquals(OemVendor.OTHER, OemBatteryHelper.detectVendor("Google"))

        val xiaomiGuide = OemBatteryHelper.guidanceFor("Xiaomi")
        assertTrue(xiaomiGuide.hasDedicatedAutostartScreen)
        assertTrue(xiaomiGuide.intentTargets.any { it.packageName == "com.miui.securitycenter" })

        val otherGuide = OemBatteryHelper.guidanceFor("Google")
        assertFalse(otherGuide.hasDedicatedAutostartScreen)
    }

    @Test
    fun `NotificationOnboardingController advances cleanly and does not loop on skip`() {
        val controller = NotificationOnboardingController()
        val initialXiaomi = PushPermissionSnapshot(
            postNotificationsGranted = false,
            batteryOptimizationIgnored = false,
            oemAutostartAcknowledged = false,
            sdkInt = 34,
            oemVendor = OemVendor.XIAOMI
        )

        assertEquals(PushOnboardingStep.POST_NOTIFICATIONS, controller.onLoginSucceeded(initialXiaomi))

        // After granting notifications, advances to battery optimization.
        val afterNotif = initialXiaomi.copy(postNotificationsGranted = true)
        assertEquals(
            PushOnboardingStep.BATTERY_OPTIMIZATION,
            controller.onPostNotificationsResult(true, afterNotif)
        )

        // After battery optimization granted, advances to OEM autostart on Xiaomi.
        controller.onUserTappedGrant(PushOnboardingStep.BATTERY_OPTIMIZATION)
        val afterBattery = afterNotif.copy(batteryOptimizationIgnored = true)
        assertEquals(
            PushOnboardingStep.OEM_AUTOSTART,
            controller.onResume(afterBattery, isLoggedIn = true, isFirstLaunchAfterInstall = false)
        )

        // If user skips OEM step, stops prompting in this session (no infinite loop).
        controller.onUserTappedSkip(PushOnboardingStep.OEM_AUTOSTART)
        assertNull(controller.onResume(afterBattery, isLoggedIn = true, isFirstLaunchAfterInstall = false))
    }

    @Test
    fun `NotificationOnboardingController skips POST_NOTIFICATIONS on Android 12 and below`() {
        val snapshotApi31 = PushPermissionSnapshot(
            postNotificationsGranted = false,
            batteryOptimizationIgnored = false,
            oemAutostartAcknowledged = false,
            sdkInt = 31,
            oemVendor = OemVendor.OTHER
        )

        assertEquals(listOf(PushOnboardingStep.BATTERY_OPTIMIZATION), snapshotApi31.requiredSteps())
    }

    @Test
    fun `normalizeTargetPath accepts relative and trusted-origin FCM deep links while rejecting untrusted URLs`() {
        val origin = "https://hr.petshophanoi.com"
        assertEquals(
            "/dashboard/cham-cong",
            NexusActivityController.normalizeTargetPath("/dashboard/cham-cong", origin)
        )
        assertEquals(
            "/dashboard/phe-duyet?leaveId=123",
            NexusActivityController.normalizeTargetPath(
                "https://hr.petshophanoi.com/dashboard/phe-duyet?leaveId=123",
                origin
            )
        )
        assertNull(NexusActivityController.normalizeTargetPath("https://evil.example/dashboard/cham-cong", origin))
        assertNull(NexusActivityController.normalizeTargetPath("//evil.example/dashboard", origin))
        assertNull(NexusActivityController.normalizeTargetPath("/dashboard/../admin", origin))
        assertEquals("/dashboard/thong-bao", LocalNotificationHelper.sanitizeTargetPath("https://evil.example"))
        assertEquals("/dashboard/cham-cong", LocalNotificationHelper.sanitizeTargetPath("/dashboard/cham-cong"))
    }
}

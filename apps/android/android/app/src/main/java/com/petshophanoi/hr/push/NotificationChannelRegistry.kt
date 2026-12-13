package com.petshophanoi.hr.push

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.Build

data class NotificationChannelSpec(
    val id: String,
    val name: String,
    val description: String,
    val importanceLevel: String,
    val androidImportance: Int,
    val lockscreenVisibility: Int,
    val enableVibration: Boolean
)

/**
 * Defines and registers the 4 official Cutepets HR Android NotificationChannels:
 * 1. `nexus_attendance_urgent` — IMPORTANCE_HIGH (Nhắc chấm công & Ca làm)
 * 2. `nexus_approvals` — IMPORTANCE_HIGH (Phê duyệt & Đơn từ)
 * 3. `nexus_payroll` — IMPORTANCE_DEFAULT + VISIBILITY_PRIVATE (Bảng lương & Thưởng phạt)
 * 4. `nexus_general` — IMPORTANCE_DEFAULT (Thông báo chung)
 */
object NotificationChannelRegistry {

    const val CHANNEL_ATTENDANCE_URGENT = "nexus_attendance_urgent"
    const val CHANNEL_APPROVALS = "nexus_approvals"
    const val CHANNEL_PAYROLL = "nexus_payroll"
    const val CHANNEL_GENERAL = "nexus_general"

    val SPECS: List<NotificationChannelSpec> = listOf(
        NotificationChannelSpec(
            id = CHANNEL_ATTENDANCE_URGENT,
            name = "Nhắc chấm công & Ca làm",
            description = "Nhắc chấm vào, nhắc checkout cuối ca và cảnh báo ca làm việc.",
            importanceLevel = "HIGH",
            androidImportance = NotificationManager.IMPORTANCE_HIGH,
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC,
            enableVibration = true
        ),
        NotificationChannelSpec(
            id = CHANNEL_APPROVALS,
            name = "Phê duyệt & Đơn từ",
            description = "Thông báo đơn nghỉ phép, đơn sửa công và yêu cầu phê duyệt.",
            importanceLevel = "HIGH",
            androidImportance = NotificationManager.IMPORTANCE_HIGH,
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC,
            enableVibration = true
        ),
        NotificationChannelSpec(
            id = CHANNEL_PAYROLL,
            name = "Bảng lương & Thưởng phạt",
            description = "Thông báo phiếu lương, ứng lương và thưởng phạt (ẩn chi tiết khi khóa màn hình).",
            importanceLevel = "DEFAULT",
            androidImportance = NotificationManager.IMPORTANCE_DEFAULT,
            lockscreenVisibility = Notification.VISIBILITY_PRIVATE,
            enableVibration = false
        ),
        NotificationChannelSpec(
            id = CHANNEL_GENERAL,
            name = "Thông báo chung",
            description = "Thông báo nội bộ và cập nhật chung từ hệ thống.",
            importanceLevel = "DEFAULT",
            androidImportance = NotificationManager.IMPORTANCE_DEFAULT,
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC,
            enableVibration = false
        )
    )

    fun specForId(channelId: String?): NotificationChannelSpec {
        val normalized = channelId?.trim()?.lowercase().orEmpty()
        return SPECS.firstOrNull { it.id == normalized } ?: SPECS.last()
    }

    fun resolveChannelId(explicitChannelId: String?, notificationType: String?): String {
        val explicit = explicitChannelId?.trim()?.lowercase().orEmpty()
        if (SPECS.any { it.id == explicit }) {
            return explicit
        }

        val type = notificationType?.trim()?.uppercase().orEmpty()
        if (
            type.contains("PAYSLIP") ||
            type.contains("PAYROLL") ||
            type.contains("SALARY") ||
            type.contains("ADVANCE") ||
            type.contains("REWARD_PENALTY") ||
            type.contains("COMPENSATION")
        ) {
            return CHANNEL_PAYROLL
        }

        if (
            type.contains("LEAVE_") ||
            type.contains("APPROVAL") ||
            type.contains("ATTENDANCE_CORRECTION")
        ) {
            return CHANNEL_APPROVALS
        }

        if (
            type.contains("ATTENDANCE_") ||
            type.contains("PUSH_TEST")
        ) {
            return CHANNEL_ATTENDANCE_URGENT
        }

        return CHANNEL_GENERAL
    }

    fun ensureChannelsCreated(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            ?: return

        for (spec in SPECS) {
            val channel = NotificationChannel(spec.id, spec.name, spec.androidImportance).apply {
                description = spec.description
                lockscreenVisibility = spec.lockscreenVisibility
                enableVibration(spec.enableVibration)
                if (spec.enableVibration) {
                    vibrationPattern = longArrayOf(0L, 250L, 120L, 250L)
                }
                setShowBadge(true)
            }
            manager.createNotificationChannel(channel)
        }
    }
}

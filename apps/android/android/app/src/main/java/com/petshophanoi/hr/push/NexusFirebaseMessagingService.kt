package com.petshophanoi.hr.push

import android.Manifest
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import com.petshophanoi.hr.MainActivity
import com.petshophanoi.hr.NexusActivityController
import com.petshophanoi.hr.R
import java.util.concurrent.atomic.AtomicInteger

object LocalNotificationHelper {
    private val notificationIdSeq = AtomicInteger(2000)
    private val mainHandler = Handler(Looper.getMainLooper())

    fun sanitizeTargetPath(raw: String?): String {
        val trimmed = raw?.trim().orEmpty()
        if (trimmed.startsWith("/dashboard/") && !trimmed.startsWith("//") && !trimmed.contains("..")) {
            return trimmed
        }
        return "/dashboard/thong-bao"
    }

    fun showNotification(
        context: Context,
        title: String,
        body: String,
        channelId: String,
        actionUrl: String? = null
    ): Boolean {
        if (
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            return false
        }

        NotificationChannelRegistry.ensureChannelsCreated(context)
        val spec = NotificationChannelRegistry.specForId(channelId)
        val safePath = sanitizeTargetPath(actionUrl)

        val tapIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_NEW_TASK
            putExtra(NexusActivityController.EXTRA_TARGET_PATH, safePath)
        }
        val pendingIntentFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val requestCode = notificationIdSeq.incrementAndGet()
        val pendingIntent = PendingIntent.getActivity(context, requestCode, tapIntent, pendingIntentFlags)

        val builder = NotificationCompat.Builder(context, spec.id)
            .setSmallIcon(R.drawable.ic_stat_notification)
            .setColor(ContextCompat.getColor(context, R.color.colorAccent))
            .setContentTitle(title.ifBlank { "Cutepets HR" })
            .setContentText(body.ifBlank { "Chạm để mở ứng dụng và xem chi tiết." })
            .setStyle(NotificationCompat.BigTextStyle().bigText(body.ifBlank { "Chạm để mở ứng dụng và xem chi tiết." }))
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .setVisibility(spec.lockscreenVisibility)
            .setPriority(
                if (spec.importanceLevel == "HIGH") {
                    NotificationCompat.PRIORITY_HIGH
                } else {
                    NotificationCompat.PRIORITY_DEFAULT
                }
            )

        if (spec.id == NotificationChannelRegistry.CHANNEL_PAYROLL) {
            val publicVersion = NotificationCompat.Builder(context, spec.id)
                .setSmallIcon(R.drawable.ic_stat_notification)
                .setColor(ContextCompat.getColor(context, R.color.colorAccent))
                .setContentTitle("Thông báo bảng lương mới")
                .setContentText("Mở khóa màn hình để xem chi tiết.")
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .build()
            builder.setPublicVersion(publicVersion)
        }

        return try {
            NotificationManagerCompat.from(context).notify(requestCode, builder.build())
            true
        } catch (_: SecurityException) {
            false
        }
    }

    fun scheduleDelayedTest(
        context: Context,
        delaySeconds: Int,
        title: String,
        body: String,
        channelId: String,
        actionUrl: String
    ) {
        val appContext = context.applicationContext
        val clampedMs = delaySeconds.coerceIn(0, 30) * 1000L
        mainHandler.postDelayed(
            {
                showNotification(
                    context = appContext,
                    title = title,
                    body = body,
                    channelId = channelId,
                    actionUrl = actionUrl
                )
            },
            clampedMs
        )
    }
}

class NexusFirebaseMessagingService : FirebaseMessagingService() {

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        FcmSafeRuntime.saveCachedToken(applicationContext, token)
        PushBridgePlugin.notifyTokenRefresh(token)
    }

    override fun onMessageReceived(remoteMessage: RemoteMessage) {
        super.onMessageReceived(remoteMessage)
        val data = remoteMessage.data
        val type = data["type"]
        val channelId = NotificationChannelRegistry.resolveChannelId(data["channelId"], type)
        val title = remoteMessage.notification?.title ?: data["title"] ?: "Cutepets HR"
        val body = remoteMessage.notification?.body ?: data["body"] ?: "Bạn có thông báo mới."
        val actionUrl = data["url"] ?: data["actionUrl"]

        LocalNotificationHelper.showNotification(
            context = applicationContext,
            title = title,
            body = body,
            channelId = channelId,
            actionUrl = actionUrl
        )
    }
}

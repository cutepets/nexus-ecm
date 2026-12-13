package com.petshophanoi.hr.push

enum class PushOnboardingStep(val title: String) {
    POST_NOTIFICATIONS("Hiển thị thông báo"),
    BATTERY_OPTIMIZATION("Không hạn chế pin"),
    OEM_AUTOSTART("Tự khởi chạy theo hãng")
}

data class PushPermissionSnapshot(
    val postNotificationsGranted: Boolean,
    val batteryOptimizationIgnored: Boolean,
    val oemAutostartAcknowledged: Boolean,
    val sdkInt: Int,
    val oemVendor: OemVendor
) {
    fun requiresPostNotifications(): Boolean = sdkInt >= 33

    fun requiresOemAutostart(): Boolean =
        oemVendor == OemVendor.XIAOMI ||
            oemVendor == OemVendor.OPPO_REALME ||
            oemVendor == OemVendor.VIVO ||
            oemVendor == OemVendor.SAMSUNG

    fun requiredSteps(): List<PushOnboardingStep> {
        val steps = ArrayList<PushOnboardingStep>(3)
        if (requiresPostNotifications()) {
            steps.add(PushOnboardingStep.POST_NOTIFICATIONS)
        }
        steps.add(PushOnboardingStep.BATTERY_OPTIMIZATION)
        if (requiresOemAutostart()) {
            steps.add(PushOnboardingStep.OEM_AUTOSTART)
        }
        return steps
    }

    fun isSatisfied(step: PushOnboardingStep): Boolean = when (step) {
        PushOnboardingStep.POST_NOTIFICATIONS -> !requiresPostNotifications() || postNotificationsGranted
        PushOnboardingStep.BATTERY_OPTIMIZATION -> batteryOptimizationIgnored
        PushOnboardingStep.OEM_AUTOSTART -> !requiresOemAutostart() || oemAutostartAcknowledged
    }

    fun missingSteps(): List<PushOnboardingStep> = requiredSteps().filter { !isSatisfied(it) }

    fun isAllSatisfied(): Boolean = missingSteps().isEmpty()
}

/**
 * Pure-JVM onboarding state machine modeled after Bank Bridge's PermissionOnboardingController.
 * Guides employees cleanly through:
 * 1. POST_NOTIFICATIONS (Android 13+)
 * 2. Battery optimization whitelist
 * 3. OEM Autostart / Deep-sleeping-apps exemption (Xiaomi/Oppo/Vivo/Samsung)
 * without looping infinitely if the user skips a step during the session.
 */
class NotificationOnboardingController {
    private val dismissedStepsInSession = LinkedHashSet<PushOnboardingStep>()
    private var sessionSkippedAll = false
    private var hasPromptedThisSession = false
    var awaitingStep: PushOnboardingStep? = null
        private set

    fun nextActionableStep(snapshot: PushPermissionSnapshot): PushOnboardingStep? {
        if (sessionSkippedAll || snapshot.isAllSatisfied()) return null
        return snapshot.missingSteps().firstOrNull { it !in dismissedStepsInSession }
    }

    fun onLoginSucceeded(snapshot: PushPermissionSnapshot): PushOnboardingStep? {
        dismissedStepsInSession.clear()
        sessionSkippedAll = false
        awaitingStep = null
        hasPromptedThisSession = true
        return nextActionableStep(snapshot)
    }

    fun onResume(
        snapshot: PushPermissionSnapshot,
        isLoggedIn: Boolean,
        isFirstLaunchAfterInstall: Boolean
    ): PushOnboardingStep? {
        if (snapshot.isAllSatisfied()) {
            awaitingStep = null
            return null
        }

        val pending = awaitingStep
        if (pending != null) {
            awaitingStep = null
            if (!snapshot.isSatisfied(pending)) {
                dismissedStepsInSession.add(pending)
            }
            return nextActionableStep(snapshot)
        }

        if (!hasPromptedThisSession && !sessionSkippedAll && (isFirstLaunchAfterInstall || isLoggedIn)) {
            hasPromptedThisSession = true
            return nextActionableStep(snapshot)
        }

        return null
    }

    fun onUserTappedGrant(step: PushOnboardingStep) {
        awaitingStep = step
    }

    fun onUserTappedSkip(step: PushOnboardingStep) {
        dismissedStepsInSession.add(step)
        sessionSkippedAll = true
        awaitingStep = null
    }

    fun onPostNotificationsResult(
        granted: Boolean,
        snapshot: PushPermissionSnapshot
    ): PushOnboardingStep? {
        awaitingStep = null
        if (!granted) {
            dismissedStepsInSession.add(PushOnboardingStep.POST_NOTIFICATIONS)
        }
        return nextActionableStep(snapshot)
    }
}

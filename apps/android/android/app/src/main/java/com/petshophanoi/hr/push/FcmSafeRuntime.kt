package com.petshophanoi.hr.push

import android.content.Context
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging

/**
 * Safe wrapper around FirebaseApp & FirebaseMessaging so the Android app builds and runs
 * cleanly in disabled/no-op mode when `google-services.json` is not present.
 */
object FcmSafeRuntime {

    private const val PREFS_NAME = "nexus_fcm_runtime"
    private const val KEY_CACHED_TOKEN = "fcm_token"

    fun isFirebaseConfigured(context: Context): Boolean {
        return try {
            if (FirebaseApp.getApps(context).isNotEmpty()) {
                return true
            }
            FirebaseApp.initializeApp(context) != null
        } catch (_: Throwable) {
            false
        }
    }

    fun getCachedToken(context: Context): String? {
        return try {
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getString(KEY_CACHED_TOKEN, null)
                ?.trim()
                ?.takeIf { it.isNotEmpty() }
        } catch (_: Exception) {
            null
        }
    }

    fun saveCachedToken(context: Context, token: String?) {
        try {
            val editor = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
            if (token.isNullOrBlank()) {
                editor.remove(KEY_CACHED_TOKEN)
            } else {
                editor.putString(KEY_CACHED_TOKEN, token.trim())
            }
            editor.apply()
        } catch (_: Exception) {
            // Best-effort token cache.
        }
    }

    fun fetchTokenSafely(context: Context, callback: (configured: Boolean, token: String?) -> Unit) {
        if (!isFirebaseConfigured(context)) {
            callback(false, null)
            return
        }

        try {
            FirebaseMessaging.getInstance().token
                .addOnSuccessListener { token ->
                    val clean = token?.trim()?.takeIf { it.isNotEmpty() }
                    saveCachedToken(context, clean)
                    callback(true, clean)
                }
                .addOnFailureListener {
                    callback(true, getCachedToken(context))
                }
        } catch (_: Throwable) {
            callback(false, null)
        }
    }

    fun deleteTokenSafely(context: Context, callback: (deleted: Boolean) -> Unit) {
        saveCachedToken(context, null)
        if (!isFirebaseConfigured(context)) {
            callback(true)
            return
        }

        try {
            FirebaseMessaging.getInstance().deleteToken()
                .addOnCompleteListener {
                    callback(true)
                }
        } catch (_: Throwable) {
            callback(true)
        }
    }
}

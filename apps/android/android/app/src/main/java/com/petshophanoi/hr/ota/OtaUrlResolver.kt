package com.petshophanoi.hr.ota

import java.net.URI

/**
 * Resolves OTA APK download URLs strictly over HTTPS.
 * Rejects cleartext HTTP, file://, and non-HTTP schemes.
 */
object OtaUrlResolver {
    fun resolveHttpsDownloadUrl(downloadUrl: String?, serverBaseUrl: String?): String {
        val raw = downloadUrl?.trim().orEmpty()
        if (raw.isEmpty()) return ""

        val candidate = if (raw.startsWith("https://", ignoreCase = true)) {
            raw
        } else if (raw.contains("://")) {
            // Reject cleartext http:// or any non-https scheme explicitly.
            return ""
        } else {
            val baseOrigin = normalizeHttpsOrigin(serverBaseUrl)
            if (baseOrigin.isEmpty()) return ""
            val cleanPath = raw.trimStart('/')
            if (cleanPath.isEmpty()) return ""
            "$baseOrigin/$cleanPath"
        }

        return try {
            val uri = URI(candidate)
            if (!uri.scheme.equals("https", ignoreCase = true) || uri.host.isNullOrBlank()) {
                ""
            } else {
                uri.toASCIIString()
            }
        } catch (_: Exception) {
            ""
        }
    }

    fun normalizeHttpsOrigin(serverBaseUrl: String?): String {
        val raw = serverBaseUrl?.trim().orEmpty()
        if (raw.isEmpty()) return ""
        return try {
            val uri = URI(raw)
            if (!uri.scheme.equals("https", ignoreCase = true) || uri.host.isNullOrBlank()) {
                return ""
            }
            val portSuffix = if (uri.port > 0 && uri.port != 443) ":${uri.port}" else ""
            "https://${uri.host}$portSuffix"
        } catch (_: Exception) {
            ""
        }
    }
}

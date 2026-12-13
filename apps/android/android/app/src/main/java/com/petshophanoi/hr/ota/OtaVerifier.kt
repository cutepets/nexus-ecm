package com.petshophanoi.hr.ota

import android.content.Context
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.content.pm.Signature
import android.os.Build
import java.io.File
import java.security.MessageDigest

data class ApkVerificationResult(
    val ok: Boolean,
    val errorMessage: String? = null
)

/**
 * Two-layer OTA integrity verifier:
 * 1. Streaming SHA-256 hash verification (requires exact 64-hex match).
 * 2. APK archive packageName, versionCode, and signing certificate SHA-256 verification
 *    against the currently installed application's signing certificates.
 */
object OtaVerifier {
    private val HEX_64_REGEX = Regex("^[0-9a-fA-F]{64}$")
    private const val HEX = "0123456789abcdef"

    fun verifySha256(actualHex: String?, expectedHex: String?): Boolean {
        val actual = actualHex?.trim().orEmpty()
        val expected = expectedHex?.trim().orEmpty()
        if (!HEX_64_REGEX.matches(actual) || !HEX_64_REGEX.matches(expected)) {
            return false
        }
        return MessageDigest.isEqual(
            actual.lowercase().toByteArray(Charsets.UTF_8),
            expected.lowercase().toByteArray(Charsets.UTF_8)
        )
    }

    fun verifyCertificateDigests(
        installedDigests: Set<String>,
        candidateDigests: Set<String>
    ): Boolean {
        if (installedDigests.isEmpty() || candidateDigests.isEmpty()) {
            return false
        }
        val normalizedInstalled = installedDigests.map { it.trim().lowercase() }.toSet()
        val normalizedCandidate = candidateDigests.map { it.trim().lowercase() }.toSet()
        return normalizedInstalled == normalizedCandidate
    }

    fun verifyArchiveMetadata(
        expectedPackageName: String,
        candidatePackageName: String?,
        currentVersionCode: Long,
        candidateVersionCode: Long,
        expectedMinVersionCode: Long = 0L
    ): ApkVerificationResult {
        if (candidatePackageName.isNullOrBlank() || candidatePackageName != expectedPackageName) {
            return ApkVerificationResult(false, "Gói ứng dụng không khớp ($candidatePackageName)")
        }
        if (candidateVersionCode < currentVersionCode) {
            return ApkVerificationResult(
                false,
                "Phiên bản APK ($candidateVersionCode) thấp hơn bản hiện tại ($currentVersionCode)"
            )
        }
        if (expectedMinVersionCode > 0L && candidateVersionCode < expectedMinVersionCode) {
            return ApkVerificationResult(
                false,
                "Phiên bản APK ($candidateVersionCode) không khớp bản phát hành ($expectedMinVersionCode)"
            )
        }
        return ApkVerificationResult(true)
    }

    fun verifyApkArchive(
        context: Context,
        apkFile: File,
        expectedVersionCode: Long = 0L
    ): ApkVerificationResult {
        if (!apkFile.exists() || apkFile.length() <= 0L) {
            return ApkVerificationResult(false, "Tệp APK không hợp lệ hoặc bị trống")
        }

        val pm = context.packageManager
        val installedInfo = getInstalledPackageInfo(pm, context.packageName)
            ?: return ApkVerificationResult(false, "Không đọc được chữ ký ứng dụng hiện tại")

        val archiveInfo = getArchivePackageInfo(pm, apkFile.absolutePath)
            ?: return ApkVerificationResult(false, "Tệp APK bị lỗi hoặc không đọc được chữ ký")

        val currentCode = extractVersionCode(installedInfo)
        val candidateCode = extractVersionCode(archiveInfo)

        val metaCheck = verifyArchiveMetadata(
            expectedPackageName = context.packageName,
            candidatePackageName = archiveInfo.packageName,
            currentVersionCode = currentCode,
            candidateVersionCode = candidateCode,
            expectedMinVersionCode = expectedVersionCode
        )
        if (!metaCheck.ok) {
            return metaCheck
        }

        val installedCerts = extractSigningCertSha256Set(installedInfo)
        val candidateCerts = extractSigningCertSha256Set(archiveInfo)
        if (!verifyCertificateDigests(installedCerts, candidateCerts)) {
            return ApkVerificationResult(
                false,
                "Chữ ký bảo mật của tệp APK không khớp ứng dụng hiện tại"
            )
        }

        return ApkVerificationResult(true)
    }

    @Suppress("DEPRECATION")
    private fun getInstalledPackageInfo(pm: PackageManager, packageName: String): PackageInfo? {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageInfo(
                    packageName,
                    PackageManager.PackageInfoFlags.of(PackageManager.GET_SIGNING_CERTIFICATES.toLong())
                )
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                pm.getPackageInfo(packageName, PackageManager.GET_SIGNING_CERTIFICATES)
            } else {
                pm.getPackageInfo(packageName, PackageManager.GET_SIGNATURES)
            }
        } catch (_: Exception) {
            null
        }
    }

    @Suppress("DEPRECATION")
    private fun getArchivePackageInfo(pm: PackageManager, archivePath: String): PackageInfo? {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageArchiveInfo(
                    archivePath,
                    PackageManager.PackageInfoFlags.of(PackageManager.GET_SIGNING_CERTIFICATES.toLong())
                )
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                pm.getPackageArchiveInfo(archivePath, PackageManager.GET_SIGNING_CERTIFICATES)
            } else {
                pm.getPackageArchiveInfo(archivePath, PackageManager.GET_SIGNATURES)
            }
        } catch (_: Exception) {
            null
        }
    }

    @Suppress("DEPRECATION")
    private fun extractVersionCode(info: PackageInfo): Long {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            info.longVersionCode
        } else {
            info.versionCode.toLong()
        }
    }

    @Suppress("DEPRECATION")
    private fun extractSigningCertSha256Set(info: PackageInfo): Set<String> {
        val signatures: Array<Signature> = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val signingInfo = info.signingInfo ?: return emptySet()
            if (signingInfo.hasMultipleSigners()) {
                signingInfo.apkContentsSigners ?: emptyArray()
            } else {
                signingInfo.signingCertificateHistory ?: emptyArray()
            }
        } else {
            info.signatures ?: emptyArray()
        }

        return signatures.mapNotNull { sig ->
            try {
                sha256Hex(sig.toByteArray())
            } catch (_: Exception) {
                null
            }
        }.toSet()
    }

    fun sha256Hex(bytes: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
        val sb = StringBuilder(digest.size * 2)
        for (b in digest) {
            val v = b.toInt() and 0xFF
            sb.append(HEX[v ushr 4]).append(HEX[v and 0x0F])
        }
        return sb.toString()
    }
}

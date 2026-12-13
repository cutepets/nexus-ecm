package com.petshophanoi.hr.ota

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class OtaVerifierTest {
    @Test
    fun verifiesExactCaseInsensitiveSha256() {
        val hash = "a".repeat(64)
        assertTrue(OtaVerifier.verifySha256(hash, "A".repeat(64)))
        assertFalse(OtaVerifier.verifySha256(hash, "b".repeat(64)))
        assertFalse(OtaVerifier.verifySha256("", hash))
        assertFalse(OtaVerifier.verifySha256("short", "short"))
    }

    @Test
    fun verifiesCertificateDigestSetMatch() {
        val certA = "1".repeat(64)
        val certB = "2".repeat(64)
        assertTrue(OtaVerifier.verifyCertificateDigests(setOf(certA), setOf(certA.uppercase())))
        assertFalse(OtaVerifier.verifyCertificateDigests(setOf(certA), setOf(certB)))
        assertFalse(OtaVerifier.verifyCertificateDigests(emptySet(), setOf(certA)))
    }

    @Test
    fun verifiesPackageNameAndVersionCodeMonotonicity() {
        assertTrue(
            OtaVerifier.verifyArchiveMetadata(
                expectedPackageName = "com.petshophanoi.hr",
                candidatePackageName = "com.petshophanoi.hr",
                currentVersionCode = 1L,
                candidateVersionCode = 2L,
                expectedMinVersionCode = 2L
            ).ok
        )
        assertFalse(
            OtaVerifier.verifyArchiveMetadata(
                expectedPackageName = "com.petshophanoi.hr",
                candidatePackageName = "com.evil.spoof",
                currentVersionCode = 1L,
                candidateVersionCode = 2L
            ).ok
        )
        assertFalse(
            OtaVerifier.verifyArchiveMetadata(
                expectedPackageName = "com.petshophanoi.hr",
                candidatePackageName = "com.petshophanoi.hr",
                currentVersionCode = 5L,
                candidateVersionCode = 4L
            ).ok
        )
    }
}

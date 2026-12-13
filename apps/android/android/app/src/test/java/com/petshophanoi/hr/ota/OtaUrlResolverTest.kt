package com.petshophanoi.hr.ota

import org.junit.Assert.assertEquals
import org.junit.Test

class OtaUrlResolverTest {
    @Test
    fun resolvesRelativePathAgainstHttpsServer() {
        assertEquals(
            "https://hr.petshophanoi.com/downloads/cutepets-hr-v1.1.0.apk",
            OtaUrlResolver.resolveHttpsDownloadUrl(
                "/downloads/cutepets-hr-v1.1.0.apk",
                "https://hr.petshophanoi.com/"
            )
        )
    }

    @Test
    fun keepsValidAbsoluteHttpsUrl() {
        assertEquals(
            "https://hr.petshophanoi.com/downloads/cutepets-hr-v1.2.0.apk",
            OtaUrlResolver.resolveHttpsDownloadUrl(
                "https://hr.petshophanoi.com/downloads/cutepets-hr-v1.2.0.apk",
                "https://hr.petshophanoi.com"
            )
        )
    }

    @Test
    fun rejectsCleartextHttpAndFileSchemes() {
        assertEquals(
            "",
            OtaUrlResolver.resolveHttpsDownloadUrl(
                "http://hr.petshophanoi.com/downloads/cutepets-hr-v1.2.0.apk",
                "https://hr.petshophanoi.com"
            )
        )
        assertEquals(
            "",
            OtaUrlResolver.resolveHttpsDownloadUrl(
                "file:///sdcard/evil.apk",
                "https://hr.petshophanoi.com"
            )
        )
        assertEquals(
            "",
            OtaUrlResolver.resolveHttpsDownloadUrl(
                "/downloads/cutepets-hr-v1.2.0.apk",
                "http://hr.petshophanoi.com"
            )
        )
    }
}

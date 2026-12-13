package com.petshophanoi.hr.integrity

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LocationSettingsHelperTest {

    @Test
    fun `classifyDialogOutcome returns enabled when user accepts system prompt`() {
        val result = LocationSettingsHelper.classifyDialogOutcome(
            resultCodeOk = true,
            serviceNowEnabled = true
        )
        assertEquals(LocationServiceResolution.ENABLED_VIA_DIALOG, result)
        assertTrue(result.isEnabled)
        assertEquals("enabled_via_dialog", result.wireName)
    }

    @Test
    fun `classifyDialogOutcome treats service enabled even if resultCode is not OK`() {
        val result = LocationSettingsHelper.classifyDialogOutcome(
            resultCodeOk = false,
            serviceNowEnabled = true
        )
        assertEquals(LocationServiceResolution.ENABLED_VIA_DIALOG, result)
        assertTrue(result.isEnabled)
    }

    @Test
    fun `classifyDialogOutcome returns user denied when dialog cancelled and service stays off`() {
        val result = LocationSettingsHelper.classifyDialogOutcome(
            resultCodeOk = false,
            serviceNowEnabled = false
        )
        assertEquals(LocationServiceResolution.USER_DENIED_DIALOG, result)
        assertFalse(result.isEnabled)
        assertEquals(
            LocationSettingsHelper.ERROR_CODE_SERVICES_DENIED,
            LocationSettingsHelper.errorCodeForResolution(result)
        )
        assertTrue(LocationSettingsHelper.errorMessageForResolution(result).contains("từ chối"))
    }

    @Test
    fun `classifySettingsReturn distinguishes enabled vs still disabled after Settings screen`() {
        val enabled = LocationSettingsHelper.classifySettingsReturn(serviceNowEnabled = true)
        assertEquals(LocationServiceResolution.ENABLED_VIA_SETTINGS, enabled)
        assertTrue(enabled.isEnabled)

        val disabled = LocationSettingsHelper.classifySettingsReturn(serviceNowEnabled = false)
        assertEquals(LocationServiceResolution.STILL_DISABLED_AFTER_SETTINGS, disabled)
        assertFalse(disabled.isEnabled)
        assertEquals(
            LocationSettingsHelper.ERROR_CODE_SERVICES_DISABLED,
            LocationSettingsHelper.errorCodeForResolution(disabled)
        )
        assertTrue(LocationSettingsHelper.errorMessageForResolution(disabled).contains("đang tắt"))
    }
}

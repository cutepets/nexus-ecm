package com.petshophanoi.hr.integrity

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DeviceIntegrityCheckerTest {

    @Test
    fun `evaluateMockLocation uses isMock on API 31+`() {
        assertTrue(
            DeviceIntegrityChecker.evaluateMockLocation(
                sdkInt = 31,
                isMockApi31 = true,
                isFromMockProviderLegacy = false
            )
        )
        assertFalse(
            DeviceIntegrityChecker.evaluateMockLocation(
                sdkInt = 34,
                isMockApi31 = false,
                isFromMockProviderLegacy = true
            )
        )
    }

    @Test
    fun `evaluateMockLocation uses legacy isFromMockProvider on API below 31`() {
        assertTrue(
            DeviceIntegrityChecker.evaluateMockLocation(
                sdkInt = 30,
                isMockApi31 = false,
                isFromMockProviderLegacy = true
            )
        )
        assertFalse(
            DeviceIntegrityChecker.evaluateMockLocation(
                sdkInt = 29,
                isMockApi31 = true,
                isFromMockProviderLegacy = false
            )
        )
    }

    @Test
    fun `evaluateMockLocation honors extras mockLocation defense in depth`() {
        assertTrue(
            DeviceIntegrityChecker.evaluateMockLocation(
                sdkInt = 34,
                isMockApi31 = false,
                isFromMockProviderLegacy = false,
                extrasMockFlag = true
            )
        )
    }

    @Test
    fun `evaluateRootSignals returns clean for stock production device`() {
        val result = DeviceIntegrityChecker.evaluateRootSignals(
            RootSignalsInput(
                suBinaryPathsFound = emptyList(),
                magiskOrKernelSuIndicators = emptyList(),
                buildTags = "release-keys",
                roDebuggable = "0",
                roSecure = "1",
                isEmulator = false
            )
        )

        assertFalse(result.isRooted)
        assertFalse(result.isEmulator)
        assertFalse(result.isTampered)
        assertTrue(result.signals.isEmpty())
    }

    @Test
    fun `evaluateRootSignals detects su binary, Magisk-KernelSU, test-keys, and ro_debuggable`() {
        val result = DeviceIntegrityChecker.evaluateRootSignals(
            RootSignalsInput(
                suBinaryPathsFound = listOf("/system/xbin/su"),
                magiskOrKernelSuIndicators = listOf("com.topjohnwu.magisk"),
                buildTags = "test-keys",
                roDebuggable = "1",
                roSecure = "0",
                isEmulator = false
            )
        )

        assertTrue(result.isRooted)
        assertFalse(result.isEmulator)
        assertTrue(result.isTampered)
        assertEquals(
            listOf("su_binary", "magisk_or_kernelsu", "test_keys", "ro_debuggable", "ro_secure_0"),
            result.signals
        )
    }

    @Test
    fun `detectEmulator identifies Android emulator and distinguishes real phone`() {
        assertTrue(
            DeviceIntegrityChecker.detectEmulator(
                DeviceFingerprintInput(
                    fingerprint = "google/sdk_gphone64_x86_64/emu64xa:14/test-keys",
                    model = "sdk_gphone64_x86_64",
                    manufacturer = "Google",
                    brand = "google",
                    device = "emu64xa",
                    product = "sdk_gphone64_x86_64",
                    hardware = "ranchu"
                )
            )
        )

        assertFalse(
            DeviceIntegrityChecker.detectEmulator(
                DeviceFingerprintInput(
                    fingerprint = "Xiaomi/marble/marble:14/UKQ1.230804.001/V816:user/release-keys",
                    model = "23049PCD8G",
                    manufacturer = "Xiaomi",
                    brand = "POCO",
                    device = "marble",
                    product = "marble_global",
                    hardware = "qcom"
                )
            )
        )
    }
}

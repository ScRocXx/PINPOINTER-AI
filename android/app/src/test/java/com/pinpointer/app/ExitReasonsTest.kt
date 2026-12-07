package com.pinpointer.app

import android.app.ApplicationExitInfo
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class ExitReasonsTest {
    @Test
    fun crashesAndMemoryHaveTheirOwnNames() {
        assertEquals("crash", ExitReasons.nameOf(ApplicationExitInfo.REASON_CRASH))
        assertEquals("crash-native", ExitReasons.nameOf(ApplicationExitInfo.REASON_CRASH_NATIVE))
        assertEquals("low-memory", ExitReasons.nameOf(ApplicationExitInfo.REASON_LOW_MEMORY))
        assertEquals("user-requested", ExitReasons.nameOf(ApplicationExitInfo.REASON_USER_REQUESTED))
        assertEquals("package-updated", ExitReasons.nameOf(ApplicationExitInfo.REASON_PACKAGE_UPDATED))
    }

    @Test
    fun everyReasonAndroidHasGetsItsOwnName() {
        // REASON_EXIT_SELF (1) to REASON_PACKAGE_UPDATED (16), Android 16.
        val names = (ApplicationExitInfo.REASON_EXIT_SELF..ApplicationExitInfo.REASON_PACKAGE_UPDATED)
            .map { ExitReasons.nameOf(it) }
        assertEquals(16, names.toSet().size)
        assertFalse("unknown" in names)
    }

    @Test
    fun aReasonAndroidDoesNotKnowIsUnknown() {
        assertEquals("unknown", ExitReasons.nameOf(ApplicationExitInfo.REASON_UNKNOWN))
        assertEquals("unknown", ExitReasons.nameOf(99))
        assertEquals("unknown", ExitReasons.nameOf(-1))
    }
}

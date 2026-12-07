package com.pinpointer.app

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Indexing frees its models on a real memory warning, not every time the person leaves the app. */
class MemoryWarningTest {
    @Test
    fun lowMemoryWarningsFreeTheModels() {
        // RUNNING_LOW, RUNNING_CRITICAL, MODERATE, COMPLETE
        listOf(10, 15, 60, 80).forEach { assertTrue("level $it", MemoryWarning.shouldFree(it)) }
    }

    @Test
    fun leavingTheAppOrAMildWarningDoesNot() {
        // RUNNING_MODERATE, UI_HIDDEN, BACKGROUND, and anything unknown
        listOf(5, 20, 40, 0, 100).forEach { assertFalse("level $it", MemoryWarning.shouldFree(it)) }
    }
}

package com.pinpointer.app

import android.content.pm.ServiceInfo
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The indexing notification's bar, and the foreground service type per Android version. */
class ForegroundNoteTest {
    private fun note(max: Int, done: Int) = ForegroundNote("channel", "Getting your photos ready", "", "Pause", max, done)

    @Test
    fun aBarOfDoneOutOfMaxNeverPastEitherEnd() {
        assertEquals(Triple(7800, 1240, false), note(7800, 1240).bar())
        assertEquals(Triple(10, 10, false), note(10, 12).bar())
        assertEquals(Triple(10, 0, false), note(10, -3).bar())
    }

    @Test
    fun aBarWithNoEndWhileTheTotalIsUnknown() {
        assertEquals(Triple(0, 0, true), note(0, 0).bar())
    }

    @Test
    fun noBarWhileIndexingWaits() {
        assertNull(note(-1, 0).bar())
    }

    @Test
    fun mediaProcessingOnAndroid15DataSyncOn10To14() {
        assertEquals(ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROCESSING, ForegroundNote.serviceTypeFor(35))
        assertEquals(ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROCESSING, ForegroundNote.serviceTypeFor(36))
        assertEquals(ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC, ForegroundNote.serviceTypeFor(34))
        assertEquals(ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC, ForegroundNote.serviceTypeFor(29))
        assertEquals(0, ForegroundNote.serviceTypeFor(28))
        // Android's values for them (ServiceInfo), so a wrong constant can't slip in
        assertEquals(8192, ForegroundNote.serviceTypeFor(35))
        assertEquals(1, ForegroundNote.serviceTypeFor(29))
    }
}

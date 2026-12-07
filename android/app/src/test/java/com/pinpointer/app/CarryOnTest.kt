package com.pinpointer.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class CarryOnTest {
    private val hour = 60L * 60 * 1000
    private val now = 1_765_000_000_000L

    @Test
    fun workComesBackOnlyWhenLeftAndNotPausedByThePerson() {
        assertTrue(CarryOn.shouldResume(workLeft = true, pausedByPerson = false))
        assertFalse(CarryOn.shouldResume(workLeft = false, pausedByPerson = false))
        assertFalse(CarryOn.shouldResume(workLeft = true, pausedByPerson = true))
    }

    @Test
    fun aBackgroundStartNeedsBatteryOptimisationOffFromAndroid12() {
        assertTrue(CarryOn.mayStartFromBackground(sdk = 30, ignoringBatteryOptimizations = false))
        assertFalse(CarryOn.mayStartFromBackground(sdk = 31, ignoringBatteryOptimizations = false))
        assertFalse(CarryOn.mayStartFromBackground(sdk = 36, ignoringBatteryOptimizations = false))
        assertTrue(CarryOn.mayStartFromBackground(sdk = 35, ignoringBatteryOptimizations = true))
    }

    @Test
    fun theNoteComesOnlyWithWorkLeftAndNotPaused() {
        assertTrue(CarryOn.shouldOfferNote(workLeft = true, pausedByPerson = false, showing = false, lastOfferedAt = 0L, now = now))
        assertFalse(CarryOn.shouldOfferNote(workLeft = false, pausedByPerson = false, showing = false, lastOfferedAt = 0L, now = now))
        assertFalse(CarryOn.shouldOfferNote(workLeft = true, pausedByPerson = true, showing = false, lastOfferedAt = 0L, now = now))
    }

    @Test
    fun oneNoteAtATimeAndASwipedNoteStaysAwayForADay() {
        // Still showing: nothing new.
        assertFalse(CarryOn.shouldOfferNote(true, false, showing = true, lastOfferedAt = 0L, now = now))
        // Swiped away an hour ago: not again yet.
        assertFalse(CarryOn.shouldOfferNote(true, false, showing = false, lastOfferedAt = now - hour, now = now))
        // A day later: again.
        assertTrue(CarryOn.shouldOfferNote(true, false, showing = false, lastOfferedAt = now - 24 * hour, now = now))
        // A clock set back counts as long ago.
        assertTrue(CarryOn.shouldOfferNote(true, false, showing = false, lastOfferedAt = now + hour, now = now))
    }

    @Test
    fun theDaysBackgroundTimeIsUsedUpUntilTheAppOpensOrADayPasses() {
        assertFalse(CarryOn.dailyTimeUsedUp(timedOutAt = 0L, lastOpenedAt = 0L, now = now))
        assertTrue(CarryOn.dailyTimeUsedUp(timedOutAt = now - hour, lastOpenedAt = now - 8 * hour, now = now))
        // Opened since: Android started the clock over.
        assertFalse(CarryOn.dailyTimeUsedUp(timedOutAt = now - 2 * hour, lastOpenedAt = now - hour, now = now))
        // A day later.
        assertFalse(CarryOn.dailyTimeUsedUp(timedOutAt = now - 25 * hour, lastOpenedAt = 0L, now = now))
        // A clock set back: better the note than a start Android refuses.
        assertTrue(CarryOn.dailyTimeUsedUp(timedOutAt = now + hour, lastOpenedAt = 0L, now = now))
    }

    @Test
    fun theFallbackWordsFollowThePhonesLanguage() {
        assertSame(CarryOnTexts.HINDI, CarryOnTexts.fallback("hi"))
        assertSame(CarryOnTexts.HINDI, CarryOnTexts.fallback("HI"))
        assertSame(CarryOnTexts.ENGLISH, CarryOnTexts.fallback("en"))
        assertSame(CarryOnTexts.ENGLISH, CarryOnTexts.fallback("ta"))
        assertSame(CarryOnTexts.ENGLISH, CarryOnTexts.fallback(null))
    }

    @Test
    fun theFirstNoteHasTheTitleAndABarWithNoEnd() {
        val note = CarryOnTexts.HINDI.startNote()
        assertEquals(CarryOnTexts.HINDI.title, note.title)
        assertEquals(CarryOnTexts.HINDI.pause, note.pause)
        assertEquals(CarryOnTexts.HINDI.channel, note.channel)
        assertEquals("", note.text)
        assertEquals(Triple(0, 0, true), note.bar())
    }
}

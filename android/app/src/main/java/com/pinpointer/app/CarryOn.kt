package com.pinpointer.app

/**
 * When indexing that was cut short comes back by itself, and when Pinpointer
 * leaves its quiet "Tap to keep reading your photos" note instead (P25, plan
 * step 4). The ways back in: Android restarting the service after it closed
 * the app (the service is sticky), the phone restarting or the app being
 * updated (IndexingBootReceiver), the charging-time job (IndexingJobService),
 * and a tap on the note.
 *
 * Android 12+ lets an app start a foreground service from the background only
 * in a few cases. Ours: right after the phone restarted or the app was
 * updated, a tap on our notification, and battery optimisation turned off for
 * Pinpointer. A restart of the service after Android closed the app is not
 * one of them, so there it usually leaves the note.
 *
 * Only Pause in the indexing notification holds the work, until the person
 * opens the app. Android's own stops need nothing from here: "Force stop"
 * cancels the charging job, the restart and the boot broadcast until the app
 * is opened, and the task manager's Stop (Android 13+) ends the service
 * without a restart. Android's record of how the app ended isn't read for
 * this: before Android 14 it records an app update the same way as a
 * person's stop, and a phone maker's cleaner may look the same too, so a
 * misread record would hold the work until the next app open.
 *
 * Pure, so it is JVM-tested (CarryOnTest). IndexingWork keeps the facts it
 * reads.
 */
object CarryOn {
    /** After the person swipes the note away without opening the app, no new note for this long. */
    const val NOTE_QUIET_MS = 24L * 60 * 60 * 1000
    /** Android 15+ allows 6 hours of background work in this long (opening the app starts it over). */
    const val DAY_MS = 24L * 60 * 60 * 1000

    /** Work was cut short, and the person hasn't paused it since (Pause in the notification). */
    fun shouldResume(workLeft: Boolean, pausedByPerson: Boolean): Boolean = workLeft && !pausedByPerson

    /**
     * Whether Android lets the app start its foreground service from the
     * background here: always before Android 12; on 12+ only while battery
     * optimisation is off for the app (the person's choice in its settings).
     */
    fun mayStartFromBackground(sdk: Int, ignoringBatteryOptimizations: Boolean): Boolean =
        sdk < 31 || ignoringBatteryOptimizations

    /**
     * Android 15+'s 6 hours a day in the background ran out (onTimeout) and
     * the app hasn't been opened since: a start from the background would be
     * refused (inside the service, where Android may count it as a crash), so
     * the ways back in leave the note instead. A clock set back counts as
     * used up.
     */
    fun dailyTimeUsedUp(timedOutAt: Long, lastOpenedAt: Long, now: Long): Boolean =
        timedOutAt > 0L && timedOutAt > lastOpenedAt && (now < timedOutAt || now - timedOutAt < DAY_MS)

    /**
     * Whether to post the note now: work left and not paused, no note showing
     * already, and none swiped away in the last NOTE_QUIET_MS (opening the app
     * clears that: `lastOfferedAt` 0). A clock set back counts as long ago.
     */
    fun shouldOfferNote(workLeft: Boolean, pausedByPerson: Boolean, showing: Boolean, lastOfferedAt: Long, now: Long): Boolean {
        if (!workLeft || pausedByPerson || showing) return false
        if (lastOfferedAt <= 0L) return true
        val since = now - lastOfferedAt
        return since < 0 || since >= NOTE_QUIET_MS
    }
}

/**
 * The words the service and the note use before JS has said anything in this
 * process (after a phone restart, a restart of the service). JS saves them in
 * the app's language whenever the app opens (ForegroundIndexing.ts); these
 * are the fallback, in the phone's language. They match src/i18n/strings.ts
 * (__tests__/foregroundService.test.js checks).
 */
data class CarryOnTexts(
    /** notify.channel */
    val channel: String,
    /** progress.photosTitle */
    val title: String,
    /** progress.pause */
    val pause: String,
    /** notify.keepTitle */
    val keepTitle: String,
    /** notify.keepText */
    val keepText: String,
) {
    /** The service's first note: the title, a bar with no end, no count yet. */
    fun startNote(): ForegroundNote = ForegroundNote(channel = channel, title = title, text = "", pause = pause, max = 0, done = 0)

    companion object {
        val ENGLISH = CarryOnTexts(
            channel = "Getting photos and papers ready",
            title = "Getting your photos ready",
            pause = "Pause",
            keepTitle = "Tap to keep reading your photos",
            keepText = "Some photos aren't ready to search yet",
        )
        val HINDI = CarryOnTexts(
            channel = "फ़ोटो और कागज़ तैयार करना",
            title = "आपकी फ़ोटो तैयार हो रही हैं",
            pause = "रोकें",
            keepTitle = "अपनी फ़ोटो पढ़ना जारी रखने के लिए दबाएँ",
            keepText = "कुछ फ़ोटो अभी खोजने के लिए तैयार नहीं हैं",
        )

        /** By the phone's language ("hi", "en"...); Hindi phones start in Hindi, like the app. */
        fun fallback(language: String?): CarryOnTexts = if (language.equals("hi", ignoreCase = true)) HINDI else ENGLISH
    }
}

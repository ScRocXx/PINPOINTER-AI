package com.pinpointer.app

import android.content.pm.ServiceInfo

/**
 * What the indexing notification says (IndexingForegroundService). JS writes
 * it in the app's language (src/services/ForegroundIndexing.ts), since the
 * app's language is chosen in the app, not by the phone.
 *
 * `max` and `done` make the bar: `done` of `max`, a bar with no end when
 * `max` is 0, and none when it is below 0 (indexing waits for a cooler phone
 * or the charger).
 *
 * Plain Kotlin, so it is tested on the JVM (ForegroundNoteTest).
 */
data class ForegroundNote(
    /** The notification channel's name, shown in Android's notification settings. */
    val channel: String,
    val title: String,
    val text: String,
    /** The Pause button's label. */
    val pause: String,
    val max: Int,
    val done: Int,
) {
    /** The bar for Notification.Builder.setProgress: max, progress, no end; null for no bar. */
    fun bar(): Triple<Int, Int, Boolean>? = when {
        max < 0 -> null
        max == 0 -> Triple(0, 0, true)
        else -> Triple(max, done.coerceIn(0, max), false)
    }

    companion object {
        /** Until JS has said anything (never shown in practice: JS sends a note with every start). */
        val FALLBACK = ForegroundNote(
            channel = "Getting photos ready",
            title = "Getting your photos ready",
            text = "",
            pause = "Pause",
            max = 0,
            done = 0,
        )

        /**
         * The foreground service type to start with on this Android version:
         * mediaProcessing on Android 15+ (long work on photos and videos; it
         * may also start after a restart, which dataSync may not), dataSync
         * on Android 10–14, none before Android 10 (types came with it).
         */
        fun serviceTypeFor(sdk: Int): Int = when {
            sdk >= 35 -> ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROCESSING
            sdk >= 29 -> ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            else -> 0
        }
    }
}

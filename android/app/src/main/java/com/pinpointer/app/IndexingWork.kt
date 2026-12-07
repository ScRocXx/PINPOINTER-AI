package com.pinpointer.app

import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import android.os.PowerManager
import java.util.Locale

/**
 * The few facts the ways back into indexing need when no JS runs yet (a
 * restart of the service, the phone restarting, the charging-time job): is
 * work left, did the person pause it, when did they last open the app, and
 * the words to show. In the app's own preferences, not in the database:
 * native code reads them before React Native has started, and they hold no
 * personal data. CarryOn decides with them.
 *
 *  - work left: set when the queue gets work (JS) or the indexing service
 *    starts, cleared when the queue runs out of it, done or paused
 *    (IndexingForegroundModule.setWorkLeft, stop). Still set after the app
 *    was closed: that work was cut short;
 *  - paused: Pause in the notification; cleared when the app opens
 *    (MainActivity). Android's own stops need no note here (CarryOn).
 */
object IndexingWork {
    private const val PREFS = "pinpointer_indexing"
    private const val WORK_LEFT = "work_left"
    private const val PAUSED = "paused_by_person"
    private const val OPENED_AT = "app_opened_at"
    private const val NOTE_AT = "keep_reading_offered_at"
    private const val TIMED_OUT_AT = "timed_out_at"
    private const val TEXT_PREFIX = "text."

    private fun prefs(context: Context): SharedPreferences =
        context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun isLeft(context: Context): Boolean = prefs(context).getBoolean(WORK_LEFT, false)

    fun setLeft(context: Context, left: Boolean) {
        prefs(context).edit().putBoolean(WORK_LEFT, left).apply()
    }

    fun setPausedByPerson(context: Context, paused: Boolean) {
        prefs(context).edit().putBoolean(PAUSED, paused).apply()
    }

    /** The person paused indexing (Pause in the notification): nothing runs by itself until they open the app. */
    fun isPausedByPerson(context: Context): Boolean = prefs(context).getBoolean(PAUSED, false)

    /** Work was cut short and should come back now (CarryOn.shouldResume). */
    fun shouldResume(context: Context): Boolean = CarryOn.shouldResume(isLeft(context), isPausedByPerson(context))

    /** The app is on screen (MainActivity.onResume): a pause no longer holds, and a note may come again. */
    fun appOpened(context: Context) {
        prefs(context).edit()
            .putBoolean(PAUSED, false)
            .putLong(OPENED_AT, System.currentTimeMillis())
            .putLong(NOTE_AT, 0L)
            .apply()
    }

    /** Android 15+ stopped the service for the day (onTimeout). */
    fun noteTimedOut(context: Context) {
        prefs(context).edit().putLong(TIMED_OUT_AT, System.currentTimeMillis()).apply()
    }

    /** The day's background time is used up and the app wasn't opened since (CarryOn.dailyTimeUsedUp). */
    fun dailyTimeUsedUp(context: Context): Boolean {
        val prefs = prefs(context)
        return CarryOn.dailyTimeUsedUp(prefs.getLong(TIMED_OUT_AT, 0L), prefs.getLong(OPENED_AT, 0L), System.currentTimeMillis())
    }

    fun noteOfferedAt(context: Context): Long = prefs(context).getLong(NOTE_AT, 0L)

    fun setNoteOfferedAt(context: Context, at: Long) {
        prefs(context).edit().putLong(NOTE_AT, at).apply()
    }

    /** Whether Android lets this app start its foreground service from the background now (CarryOn). */
    fun mayStartFromBackground(context: Context): Boolean {
        val ignoring = try {
            (context.getSystemService(Context.POWER_SERVICE) as PowerManager).isIgnoringBatteryOptimizations(context.packageName)
        } catch (e: Exception) {
            false
        }
        return CarryOn.mayStartFromBackground(Build.VERSION.SDK_INT, ignoring)
    }

    // ─── Words, in the app's language (JS saves them) ───────────────────────

    fun saveTexts(context: Context, texts: CarryOnTexts) {
        prefs(context).edit()
            .putString(TEXT_PREFIX + "channel", texts.channel)
            .putString(TEXT_PREFIX + "title", texts.title)
            .putString(TEXT_PREFIX + "pause", texts.pause)
            .putString(TEXT_PREFIX + "keepTitle", texts.keepTitle)
            .putString(TEXT_PREFIX + "keepText", texts.keepText)
            .apply()
    }

    /** The words JS saved, else the phone's language's (CarryOnTexts.fallback). */
    fun texts(context: Context): CarryOnTexts {
        val prefs = prefs(context)
        val fallback = CarryOnTexts.fallback(Locale.getDefault().language)
        fun text(key: String, default: String): String =
            prefs.getString(TEXT_PREFIX + key, null)?.takeIf { it.isNotBlank() } ?: default
        return CarryOnTexts(
            channel = text("channel", fallback.channel),
            title = text("title", fallback.title),
            pause = text("pause", fallback.pause),
            keepTitle = text("keepTitle", fallback.keepTitle),
            keepText = text("keepText", fallback.keepText),
        )
    }
}

package com.pinpointer.app

import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import android.util.Log
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.UiThreadUtil

/**
 * JS's handle on IndexingForegroundService (src/services/ForegroundIndexing.ts):
 * start it while the app is on screen, change what its notification says,
 * keep the CPU awake while indexing works, stop it. Also what the ways back
 * into indexing need (IndexingWork, KeepReadingNote): the words in the app's
 * language, whether work is left, the "Tap to keep reading" note. And whether
 * notifications show, and a way to Pinpointer's notification settings
 * (src/utils/NotificationAccess.ts); whether battery saving leaves Pinpointer
 * alone, and a way to Android's battery list (src/utils/KeepWorkingGuide.ts).
 */
class IndexingForegroundModule(reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {

    companion object {
        private const val TAG = "IndexingForeground"
    }

    override fun getName() = "IndexingForeground"

    /**
     * Starts the service with this note, and resolves true (at once, with the
     * new note, when it already runs). Android 12+ allows the start only while
     * the app is on screen or for a few seconds after the person leaves it, so
     * JS asks then, and this resolves false when Android refuses.
     */
    @ReactMethod
    fun start(note: ReadableMap, promise: Promise) {
        IndexingForegroundService.note = noteOf(note)
        UiThreadUtil.runOnUiThread {
            val running = IndexingForegroundService.instance
            if (running != null && running.inForeground) {
                running.showNote()
                promise.resolve(true)
                return@runOnUiThread
            }
            try {
                val intent = Intent(reactApplicationContext, IndexingForegroundService::class.java)
                    .setAction(IndexingForegroundService.ACTION_START)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    reactApplicationContext.startForegroundService(intent)
                } else {
                    reactApplicationContext.startService(intent)
                }
                promise.resolve(true)
            } catch (e: Exception) {
                // Android 12+: ForegroundServiceStartNotAllowedException when the app isn't in front after all.
                // The work stalls in the background: one tap on the note carries on.
                Log.w(TAG, "Android did not let indexing start in the foreground", e)
                IndexingWork.setLeft(reactApplicationContext, true)
                KeepReadingNote.offer(reactApplicationContext)
                promise.resolve(false)
            }
        }
    }

    /** New words for the notification while the service runs (JS sends them at most every 30 s). */
    @ReactMethod
    fun update(note: ReadableMap) {
        IndexingForegroundService.note = noteOf(note)
        UiThreadUtil.runOnUiThread { IndexingForegroundService.instance?.showNote() }
    }

    /** True while indexing works (JS repeats it every minute), false while it waits. */
    @ReactMethod
    fun setAwake(awake: Boolean) {
        UiThreadUtil.runOnUiThread { IndexingForegroundService.instance?.setAwake(awake) }
    }

    /** The queue has no more work (done, or paused): nothing to carry on by itself. */
    @ReactMethod
    fun stop() {
        setWorkLeft(false)
        UiThreadUtil.runOnUiThread { IndexingForegroundService.instance?.stopNow() }
    }

    /**
     * Whether the queue has work that should come back if the app is closed
     * before it is done: true when it gets work, false when it runs out (done,
     * or paused), so no restart and no note then.
     */
    @ReactMethod
    fun setWorkLeft(left: Boolean) {
        IndexingWork.setLeft(reactApplicationContext, left)
        if (!left) KeepReadingNote.cancel(reactApplicationContext)
    }

    /**
     * Photos are left that this run couldn't read (the charging-time job's
     * minutes ran out): the quiet "Tap to keep reading" note, if CarryOn says so.
     */
    @ReactMethod
    fun offerKeepReading() {
        IndexingWork.setLeft(reactApplicationContext, true)
        KeepReadingNote.offer(reactApplicationContext)
    }

    /**
     * The words the service and the note use when no JS has run yet (a phone
     * restart), in the app's language: JS sends them whenever the app opens.
     */
    @ReactMethod
    fun setTexts(texts: ReadableMap) {
        val fallback = IndexingWork.texts(reactApplicationContext)
        fun text(key: String, default: String): String =
            if (texts.hasKey(key) && !texts.isNull(key)) texts.getString(key)?.takeIf { it.isNotBlank() } ?: default else default
        IndexingWork.saveTexts(
            reactApplicationContext,
            CarryOnTexts(
                channel = text("channel", fallback.channel),
                title = text("title", fallback.title),
                pause = text("pause", fallback.pause),
                keepTitle = text("keepTitle", fallback.keepTitle),
                keepText = text("keepText", fallback.keepText),
            ),
        )
    }

    /**
     * Whether Pinpointer's notifications show: allowed (Android 13+ asks), and
     * its indexing channel not turned off in Android's settings.
     */
    @ReactMethod
    fun notificationsShown(promise: Promise) {
        try {
            val manager = reactApplicationContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            var shown = manager.areNotificationsEnabled()
            if (shown && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val channel = manager.getNotificationChannel(IndexingForegroundService.CHANNEL_ID)
                if (channel != null && channel.importance == NotificationManager.IMPORTANCE_NONE) shown = false
            }
            promise.resolve(shown)
        } catch (e: Exception) {
            promise.reject("NOTIFICATIONS", e.message, e)
        }
    }

    /** Pinpointer's page in Android's notification settings (Android 8+), else its app info page. */
    @ReactMethod
    fun openNotificationSettings(promise: Promise) {
        try {
            val context = reactApplicationContext
            val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
            } else {
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(intent)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("SETTINGS", e.message, e)
        }
    }

    /**
     * Whether Android's battery saving leaves Pinpointer alone ("Don't
     * optimize", Unrestricted on Android 12+). Without it Android 12+ won't let
     * indexing start again by itself (CarryOn.mayStartFromBackground).
     */
    @ReactMethod
    fun batteryUnrestricted(promise: Promise) {
        try {
            val power = reactApplicationContext.getSystemService(Context.POWER_SERVICE) as PowerManager
            promise.resolve(power.isIgnoringBatteryOptimizations(reactApplicationContext.packageName))
        } catch (e: Exception) {
            promise.reject("BATTERY", e.message, e)
        }
    }

    /**
     * Android's battery saving list, where the person sets Pinpointer to
     * "Don't optimize" themselves (Pinpointer never asks for
     * REQUEST_IGNORE_BATTERY_OPTIMIZATIONS). Resolves false where a phone has
     * no such screen; JS then opens the app info page.
     */
    @ReactMethod
    fun openBatteryList(promise: Promise) {
        try {
            val intent = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            reactApplicationContext.startActivity(intent)
            promise.resolve(true)
        } catch (e: Exception) {
            // ActivityNotFoundException, or a phone maker's SecurityException.
            Log.w(TAG, "No battery list on this phone", e)
            promise.resolve(false)
        }
    }

    private fun noteOf(map: ReadableMap): ForegroundNote {
        val fallback = ForegroundNote.FALLBACK
        fun text(key: String, default: String): String =
            if (map.hasKey(key) && !map.isNull(key)) map.getString(key) ?: default else default
        fun number(key: String, default: Int): Int =
            if (map.hasKey(key) && !map.isNull(key)) map.getDouble(key).toInt() else default
        return ForegroundNote(
            channel = text("channel", fallback.channel),
            title = text("title", fallback.title),
            text = text("text", ""),
            pause = text("pause", fallback.pause),
            max = number("max", -1),
            done = number("done", 0),
        )
    }
}

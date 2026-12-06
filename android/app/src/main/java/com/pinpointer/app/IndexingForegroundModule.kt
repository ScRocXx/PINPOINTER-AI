package com.pinpointer.app

import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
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
 * keep the CPU awake while indexing works, stop it. Also whether
 * notifications show, and a way to Pinpointer's notification settings
 * (src/utils/NotificationAccess.ts).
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
                Log.w(TAG, "Android did not let indexing start in the foreground", e)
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

    /** The queue has no more work, or was paused. */
    @ReactMethod
    fun stop() {
        UiThreadUtil.runOnUiThread { IndexingForegroundService.instance?.stopNow() }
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

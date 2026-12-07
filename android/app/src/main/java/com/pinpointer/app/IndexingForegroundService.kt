package com.pinpointer.app

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import com.facebook.react.ReactApplication
import com.facebook.react.ReactInstanceEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import com.facebook.react.jstasks.HeadlessJsTaskEventListener

/**
 * Keeps indexing going after the person leaves the app (P25), with a quiet
 * notification: "Getting your photos ready · 1,240 of 7,800", a Pause button,
 * and a tap that opens the app.
 *
 * Two things stopped a backgrounded app's indexing. React Native fires JS
 * timers only while the activity is on screen or a headless task runs
 * (JavaTimerManager), and indexing waits on timers between pages and at every
 * gate, so it stalled within seconds of the person leaving. And phone makers
 * close or freeze apps in the background, far less often when they run a
 * foreground service. So this service:
 *
 *  - runs in the foreground with a low-importance notification (no sound, no
 *    pop-up), type mediaProcessing on Android 15+ and dataSync on 10–14
 *    (ForegroundNote.serviceTypeFor);
 *  - starts the headless JS task TASK_KEY, which keeps the timers firing and
 *    ends when IndexingService has no more work (src/services/ForegroundIndexing.ts);
 *  - holds a partial wake lock while indexing works, so it goes on with the
 *    screen off, and lets it go while indexing waits (a hot phone, a low
 *    battery, the charger rule with the app closed: DeviceGate). JS refreshes
 *    it every minute; if JS stops doing so, it lapses after AWAKE_TIMEOUT_MS.
 *
 * Android only lets an app start a foreground service while it is on screen,
 * so JS starts it (IndexingForegroundModule) while the app is open; it carries
 * on after the person leaves. Android 15+ allows such a service 6 hours a day
 * in the background (opening the app resets that): at the limit, onTimeout
 * stops it, and the work waits for the next app open or the charging-time job.
 *
 * When work is cut short, it comes back by itself where Android allows it
 * (CarryOn, plan step 4): the service is sticky, so Android starts it again
 * after closing the app; IndexingBootReceiver starts it after the phone
 * restarts or the app is updated; the charging-time job hands its work to it
 * when battery optimisation is off for Pinpointer. Such a start (ACTION_RESUME,
 * or no intent for Android's restart) runs the JS task with `resume`, which
 * picks the work up again without the app's screen. Where Android doesn't
 * allow the start (a restart on Android 12+, usually), the quiet "Tap to keep
 * reading your photos" note is left instead (KeepReadingNote); a tap on it
 * opens the app, which starts the service (resumeIfAsked).
 */
class IndexingForegroundService : Service(), HeadlessJsTaskEventListener {

    companion object {
        private const val TAG = "IndexingForeground"
        /** Must match KEEP_TASK_KEY in src/services/ForegroundIndexing.ts. */
        const val TASK_KEY = "PinpointerKeepIndexing"
        /** Must match FOREGROUND_EVENT in src/services/ForegroundIndexing.ts. */
        const val EVENT = "PinpointerForeground"
        const val ACTION_START = "com.pinpointer.app.action.KEEP_INDEXING"
        const val ACTION_PAUSE = "com.pinpointer.app.action.PAUSE_INDEXING"
        /** Started by Android's side, not by JS: work cut short carries on (resume()). */
        const val ACTION_RESUME = "com.pinpointer.app.action.RESUME_INDEXING"
        /** Why a resume happened, for the log. */
        private const val EXTRA_WHY = "com.pinpointer.app.extra.WHY"
        const val CHANNEL_ID = "indexing"
        const val NOTIFICATION_ID = 4712
        private const val WAKE_LOCK_TAG = "Pinpointer:indexing"
        /** A wake lock JS stops refreshing (every minute while indexing works) lets go by itself after this. */
        const val AWAKE_TIMEOUT_MS = 5L * 60 * 1000
        /** After Pause, JS pauses the queue and ends its task; the service stops by then anyway. */
        private const val PAUSE_GRACE_MS = 3_000L
        /** The cyan of the Pinpointer mark (PinMark's front pin), for the small icon. */
        const val ACCENT = 0xFF0E97AD.toInt()

        /** The running service, for IndexingForegroundModule. Main thread only. */
        @Volatile
        var instance: IndexingForegroundService? = null
            private set

        /** The last note JS asked for, so a start and every update show it. */
        @Volatile
        var note: ForegroundNote = ForegroundNote.FALLBACK

        /**
         * Starts the service to carry on with work that was cut short, from
         * Android's side (a phone restart, the charging-time job, the note).
         * The caller checks IndexingWork.shouldResume first. False when
         * Android refused the start.
         */
        fun resume(context: Context, why: String): Boolean {
            if (instance?.inForeground == true) return true
            return try {
                val intent = Intent(context, IndexingForegroundService::class.java)
                    .setAction(ACTION_RESUME)
                    .putExtra(EXTRA_WHY, why)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(intent)
                } else {
                    context.startService(intent)
                }
                true
            } catch (e: Exception) {
                // Android 12+: ForegroundServiceStartNotAllowedException.
                Log.w(TAG, "Android did not let indexing carry on ($why)", e)
                false
            }
        }

        /**
         * MainActivity.onResume: the app was opened from the "Tap to keep
         * reading" note, so the work starts again at once. On screen, Android
         * allows the start, and Android 15's daily clock has started over.
         */
        fun resumeIfAsked(activity: Activity) {
            val intent = activity.intent ?: return
            if (!intent.getBooleanExtra(KeepReadingNote.EXTRA_KEEP_READING, false)) return
            intent.removeExtra(KeepReadingNote.EXTRA_KEEP_READING)
            // Reopened from Recents, the old intent comes back with the extra: not a new tap.
            if ((intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return
            if (IndexingWork.shouldResume(activity)) resume(activity, "tap on the note")
        }

        /** Low importance: in the shade and the status bar, never a sound, a buzz or a pop-up. Android 8+. */
        fun ensureChannel(context: Context, name: String) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            val channel = NotificationChannel(CHANNEL_ID, name, NotificationManager.IMPORTANCE_LOW).apply {
                setShowBadge(false)
                enableVibration(false)
                enableLights(false)
                setSound(null, null)
            }
            // An existing channel keeps its settings; only its name follows the app's language.
            (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).createNotificationChannel(channel)
        }
    }

    private val handler = Handler(Looper.getMainLooper())
    private var wakeLock: PowerManager.WakeLock? = null
    private var reactContext: ReactContext? = null
    private var taskId: Int? = null
    /** In the foreground, with its notification showing. */
    var inForeground = false
        private set
    private var stopped = false
    /** The newest start, so stopping never cancels a start that came after it. */
    private var lastStartId = 0

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        instance = this
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        lastStartId = startId
        if (intent?.action == ACTION_PAUSE) {
            // The Pause button: JS pauses the queue and ends its task, which stops the service.
            // Nothing comes back by itself until the person opens the app (IndexingWork).
            IndexingWork.setPausedByPerson(this, true)
            tellJs("pause")
            handler.postDelayed({ stopNow() }, PAUSE_GRACE_MS)
            if (!inForeground) stopNow()
            return START_NOT_STICKY
        }
        // ACTION_RESUME: work cut short carries on, started from Android's side. No intent:
        // Android starting this sticky service again after it closed the app.
        val resuming = intent == null || intent.action == ACTION_RESUME
        if (resuming && !inForeground) {
            val why = intent?.getStringExtra(EXTRA_WHY) ?: "restarted by Android"
            if (!IndexingWork.shouldResume(this)) {
                Log.i(TAG, "Nothing to carry on ($why)")
                // Started with startForegroundService: Android wants the foreground before a stop.
                if (intent != null) goForeground()
                stopNow()
                return START_NOT_STICKY
            }
            Log.i(TAG, "Carrying on with indexing ($why)")
            // No word from JS in this process yet: the saved words, in the app's language.
            if (note === ForegroundNote.FALLBACK) note = IndexingWork.texts(this).startNote()
        }
        // JS starts the service only with work in the queue; a resume carries on with work left.
        IndexingWork.setLeft(this, true)
        // Into the foreground first, since Android stops an app whose service was started
        // with startForegroundService and doesn't.
        if (!goForeground()) return START_NOT_STICKY
        KeepReadingNote.cancel(this)
        setAwake(true)
        keepJsRunning(resuming)
        // Sticky: if Android closes the app, it starts this service again later (onStartCommand
        // without an intent), and the work carries on, or the note is left.
        return START_STICKY
    }

    /** Shows `note`. True when the service runs in the foreground. */
    private fun goForeground(): Boolean {
        if (inForeground) {
            showNote()
            return true
        }
        return try {
            val notification = buildNotification(note)
            val type = ForegroundNote.serviceTypeFor(Build.VERSION.SDK_INT)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, notification, type)
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
            inForeground = true
            stopped = false
            true
        } catch (e: Exception) {
            // Not allowed now (Android 12+ in the background, as when Android restarts the service;
            // Android 15 once the day's time is used up): the person can carry on with one tap.
            Log.w(TAG, "Android did not let indexing run in the foreground", e)
            tellJs("refused")
            KeepReadingNote.offer(this)
            stopNow()
            false
        }
    }

    /** Shows the latest note (JS updates it at most every 30 s, and at once when indexing starts or stops waiting). */
    fun showNote() {
        if (!inForeground || stopped) return
        try {
            (getSystemService(NOTIFICATION_SERVICE) as NotificationManager).notify(NOTIFICATION_ID, buildNotification(note))
        } catch (e: Exception) {
            Log.w(TAG, "Could not update the notification", e)
        }
    }

    /**
     * Keeps the CPU on while indexing works (true; JS repeats it every minute),
     * or lets the phone sleep while indexing waits (false).
     */
    fun setAwake(awake: Boolean) {
        if (awake && !stopped) {
            val lock = wakeLock
                ?: (getSystemService(POWER_SERVICE) as PowerManager)
                    .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, WAKE_LOCK_TAG)
                    .apply { setReferenceCounted(false) }
                    .also { wakeLock = it }
            // Not counted: acquiring again just starts the timeout over.
            lock.acquire(AWAKE_TIMEOUT_MS)
        } else {
            wakeLock?.let { if (it.isHeld) it.release() }
        }
    }

    /**
     * Leaves the foreground and stops; onDestroy ends the JS task and lets the
     * wake lock go. A start JS asked for after this one keeps the service
     * going, unless `always` (Android's time limit).
     */
    fun stopNow(always: Boolean = false) {
        if (stopped && !always) return
        stopped = true
        handler.removeCallbacksAndMessages(null)
        setAwake(false)
        if (inForeground) {
            stopForeground(STOP_FOREGROUND_REMOVE)
            inForeground = false
        }
        if (always) stopSelf() else stopSelf(lastStartId)
    }

    /**
     * Android 15+: the day's 6 hours of background work are used up, and the
     * service must stop within seconds. The work stops with it: without the
     * JS task, timers don't fire in the background. It goes on by itself when
     * the person opens the app (which resets Android's clock) or the
     * charging-time job runs.
     */
    override fun onTimeout(startId: Int, fgsType: Int) {
        Log.i(TAG, "Android's daily time for background work is used up: indexing waits for the app or the charger")
        IndexingWork.noteTimedOut(this)
        // One tap opens the app, which starts Android's clock over and the work again.
        KeepReadingNote.offer(this)
        tellJs("timeout")
        stopNow(always = true)
    }

    override fun onDestroy() {
        stopped = true
        handler.removeCallbacksAndMessages(null)
        wakeLock?.let { if (it.isHeld) it.release() }
        wakeLock = null
        endJsTask()
        if (instance === this) instance = null
        tellJs("stopped")
        super.onDestroy()
    }

    // ─── The headless task that keeps JS timers firing ──────────────────────

    /** `resume`: started from Android's side, so JS picks the work up again itself (runKeepAliveTask). */
    private fun keepJsRunning(resume: Boolean) {
        if (taskId != null) return
        val host = (application as ReactApplication).reactHost
        if (host == null) {
            Log.w(TAG, "No ReactHost: nothing to keep running")
            stopNow()
            return
        }
        val current = host.currentReactContext
        if (current != null) {
            startTask(current, resume)
        } else {
            // No app screen in this process (a restart): React Native starts without one.
            host.addReactInstanceEventListener(object : ReactInstanceEventListener {
                override fun onReactContextInitialized(context: ReactContext) {
                    host.removeReactInstanceEventListener(this)
                    startTask(context, resume)
                }
            })
            host.start()
        }
    }

    private fun startTask(context: ReactContext, resume: Boolean) {
        UiThreadUtil.runOnUiThread {
            if (stopped || taskId != null) return@runOnUiThread
            try {
                val tasks = HeadlessJsTaskContext.getInstance(context)
                tasks.addTaskEventListener(this)
                reactContext = context
                // Allowed in the foreground: the person is in the app when it starts.
                // No time limit: it ends when the queue has no more work.
                val data = Arguments.createMap().apply { putBoolean("resume", resume) }
                taskId = tasks.startTask(HeadlessJsTaskConfig(TASK_KEY, data, 0, true))
            } catch (e: Exception) {
                Log.w(TAG, "Could not keep JS running", e)
                stopNow()
            }
        }
    }

    override fun onHeadlessJsTaskStart(taskId: Int) = Unit

    override fun onHeadlessJsTaskFinish(taskId: Int) {
        // The queue has no more work (or was paused): done.
        if (taskId == this.taskId) {
            this.taskId = null
            stopNow()
        }
    }

    /** Ends the JS task if it still runs, so JS timers stop again with the app in the background. */
    private fun endJsTask() {
        val context = reactContext ?: return
        val id = taskId
        reactContext = null
        taskId = null
        try {
            val tasks = HeadlessJsTaskContext.getInstance(context)
            tasks.removeTaskEventListener(this)
            if (id != null && tasks.isTaskRunning(id)) tasks.finishTask(id)
        } catch (e: Exception) {
            Log.w(TAG, "Could not end the JS task", e)
        }
    }

    /** "pause", "timeout", "refused" or "stopped", to ForegroundIndexing.ts. */
    private fun tellJs(type: String) {
        try {
            val context = reactContext ?: (application as ReactApplication).reactHost?.currentReactContext ?: return
            if (!context.hasActiveReactInstance()) return
            context.emitDeviceEvent(EVENT, Arguments.createMap().apply { putString("type", type) })
        } catch (e: Exception) {
            Log.w(TAG, "Could not tell JS: $type", e)
        }
    }

    // ─── The notification ───────────────────────────────────────────────────

    private fun buildNotification(n: ForegroundNote): Notification {
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ensureChannel(this, n.channel)
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this).setPriority(Notification.PRIORITY_LOW)
        }
        builder
            .setSmallIcon(R.drawable.ic_notification)
            .setColor(ACCENT)
            .setContentTitle(n.title)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setLocalOnly(true)
            .setCategory(Notification.CATEGORY_PROGRESS)
            .addAction(Notification.Action.Builder(null, n.pause, pauseIntent()).build())
        if (n.text.isNotBlank()) builder.setContentText(n.text)
        openAppIntent()?.let { builder.setContentIntent(it) }
        n.bar()?.let { (max, done, noEnd) -> builder.setProgress(max, done, noEnd) }
        return builder.build()
    }

    private fun openAppIntent(): PendingIntent? {
        val launch = packageManager.getLaunchIntentForPackage(packageName) ?: return null
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
        return PendingIntent.getActivity(this, 0, launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    private fun pauseIntent(): PendingIntent = PendingIntent.getService(
        this,
        1,
        Intent(this, IndexingForegroundService::class.java).setAction(ACTION_PAUSE),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
}

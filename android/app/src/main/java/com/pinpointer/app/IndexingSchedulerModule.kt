package com.pinpointer.app

import android.app.ActivityManager
import android.app.job.JobInfo
import android.app.job.JobScheduler
import android.content.ComponentCallbacks2
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.res.Configuration
import android.os.BatteryManager
import android.os.PowerManager
import android.os.Build
import android.os.Process
import android.os.SystemClock
import android.util.Log
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

/**
 * Schedules IndexingJobService as a periodic job that only runs while the
 * phone is charging and the battery and storage aren't low, so a first sync
 * of thousands of photos never drains a weak battery.
 *
 * Also the phone's state for DeviceGate (battery, heat, memory), Android's
 * memory warnings for ModelMemory (on a real one, MemoryWarning, it tells JS,
 * which frees the big models and lets indexing wait a little), and how an
 * earlier process of the app ended, for IndexingRecovery.
 */
class IndexingSchedulerModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    companion object {
        const val JOB_ID = 4711
        private const val INTERVAL_MS = 6L * 60 * 60 * 1000 // at most every 6 hours
        private const val FLEX_MS = 2L * 60 * 60 * 1000
        /** Must match MEMORY_LOW_EVENT in src/services/ModelMemory.ts. */
        const val MEMORY_LOW_EVENT = "PinpointerMemoryLow"
        private const val TAG = "IndexingScheduler"
    }

    override fun getName() = "IndexingScheduler"

    private val memoryWarnings = object : ComponentCallbacks2 {
        override fun onTrimMemory(level: Int) {
            if (MemoryWarning.shouldFree(level)) tellJs(level)
        }

        @Deprecated("Deprecated in Java")
        @Suppress("DEPRECATION") // the level onLowMemory stands for; still sent before Android 14
        override fun onLowMemory() = tellJs(ComponentCallbacks2.TRIM_MEMORY_COMPLETE)

        override fun onConfigurationChanged(newConfig: Configuration) = Unit
    }

    init {
        reactContext.registerComponentCallbacks(memoryWarnings)
    }

    private fun tellJs(level: Int) {
        try {
            if (!reactApplicationContext.hasActiveReactInstance()) return
            Log.w(TAG, "Memory warning (level $level): asking JS to free the models")
            reactApplicationContext.emitDeviceEvent(MEMORY_LOW_EVENT, Arguments.createMap().apply { putInt("level", level) })
        } catch (e: Exception) {
            Log.w(TAG, "Could not pass on the memory warning", e)
        }
    }

    override fun invalidate() {
        try {
            reactApplicationContext.unregisterComponentCallbacks(memoryWarnings)
        } catch (e: Exception) {
            Log.w(TAG, "Could not stop listening for memory warnings", e)
        }
        super.invalidate()
    }

    private val scheduler: JobScheduler
        get() = reactApplicationContext.getSystemService(Context.JOB_SCHEDULER_SERVICE) as JobScheduler

    /**
     * Schedules the job unless it already is. Rescheduling would reset its
     * timer, so calling this on every app start is safe and cheap.
     * Resolves true when the job is (now) scheduled.
     */
    @ReactMethod
    fun schedule(promise: Promise) {
        try {
            if (scheduler.getPendingJob(JOB_ID) != null) {
                promise.resolve(true)
                return
            }
            val builder = JobInfo.Builder(JOB_ID, ComponentName(reactApplicationContext, IndexingJobService::class.java))
                .setRequiresCharging(true)
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_NONE)
                .setPeriodic(INTERVAL_MS, FLEX_MS)
                .setPersisted(true) // survives reboot (RECEIVE_BOOT_COMPLETED)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                builder.setRequiresBatteryNotLow(true).setRequiresStorageNotLow(true)
            }
            promise.resolve(scheduler.schedule(builder.build()) == JobScheduler.RESULT_SUCCESS)
        } catch (e: Exception) {
            promise.reject("SCHEDULE_FAILED", e)
        }
    }

    /** Stops background indexing (e.g. if the user turns it off). */
    @ReactMethod
    fun cancel(promise: Promise) {
        scheduler.cancel(JOB_ID)
        promise.resolve(true)
    }

    @ReactMethod
    fun isScheduled(promise: Promise) {
        promise.resolve(scheduler.getPendingJob(JOB_ID) != null)
    }

    /**
     * Battery level, charging, battery temperature and Android's thermal status
     * (API 29+, else -1), read without a listener (the battery broadcast is
     * sticky), plus Android's low-memory flag and the free memory. Indexing
     * pauses on a hot or nearly flat phone (services/DeviceGate) and frees its
     * models when memory is low (services/ModelMemory).
     */
    @ReactMethod
    fun getDeviceState(promise: Promise) {
        try {
            val ctx = reactApplicationContext
            val battery = ctx.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
            val level = battery?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
            val scale = battery?.getIntExtra(BatteryManager.EXTRA_SCALE, 100) ?: 100
            val status = battery?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
            val plugged = battery?.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) ?: 0
            val tenths = battery?.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, -1) ?: -1
            val power = ctx.getSystemService(Context.POWER_SERVICE) as PowerManager
            val state = Arguments.createMap()
            state.putInt("batteryPct", if (level >= 0 && scale > 0) level * 100 / scale else -1)
            state.putBoolean(
                "charging",
                plugged != 0 || status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL,
            )
            state.putDouble("temperatureC", if (tenths > 0) tenths / 10.0 else -1.0)
            state.putInt("thermalStatus", if (Build.VERSION.SDK_INT >= 29) power.currentThermalStatus else -1)
            val memory = ActivityManager.MemoryInfo()
            (ctx.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).getMemoryInfo(memory)
            state.putBoolean("lowMemory", memory.lowMemory)
            state.putInt("availMemMb", (memory.availMem / (1024 * 1024)).toInt())
            promise.resolve(state)
        } catch (e: Exception) {
            promise.reject("DEVICE_STATE", e.message, e)
        }
    }

    /** This process's id. Indexing notes it, so a later start can ask how this process ended (howProcessEnded). */
    @ReactMethod(isBlockingSynchronousMethod = true)
    fun processId(): Double = Process.myPid().toDouble()

    /**
     * How the app's process `pid` ended, from Android's own record (Android
     * 11+, ApplicationExitInfo): `reason` (ExitReasons), `at` (ms), `status`
     * (exit code or signal), `importance` (foreground, foreground service,
     * cached... at the time) and `description`; all null when there is no
     * record (Android 10 or older, a process still running, a phone that
     * restarted). Always `bootedAt`, when the phone last started (ms), so a
     * process the restart took can be told apart. A pid can be reused: the
     * newest record for it comes back, and the caller checks its time.
     */
    @ReactMethod
    fun howProcessEnded(pid: Double, promise: Promise) {
        try {
            val result = Arguments.createMap()
            result.putDouble("bootedAt", (System.currentTimeMillis() - SystemClock.elapsedRealtime()).toDouble())
            result.putNull("reason")
            result.putNull("at")
            result.putNull("status")
            result.putNull("importance")
            result.putNull("description")
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && pid > 0) {
                val activities = reactApplicationContext.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
                // null: this app's own records; newest first.
                val record = activities.getHistoricalProcessExitReasons(null, pid.toInt(), 1).firstOrNull()
                if (record != null) {
                    result.putString("reason", ExitReasons.nameOf(record.reason))
                    result.putDouble("at", record.timestamp.toDouble())
                    result.putInt("status", record.status)
                    result.putInt("importance", record.importance)
                    result.putString("description", record.description)
                }
            }
            promise.resolve(result)
        } catch (e: Exception) {
            promise.reject("EXIT_INFO", e.message, e)
        }
    }
}

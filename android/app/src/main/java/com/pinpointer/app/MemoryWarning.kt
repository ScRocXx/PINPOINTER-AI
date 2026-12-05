package com.pinpointer.app

import android.content.ComponentCallbacks2

/**
 * Which of Android's memory warnings (ComponentCallbacks2.onTrimMemory) make
 * indexing free its models and wait a little (src/services/ModelMemory.ts).
 *
 *  - RUNNING_LOW, RUNNING_CRITICAL: Pinpointer is running (on screen, or
 *    working) and the phone is short of memory.
 *  - MODERATE, COMPLETE: Pinpointer is in the background and near the front
 *    of the line to be closed; a smaller app is closed later.
 *
 * Not UI_HIDDEN (the person just left the app) or BACKGROUND (the app is in
 * the background list): indexing goes on then. Android 14 and later send only
 * those two, so there the low-memory flag that DeviceGate reads every 30 s
 * (IndexingSchedulerModule.getDeviceState) does this job.
 * Plain Kotlin, so it is tested on the JVM (MemoryWarningTest).
 */
object MemoryWarning {
    @Suppress("DEPRECATION") // not sent from Android 14 on; still sent before
    fun shouldFree(level: Int): Boolean = when (level) {
        ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW,
        ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL,
        ComponentCallbacks2.TRIM_MEMORY_MODERATE,
        ComponentCallbacks2.TRIM_MEMORY_COMPLETE -> true
        else -> false
    }
}

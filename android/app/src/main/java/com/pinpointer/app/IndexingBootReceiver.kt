package com.pinpointer.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log

/**
 * After the phone restarts or Pinpointer is updated, indexing that was cut
 * short carries on by itself (P25, plan step 4). Android lets an app start a
 * foreground service right after these two broadcasts, even from the
 * background. The service's types fit: Android 15+ forbids dataSync from a
 * restart, but allows mediaProcessing, which is what it uses there
 * (ForegroundNote.serviceTypeFor); Android 10–14 allow dataSync.
 *
 * Only when work was left and the person hadn't paused it (IndexingWork). If
 * Android still says no, the quiet "Tap to keep reading" note is left instead.
 * Some phone makers hold these broadcasts back from apps the person hasn't
 * allowed to start by themselves (Xiaomi's Autostart): there the charging-time
 * job and the next app open carry on, as before.
 */
class IndexingBootReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val why = when (intent.action) {
            Intent.ACTION_BOOT_COMPLETED -> "phone restarted"
            Intent.ACTION_MY_PACKAGE_REPLACED -> "app updated"
            else -> return
        }
        if (!IndexingWork.shouldResume(context)) return
        // Android 15's day of background time ran out earlier and the app hasn't been opened since.
        if (IndexingWork.dailyTimeUsedUp(context)) {
            KeepReadingNote.offer(context)
            return
        }
        Log.i(TAG, "Indexing was cut short ($why): carrying on")
        if (!IndexingForegroundService.resume(context, why)) KeepReadingNote.offer(context)
    }

    companion object {
        private const val TAG = "IndexingBoot"
    }
}

package com.pinpointer.app

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log

/**
 * The quiet "Tap to keep reading your photos" note: what Pinpointer leaves
 * when work was cut short and Android doesn't let it carry on by itself (a
 * restart of the service on Android 12+, Android 15's 6 hours a day used up,
 * the charging-time job's few minutes over). A tap opens the app, which
 * starts the indexing service again (MainActivity → IndexingForegroundService.resumeIfAsked):
 * a tap on our notification is one of the ways Android allows that.
 *
 * Same quiet channel as the indexing notification: no sound, no buzz, no
 * pop-up. One at a time (it replaces itself), gone with a tap, and once
 * swiped away it stays away for a day unless the app is opened (CarryOn).
 * It goes when the work starts again or is done.
 */
object KeepReadingNote {
    private const val TAG = "KeepReadingNote"
    const val NOTIFICATION_ID = 4713
    /** On the intent the note opens the app with: carry on reading. */
    const val EXTRA_KEEP_READING = "com.pinpointer.app.extra.KEEP_READING"
    /** Its own request code: PendingIntents that differ only in extras are the same one. */
    private const val REQUEST_CODE = 2

    /** Posts the note if CarryOn says so. Never throws. */
    fun offer(context: Context) {
        try {
            val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val now = System.currentTimeMillis()
            val showing = manager.activeNotifications.any { it.id == NOTIFICATION_ID }
            val offer = CarryOn.shouldOfferNote(
                workLeft = IndexingWork.isLeft(context),
                pausedByPerson = IndexingWork.isPausedByPerson(context),
                showing = showing,
                lastOfferedAt = IndexingWork.noteOfferedAt(context),
                now = now,
            )
            if (!offer) return
            val texts = IndexingWork.texts(context)
            val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                IndexingForegroundService.ensureChannel(context, texts.channel)
                Notification.Builder(context, IndexingForegroundService.CHANNEL_ID)
            } else {
                @Suppress("DEPRECATION")
                Notification.Builder(context).setPriority(Notification.PRIORITY_LOW)
            }
            builder
                .setSmallIcon(R.drawable.ic_notification)
                .setColor(IndexingForegroundService.ACCENT)
                .setContentTitle(texts.keepTitle)
                .setContentText(texts.keepText)
                .setAutoCancel(true)
                .setOnlyAlertOnce(true)
                .setLocalOnly(true)
                .setShowWhen(false)
            openIntent(context)?.let { builder.setContentIntent(it) }
            // Not shown without notification permission (Android 13+); nothing else depends on it.
            manager.notify(NOTIFICATION_ID, builder.build())
            IndexingWork.setNoteOfferedAt(context, now)
            Log.i(TAG, "Left a note to keep reading")
        } catch (e: Exception) {
            Log.w(TAG, "Could not leave the note", e)
        }
    }

    /** The work goes on again, or is done. */
    fun cancel(context: Context) {
        try {
            (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).cancel(NOTIFICATION_ID)
        } catch (e: Exception) {
            Log.w(TAG, "Could not remove the note", e)
        }
    }

    private fun openIntent(context: Context): PendingIntent? {
        val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
        launch.putExtra(EXTRA_KEEP_READING, true)
        return PendingIntent.getActivity(context, REQUEST_CODE, launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }
}

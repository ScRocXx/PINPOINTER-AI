package com.pinpointer.app

import android.util.Log
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import java.io.File

/**
 * What src/database/encryption.ts needs to open the search database
 * encrypted: the key (DatabaseKeyStore) and the files in the databases
 * folder (DatabaseFiles), for the one-time move from the old plain file.
 *
 * Every method is synchronous: the database opens synchronously the first
 * time any code asks for it, and must know its key and file by then. Each
 * call is quick (file checks, one Keystore unwrap per app start).
 */
class DatabaseKeyModule(reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {

    companion object {
        private const val TAG = "DatabaseKey"
    }

    override fun getName() = "DatabaseKey"

    /** The folder op-sqlite keeps databases in (it asks Android the same way). */
    private val dir: File
        get() = reactApplicationContext.getDatabasePath("pinpoint.db").parentFile
            ?: File(reactApplicationContext.applicationInfo.dataDir, "databases")

    /** The database key as 64 hex digits, or null when Android Keystore can't give one now. */
    @ReactMethod(isBlockingSynchronousMethod = true)
    fun getKey(): String? = DatabaseKeyStore.get(reactApplicationContext)

    /** JSON: free space and, for each name, whether the file is missing, empty, plain SQLite or other. */
    @ReactMethod(isBlockingSynchronousMethod = true)
    fun inspect(names: ReadableArray): String {
        val list = (0 until names.size()).mapNotNull { names.getString(it) }
        return DatabaseFiles.describe(dir, list)
    }

    /** Removes a database with its -wal, -shm and -journal files. */
    @ReactMethod(isBlockingSynchronousMethod = true)
    fun deleteDatabase(name: String): Boolean {
        if (!DatabaseFiles.isSafeName(name)) return false
        val gone = DatabaseFiles.delete(dir, name)
        if (!gone) Log.w(TAG, "Could not remove every file of $name")
        return gone
    }

    /** Renames a finished database in one step (see DatabaseFiles.rename). */
    @ReactMethod(isBlockingSynchronousMethod = true)
    fun renameDatabase(from: String, to: String): Boolean {
        if (!DatabaseFiles.isSafeName(from) || !DatabaseFiles.isSafeName(to)) return false
        return DatabaseFiles.rename(dir, from, to)
    }

    /** Tries of this version of the move left out of `max`. */
    @ReactMethod(isBlockingSynchronousMethod = true)
    fun moveTriesLeft(version: String, max: Double): Double =
        DatabaseKeyStore.moveTriesLeft(reactApplicationContext, version, max.toInt()).toDouble()

    /** Counts a try at the move; false once `max` tries of this version were made. */
    @ReactMethod(isBlockingSynchronousMethod = true)
    fun startMoveAttempt(version: String, max: Double): Boolean =
        DatabaseKeyStore.startMoveAttempt(reactApplicationContext, version, max.toInt())

    @ReactMethod(isBlockingSynchronousMethod = true)
    fun clearMoveAttempts(): Boolean = DatabaseKeyStore.clearMoveAttempts(reactApplicationContext)
}

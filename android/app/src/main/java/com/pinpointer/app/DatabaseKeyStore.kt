package com.pinpointer.app

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.util.Base64
import android.util.Log
import java.security.KeyStore
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * The key of the encrypted search database (SQLCipher), kept with Android Keystore.
 *
 * The database key is 32 random bytes, made once per install. It is stored
 * only wrapped: encrypted with AES-256-GCM under a key that Android Keystore
 * makes and keeps (inside the phone's secure hardware where it has one) and
 * never hands out. So the app's files, even copied off a rooted phone or a
 * backup, can't be opened anywhere else. (Backup is off as well.)
 *
 * If Keystore can't unwrap the key right now, [get] tries a few times and
 * then returns null for this start; the app then works without saving
 * (src/database/encryption.ts). Only when the Keystore key is plainly gone
 * (no key under our name, invalidated, or the stored copy damaged), or after
 * [MAX_FAILED_STARTS] starts in a row without a key, is a new key made: the
 * old database can then never be read again, so the app starts a new one.
 * Errors that could be either (Keystore saying it can't recover the key, a
 * failed tag check) count as a failed start: a new key a few starts late
 * costs little, a new key too early means reading every photo again.
 */
object DatabaseKeyStore {
    private const val TAG = "DatabaseKey"
    private const val KEYSTORE = "AndroidKeyStore"
    private const val ALIAS = "pinpointer.database.wrap"
    private const val PREFS = "pinpointer.database"
    private const val WRAPPED = "wrappedKey"
    private const val IV = "wrapIv"
    private const val FAILED_STARTS = "keyFailedStarts"
    private const val MOVE_VERSION = "moveVersion"
    private const val MOVE_ATTEMPTS = "moveAttempts"
    private const val MAX_FAILED_STARTS = 3
    private const val KEY_BYTES = 32
    private const val GCM_TAG_BITS = 128
    private const val TRIES = 3

    @Volatile
    private var cached: String? = null

    /** A start counts once towards [MAX_FAILED_STARTS], however often it asks for the key. */
    @Volatile
    private var failureCounted = false

    private sealed class Unwrapped {
        class Key(val hex: String) : Unwrapped()
        class Lost(val why: String) : Unwrapped()
        class Failed(val error: Exception) : Unwrapped()
    }

    private fun prefs(context: Context): SharedPreferences =
        context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /** The database key as 64 hex digits, or null when Keystore can't give one now. */
    @Synchronized
    fun get(context: Context): String? {
        cached?.let { return it }
        val prefs = prefs(context)
        val wrapped = prefs.getString(WRAPPED, null)
        val iv = prefs.getString(IV, null)
        if (wrapped != null && iv != null) {
            when (val result = unwrapWithRetries(wrapped, iv)) {
                is Unwrapped.Key -> {
                    if (prefs.getInt(FAILED_STARTS, 0) != 0) prefs.edit().putInt(FAILED_STARTS, 0).commit()
                    cached = result.hex
                    return result.hex
                }
                is Unwrapped.Lost -> Log.e(TAG, "The database key can't be read any more (${result.why}); making a new one")
                is Unwrapped.Failed -> {
                    var failed = prefs.getInt(FAILED_STARTS, 0)
                    if (!failureCounted) {
                        failed += 1
                        prefs.edit().putInt(FAILED_STARTS, failed).commit()
                        failureCounted = true
                    }
                    if (failed < MAX_FAILED_STARTS) {
                        Log.e(TAG, "Keystore could not unwrap the database key (start $failed in a row)", result.error)
                        return null
                    }
                    Log.e(TAG, "No database key for $failed starts in a row; making a new one", result.error)
                }
            }
        }
        val made = create(prefs) ?: return null
        cached = made
        return made
    }

    /**
     * Counts one try at moving the old plain database into the encrypted one.
     * False once [max] tries of this [version] of the move have been made, so a
     * move that keeps failing doesn't slow every start; a new version starts over.
     */
    @Synchronized
    fun startMoveAttempt(context: Context, version: String, max: Int): Boolean {
        val prefs = prefs(context)
        val attempts = moveAttempts(prefs, version)
        if (attempts >= max) return false
        return prefs.edit().putString(MOVE_VERSION, version).putInt(MOVE_ATTEMPTS, attempts + 1).commit()
    }

    /** How many tries of this [version] of the move are left out of [max]. */
    @Synchronized
    fun moveTriesLeft(context: Context, version: String, max: Int): Int =
        (max - moveAttempts(prefs(context), version)).coerceAtLeast(0)

    private fun moveAttempts(prefs: SharedPreferences, version: String): Int =
        if (prefs.getString(MOVE_VERSION, null) == version) prefs.getInt(MOVE_ATTEMPTS, 0) else 0

    @Synchronized
    fun clearMoveAttempts(context: Context): Boolean =
        prefs(context).edit().remove(MOVE_VERSION).remove(MOVE_ATTEMPTS).commit()

    private fun unwrapWithRetries(wrapped: String, iv: String): Unwrapped {
        var last: Unwrapped = Unwrapped.Failed(IllegalStateException("not tried"))
        for (attempt in 1..TRIES) {
            last = unwrap(wrapped, iv)
            if (last !is Unwrapped.Failed) return last
            if (attempt < TRIES) Thread.sleep(100L * attempt)
        }
        return last
    }

    private fun unwrap(wrapped: String, iv: String): Unwrapped = try {
        val keyStore = KeyStore.getInstance(KEYSTORE).apply { load(null) }
        val wrapKey = keyStore.getKey(ALIAS, null) as? SecretKey
        if (wrapKey == null) {
            Unwrapped.Lost("no Keystore key")
        } else {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, wrapKey, GCMParameterSpec(GCM_TAG_BITS, Base64.decode(iv, Base64.NO_WRAP)))
            val raw = cipher.doFinal(Base64.decode(wrapped, Base64.NO_WRAP))
            try {
                if (raw.size == KEY_BYTES) Unwrapped.Key(toHex(raw)) else Unwrapped.Lost("stored key has ${raw.size} bytes")
            } finally {
                raw.fill(0)
            }
        }
    } catch (e: Exception) {
        if (isKeyGone(e)) Unwrapped.Lost(e.javaClass.simpleName) else Unwrapped.Failed(e)
    }

    /**
     * Errors that surely mean the stored key can never be unwrapped again: the
     * Keystore key was invalidated, or what was stored is damaged (bad Base64).
     * Anything else may be Keystore having a bad moment, and only counts as a
     * failed start: UnrecoverableKeyException also covers Keystore not
     * answering, and a failed tag check can come from a flaky secure chip.
     */
    internal fun isKeyGone(e: Exception): Boolean =
        e is KeyPermanentlyInvalidatedException || e is IllegalArgumentException

    private fun create(prefs: SharedPreferences): String? {
        val raw = ByteArray(KEY_BYTES)
        try {
            val keyStore = KeyStore.getInstance(KEYSTORE).apply { load(null) }
            if (keyStore.containsAlias(ALIAS)) keyStore.deleteEntry(ALIAS)
            val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
            generator.init(
                KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256)
                    // No user authentication and no "unlocked device" rule: the charging-time
                    // job indexes while the screen is locked and needs the key then too.
                    .build(),
            )
            val wrapKey = generator.generateKey()
            SecureRandom().nextBytes(raw)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, wrapKey) }
            val wrapped = Base64.encodeToString(cipher.doFinal(raw), Base64.NO_WRAP)
            val iv = Base64.encodeToString(cipher.iv, Base64.NO_WRAP)
            val hex = toHex(raw)
            // Saved before any database uses it (commit, not apply), and read back once: a key
            // that can't be unwrapped again must never encrypt a database.
            val saved = prefs.edit().putString(WRAPPED, wrapped).putString(IV, iv).putInt(FAILED_STARTS, 0).commit()
            val again = (unwrap(wrapped, iv) as? Unwrapped.Key)?.hex
            if (!saved || again != hex) {
                Log.e(TAG, "The new database key could not be saved and read back (saved=$saved)")
                prefs.edit().remove(WRAPPED).remove(IV).commit()
                return null
            }
            Log.i(TAG, "Made a new database key")
            return hex
        } catch (e: Exception) {
            Log.e(TAG, "Could not make a database key", e)
            return null
        } finally {
            raw.fill(0)
        }
    }

    internal fun toHex(bytes: ByteArray): String {
        val digits = "0123456789abcdef"
        val out = CharArray(bytes.size * 2)
        bytes.forEachIndexed { i, b ->
            val v = b.toInt() and 0xff
            out[i * 2] = digits[v ushr 4]
            out[i * 2 + 1] = digits[v and 0x0f]
        }
        return String(out)
    }
}

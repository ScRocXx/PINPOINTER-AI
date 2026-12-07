package com.pinpointer.app

import java.io.File
import java.nio.file.Files
import java.security.KeyStoreException
import java.security.UnrecoverableKeyException
import javax.crypto.AEADBadTagException
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** The file steps of the one-time move to the encrypted database, on a real folder. */
class DatabaseFilesTest {
    private lateinit var dir: File

    @Before
    fun makeDir() {
        dir = Files.createTempDirectory("pinpointer-db").toFile()
    }

    @After
    fun removeDir() {
        dir.deleteRecursively()
    }

    private fun write(name: String, bytes: ByteArray) = File(dir, name).writeBytes(bytes)

    private val plainHeader = "SQLite format 3\u0000".toByteArray(Charsets.US_ASCII) + ByteArray(4080)

    @Test
    fun tellsPlainSqliteFromEncryptedAndMissing() {
        write("plain.db", plainHeader)
        write("secret.db", ByteArray(4096) { (it * 7 + 3).toByte() })
        write("empty.db", ByteArray(0))
        write("short.db", "SQLite".toByteArray())
        assertEquals(DatabaseFiles.Kind.PLAIN, DatabaseFiles.kind(dir, "plain.db"))
        assertEquals(DatabaseFiles.Kind.OTHER, DatabaseFiles.kind(dir, "secret.db"))
        assertEquals(DatabaseFiles.Kind.EMPTY, DatabaseFiles.kind(dir, "empty.db"))
        assertEquals(DatabaseFiles.Kind.OTHER, DatabaseFiles.kind(dir, "short.db"))
        assertEquals(DatabaseFiles.Kind.MISSING, DatabaseFiles.kind(dir, "nope.db"))
    }

    @Test
    fun countsTheLogInTheSize() {
        write("a.db", ByteArray(1000))
        write("a.db-wal", ByteArray(300))
        write("a.db-shm", ByteArray(32768))
        assertEquals(1300L, DatabaseFiles.bytes(dir, "a.db"))
        assertEquals(0L, DatabaseFiles.bytes(dir, "missing.db"))
    }

    @Test
    fun deletesTheDatabaseWithItsSideFiles() {
        listOf("a.db", "a.db-wal", "a.db-shm", "a.db-journal", "b.db").forEach { write(it, ByteArray(10)) }
        assertTrue(DatabaseFiles.delete(dir, "a.db"))
        assertEquals(listOf("b.db"), dir.list()!!.sorted())
        // Nothing there is fine too.
        assertTrue(DatabaseFiles.delete(dir, "a.db"))
    }

    @Test
    fun renamesAFinishedCopyAndClearsOldLogsOfTheNewName() {
        write("copy.db", ByteArray(4096) { 1 })
        write("copy.db-shm", ByteArray(10))
        // A log left from an earlier file of the same name must not be read into the copy.
        write("final.db-wal", ByteArray(500))
        write("final.db-shm", ByteArray(10))
        assertTrue(DatabaseFiles.rename(dir, "copy.db", "final.db"))
        assertEquals(listOf("final.db"), dir.list()!!.sorted())
        assertEquals(4096L, File(dir, "final.db").length())
    }

    @Test
    fun refusesToRenameAnUnfinishedCopyOrOverAnExistingDatabase() {
        write("copy.db", ByteArray(100))
        write("copy.db-journal", ByteArray(100))
        assertFalse("hot journal", DatabaseFiles.rename(dir, "copy.db", "final.db"))
        File(dir, "copy.db-journal").delete()
        write("copy.db-wal", ByteArray(100))
        assertFalse("unsaved log", DatabaseFiles.rename(dir, "copy.db", "final.db"))
        File(dir, "copy.db-wal").delete()
        write("final.db", ByteArray(10))
        assertFalse("target exists", DatabaseFiles.rename(dir, "copy.db", "final.db"))
        assertFalse("missing source", DatabaseFiles.rename(dir, "nope.db", "other.db"))
        assertTrue(File(dir, "copy.db").exists())
        assertEquals(10L, File(dir, "final.db").length())
    }

    @Test
    fun onlyBareFileNamesAreAccepted() {
        assertTrue(DatabaseFiles.isSafeName("pinpoint-encrypted.db"))
        assertFalse(DatabaseFiles.isSafeName("../shared_prefs/x.xml"))
        assertFalse(DatabaseFiles.isSafeName("a/b.db"))
        assertFalse(DatabaseFiles.isSafeName(""))
        assertFalse(DatabaseFiles.isSafeName(".hidden"))
        assertFalse(DatabaseFiles.isSafeName("a..db"))
    }

    @Test
    fun describesFilesAsJson() {
        write("pinpoint.db", plainHeader)
        val json = DatabaseFiles.describe(dir, listOf("pinpoint.db", "pinpoint-encrypted.db", "../x"))
        assertTrue(json, json.startsWith("{\"free\":"))
        assertTrue(json, json.contains("\"pinpoint.db\":{\"kind\":\"plain\",\"bytes\":4096}"))
        assertTrue(json, json.contains("\"pinpoint-encrypted.db\":{\"kind\":\"missing\",\"bytes\":0}"))
        assertFalse(json, json.contains("../x"))
    }

    @Test
    fun keyHexIsLowercaseAndTwoDigitsPerByte() {
        val bytes = ByteArray(32) { (it * 9 - 100).toByte() }
        val hex = DatabaseKeyStore.toHex(bytes)
        assertEquals(64, hex.length)
        assertTrue(hex.matches(Regex("^[0-9a-f]{64}$")))
        assertEquals("9ca5aeb7", hex.substring(0, 8))
    }

    @Test
    fun onlyAGoneKeyIsReplaced() {
        assertTrue(DatabaseKeyStore.isKeyGone(IllegalArgumentException("bad base-64")))
        // Keystore being busy, or an error that may be one, is not a reason to throw the
        // database away at once: these count as a failed start (a new key after three).
        assertFalse(DatabaseKeyStore.isKeyGone(UnrecoverableKeyException("Failed to obtain information about key")))
        assertFalse(DatabaseKeyStore.isKeyGone(AEADBadTagException("tag mismatch")))
        assertFalse(DatabaseKeyStore.isKeyGone(KeyStoreException("system error")))
        assertFalse(DatabaseKeyStore.isKeyGone(IllegalStateException("not ready")))
    }
}

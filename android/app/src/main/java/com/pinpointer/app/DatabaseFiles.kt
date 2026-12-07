package com.pinpointer.app

import java.io.File
import java.io.FileInputStream

/**
 * The search database's files in the app's databases folder, for the one-time
 * move from the old plain file to the encrypted one (src/database/encryption.ts).
 *
 * A SQLite database is a main file plus files next to it: `-wal` and `-shm`
 * (write-ahead log) or `-journal`. They belong to the main file by name, so
 * they are always removed together, and a name is cleared of leftovers before
 * a new database takes it (an old `-wal` next to a new file would be read
 * into it). Plain Kotlin on java.io.File: JVM-tested (DatabaseFilesTest).
 */
object DatabaseFiles {
    val SIDE_FILES = listOf("-wal", "-shm", "-journal")

    /** What a database file is, judged by its first 16 bytes. */
    enum class Kind(val label: String) {
        MISSING("missing"),
        /** There, but nothing written yet (SQLite creates the file on open). */
        EMPTY("empty"),
        /** Plain SQLite: starts with "SQLite format 3". */
        PLAIN("plain"),
        /** Anything else: an encrypted database (SQLCipher starts with random salt) or a damaged file. */
        OTHER("other"),
    }

    private val SQLITE_HEADER = "SQLite format 3\u0000".toByteArray(Charsets.US_ASCII)

    /** Only bare file names: no folders, so nothing outside the databases folder can be touched. */
    private val SAFE_NAME = Regex("^[A-Za-z0-9][A-Za-z0-9._-]*$")

    fun isSafeName(name: String): Boolean = SAFE_NAME.matches(name) && !name.contains("..")

    fun kind(dir: File, name: String): Kind {
        val file = File(dir, name)
        if (!file.isFile) return Kind.MISSING
        if (file.length() == 0L) return Kind.EMPTY
        val head = ByteArray(SQLITE_HEADER.size)
        val read = try {
            FileInputStream(file).use { input -> readFully(input, head) }
        } catch (e: Exception) {
            return Kind.OTHER
        }
        return if (read == head.size && head.contentEquals(SQLITE_HEADER)) Kind.PLAIN else Kind.OTHER
    }

    /** The main file and its log, in bytes: about what a full copy needs. */
    fun bytes(dir: File, name: String): Long =
        listOf(name, "$name-wal", "$name-journal").sumOf { File(dir, it).let { f -> if (f.isFile) f.length() else 0L } }

    /** Removes the database and its side files. True when none of them is left. */
    fun delete(dir: File, name: String): Boolean {
        val all = listOf(name) + SIDE_FILES.map { name + it }
        all.forEach { File(dir, it).delete() }
        return all.none { File(dir, it).exists() }
    }

    /**
     * Renames a finished database `from` to `to` in one step. Refused when
     * `from` is missing, still has a journal (an unfinished write), or `to`
     * already exists. Leftover side files of `to` are removed first, so the
     * renamed file never picks up an old log.
     */
    fun rename(dir: File, from: String, to: String): Boolean {
        val source = File(dir, from)
        val target = File(dir, to)
        if (!source.isFile || target.exists()) return false
        if (File(dir, "$from-journal").exists() || File(dir, "$from-wal").let { it.isFile && it.length() > 0 }) return false
        SIDE_FILES.forEach { File(dir, to + it).delete() }
        if (SIDE_FILES.any { File(dir, to + it).exists() }) return false
        if (!source.renameTo(target)) return false
        SIDE_FILES.forEach { File(dir, from + it).delete() }
        return true
    }

    /** Free space for a copy, in bytes. */
    fun freeBytes(dir: File): Long = (if (dir.isDirectory) dir else dir.parentFile ?: dir).usableSpace

    /** `{"free":N,"files":{"name":{"kind":"plain","bytes":N},…}}` for the names asked about. */
    fun describe(dir: File, names: List<String>): String {
        val files = names.filter { isSafeName(it) }.joinToString(",") { name ->
            "\"$name\":{\"kind\":\"${kind(dir, name).label}\",\"bytes\":${bytes(dir, name)}}"
        }
        return "{\"free\":${freeBytes(dir)},\"files\":{$files}}"
    }

    private fun readFully(input: FileInputStream, into: ByteArray): Int {
        var total = 0
        while (total < into.size) {
            val n = input.read(into, total, into.size - total)
            if (n < 0) break
            total += n
        }
        return total
    }
}

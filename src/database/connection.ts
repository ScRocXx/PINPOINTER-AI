/**
 * Database connection management: singleton handle, schema setup,
 * capability flags (FTS5 / sqlite-vec), and teardown.
 */
import { open } from '@op-engineering/op-sqlite';
import { AppLogger } from '../utils/AppLogger';
import { seedFileStateFromIndex } from './fileState';
import { maskSensitiveData } from '../utils/DataMasking';
import { SEARCH_TAIL_MARK, visibleContent, withSearchTail } from '../utils/SearchKeys';
import { chooseDatabase, openConnection, openFirstConnection, type DatabaseMode, type DatabaseTarget } from './encryption';

// ─── Singleton DB ───────────────────────────────────────────────────────────

let _db: ReturnType<typeof open> | null = null;

/**
 * Which file the connections open, and its key (encryption.ts). Chosen once,
 * at the first getDb(), which also does the one-time move of an old plain
 * database into the encrypted one, whoever asks first (the app, the
 * charging-time job, the indexing service Android restarted, the bench).
 */
let _target: DatabaseTarget | null = null;

const target = (): DatabaseTarget => {
  if (!_target) _target = chooseDatabase();
  return _target;
};

/** Internal accessor for the singleton connection. Opens lazily. */
export const getDb = (): ReturnType<typeof open> => {
  if (!_db) {
    _db = openFirstConnection(target());
  }
  return _db;
};

/**
 * A second connection, for reads that may take a while (photo look-alike
 * search scans every vector). Its async execute() runs on op-sqlite's own
 * thread, so the JS thread stays free to draw; WAL lets it read while
 * indexing writes on the main connection. Opened on first use, after
 * setupDatabase() has created the tables.
 */
let _readDb: ReturnType<typeof open> | null = null;

export const getReadDb = (): ReturnType<typeof open> => {
  if (!_readDb) {
    const main = getDb(); // chooses and checks the file first
    // An in-memory database exists only on its own connection.
    _readDb = target().mode === 'memory' ? main : openConnection(target());
  }
  return _readDb;
};

/** encrypted (normal), plain (no key from Android Keystore yet), or memory (nothing saved this start). */
export const getDatabaseMode = (): DatabaseMode => target().mode;

/**
 * True when nothing is saved this start (Android Keystore gave no key for the
 * encrypted database). Indexing then waits for the next start instead of
 * reading photos into memory.
 */
export const isDatabaseTemporary = (): boolean => getDatabaseMode() === 'memory';

/** @internal Test helper: choose the file again at the next getDb(). */
export const __resetDatabaseTarget = () => {
  _target = null;
};

export const closeDatabase = () => {
  if (_readDb) {
    const readDb = _readDb;
    _readDb = null;
    // In tests open() hands back the same object for the same name.
    if (readDb !== _db) {
      try {
        readDb.close();
      } catch (e) {
        AppLogger.warn('DB', 'Failed to close the read connection', e);
      }
    }
  }
  if (_db) {
    try {
      _db.close();
      _db = null;
      AppLogger.info('DB', 'Database Connection Closed safely');
    } catch (e) {
      AppLogger.error('DB', 'Failed to close database safely', e);
    }
  }
};

// ─── Capability flags ───────────────────────────────────────────────────────
// Set during setupDatabase(); read by search.ts and vectors.ts.

let _ftsAvailable = false;
let _vecAvailable = false;

/** True when the FTS5 virtual table was created successfully. */
export const isFtsAvailable = (): boolean => _ftsAvailable;

/** True when the sqlite-vec virtual table was created successfully. */
export const isVecAvailable = (): boolean => _vecAvailable;

// ─── Schema Setup ───────────────────────────────────────────────────────────

/**
 * FTS5 tokenizer that keeps Indian-script vowel signs inside words.
 * unicode61's default categories ("L* N* Co") leave out combining marks
 * (Mn, Mc), so बिल was split at its vowel sign. Older SQLite builds without
 * the `categories` option fall back to plain unicode61.
 */
const INDIC_TOKENIZER = `unicode61 categories 'L* N* Co Mn Mc'`;

const createFtsTable = (db: ReturnType<typeof open>) => {
  try {
    db.executeSync(`
      CREATE VIRTUAL TABLE IF NOT EXISTS fts_index USING fts5(
        content,
        filePath UNINDEXED,
        tokenize = "${INDIC_TOKENIZER}"
      );
    `);
  } catch (e) {
    AppLogger.warn('DB', 'FTS5 categories option unsupported, using plain unicode61:', e);
    db.executeSync(`
      CREATE VIRTUAL TABLE IF NOT EXISTS fts_index USING fts5(
        content,
        filePath UNINDEXED,
        tokenize = 'unicode61'
      );
    `);
  }
};

export const setupDatabase = () => {
  try {
    const db = getDb();

    // Enable WAL mode for 2-3x faster concurrent reads/writes during sync
    try { db.executeSync('PRAGMA journal_mode=WAL;'); } catch { }
    // No flush to storage on every commit: in WAL mode a commit still survives
    // the app being killed (only a power cut can lose the last few, which are
    // read again), and indexing commits several times a photo, plus the
    // reader's "working on" note (IndexingRecovery) around every native read.
    try { db.executeSync('PRAGMA synchronous=NORMAL;'); } catch { }

    // Main data table — always required
    db.executeSync(`
      CREATE TABLE IF NOT EXISTS document_index (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT,
        content TEXT,
        filePath TEXT UNIQUE,
        type TEXT DEFAULT 'IMAGE',
        detection_type TEXT DEFAULT 'TEXT',
        timestamp INTEGER
      );
    `);

    // Add columns if upgrading from old schema (safe to run even if column exists)
    try { db.executeSync(`ALTER TABLE document_index ADD COLUMN title TEXT;`); } catch { }
    try { db.executeSync(`ALTER TABLE document_index ADD COLUMN type TEXT DEFAULT 'IMAGE';`); } catch { }
    try { db.executeSync(`ALTER TABLE document_index ADD COLUMN detection_type TEXT DEFAULT 'TEXT';`); } catch { }
    try { db.executeSync(`ALTER TABLE document_index ADD COLUMN timestamp INTEGER;`); } catch { }
    try { db.executeSync(`ALTER TABLE document_index ADD COLUMN page_count INTEGER DEFAULT 0;`); } catch { }
    try { db.executeSync(`ALTER TABLE document_index ADD COLUMN pdf_status TEXT DEFAULT 'PENDING';`); } catch { }

    // Try FTS5 (may not be compiled into this SQLite build)
    try {
      createFtsTable(db);

      db.executeSync(`
        CREATE TRIGGER IF NOT EXISTS fts_insert AFTER INSERT ON document_index BEGIN
          INSERT INTO fts_index(rowid, content, filePath)
          VALUES (NEW.id, NEW.content, NEW.filePath);
        END;
      `);

      db.executeSync(`
        CREATE TRIGGER IF NOT EXISTS fts_delete AFTER DELETE ON document_index BEGIN
          DELETE FROM fts_index WHERE rowid = OLD.id;
        END;
      `);

      db.executeSync(`
        CREATE TRIGGER IF NOT EXISTS fts_update AFTER UPDATE OF content ON document_index BEGIN
          DELETE FROM fts_index WHERE rowid = OLD.id;
          INSERT INTO fts_index(rowid, content, filePath)
          VALUES (NEW.id, NEW.content, NEW.filePath);
        END;
      `);

      _ftsAvailable = true;
      AppLogger.info('DB', 'Database Ready (FTS5 enabled)');
    } catch (ftsError) {
      _ftsAvailable = false;
      AppLogger.warn('DB', 'FTS5 not available, using LIKE fallback:', ftsError);
      AppLogger.info('DB', 'Database Ready (LIKE mode)');
    }

    // ─── sqlite-vec Vector Index ───────────────────────────────────────
    try {
      db.executeSync(`
        CREATE VIRTUAL TABLE IF NOT EXISTS vec_index USING vec0(
          document_id INTEGER PRIMARY KEY,
          embedding float[512]
        );
      `);
      _vecAvailable = true;
      AppLogger.info('DB', 'Vector index ready (sqlite-vec enabled)');
    } catch (vecError) {
      _vecAvailable = false;
      AppLogger.warn('DB', 'sqlite-vec not available:', vecError);
    }

    runMigrations();
  } catch (error) {
    AppLogger.error('DB', 'Setup Failed:', error);
  }
};

// ─── Versioned migrations ───────────────────────────────────────────────────
// PRAGMA user_version records the last migration applied. Each migration runs
// once, in its own transaction; add new ones to the end, never edit old ones.
// (The CREATE/ALTER statements above predate this and stay idempotent.)

/** Rows read at a time when re-masking (a phone held ~16,000; all at once held all their text in memory). */
const REMASK_PAGE = 500;

/**
 * Masks stored text and titles again with the current rules (migrations 5, 6,
 * 7), a page of rows at a time. A row whose words change gets its search tail
 * rebuilt from the masked words, so no key made from the number stays behind
 * (a shape key of "3O12345678l" is most of the account number). The
 * fts_update trigger keeps the FTS table in step.
 */
const remaskStoredText = (): void => {
  const db = getDb();
  for (let after = 0; ;) {
    const rows = (db.executeSync(
      'SELECT id, title, content FROM document_index WHERE id > ? ORDER BY id LIMIT ?',
      [after, REMASK_PAGE],
    )?.rows ?? []) as Array<{ id: number; title: string | null; content: string | null }>;
    if (rows.length === 0) return;
    for (const r of rows) {
      const title = r.title == null ? null : maskSensitiveData(r.title);
      let content = r.content;
      if (r.content != null) {
        const words = visibleContent(r.content);
        const masked = maskSensitiveData(words);
        // The tail is built from the title too, so a title that changes rebuilds it as well.
        if (masked !== words || title !== r.title) {
          content = r.content.includes(SEARCH_TAIL_MARK) ? withSearchTail(masked, title) : masked;
        }
      }
      if (content !== r.content) db.executeSync('UPDATE document_index SET content = ? WHERE id = ?;', [content, r.id]);
      if (title !== r.title) db.executeSync('UPDATE document_index SET title = ? WHERE id = ?;', [title, r.id]);
    }
    after = rows[rows.length - 1].id;
  }
};

interface Migration {
  version: number;
  name: string;
  up: () => void;
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'per-file indexing state',
    up: () => {
      const db = getDb();
      db.executeSync(`
        CREATE TABLE IF NOT EXISTS files (
          uri TEXT PRIMARY KEY,
          kind TEXT NOT NULL,
          mtime INTEGER,
          ocr_status TEXT NOT NULL DEFAULT 'pending',
          embed_status TEXT NOT NULL DEFAULT 'pending',
          embed_model TEXT,
          attempts INTEGER NOT NULL DEFAULT 0,
          last_error TEXT,
          updated_at INTEGER
        ) WITHOUT ROWID;
      `);
      db.executeSync('CREATE INDEX IF NOT EXISTS files_embed_status ON files(embed_status);');
      seedFileStateFromIndex(_vecAvailable);
    },
  },
  {
    version: 2,
    name: 'Indian-language search keys and tokenizer',
    up: () => {
      const db = getDb();
      // 1. Re-mask (Indian digits are now caught) and add the search tail of
      //    sound keys and concept ids to every row. The fts_update trigger
      //    keeps the old FTS table in step while this runs.
      const rows = (db.executeSync('SELECT id, title, content FROM document_index;')?.rows ?? []) as Array<{
        id: number; title: string | null; content: string | null;
      }>;
      for (const r of rows) {
        const current = r.content ?? '';
        const masked = maskSensitiveData(current);
        const next = masked.trim() ? withSearchTail(masked, r.title) : masked;
        if (next !== current) {
          db.executeSync('UPDATE document_index SET content = ? WHERE id = ?;', [next, r.id]);
        }
      }
      // 2. Rebuild FTS with the Indian-script tokenizer.
      if (_ftsAvailable) {
        db.executeSync('DROP TABLE IF EXISTS fts_index;');
        createFtsTable(db);
        db.executeSync('INSERT INTO fts_index(rowid, content, filePath) SELECT id, content, filePath FROM document_index;');
      }
    },
  },
  {
    version: 3,
    name: 'when each photo was taken',
    up: () => {
      const db = getDb();
      try {
        db.executeSync('ALTER TABLE document_index ADD COLUMN taken_at INTEGER;');
      } catch {
        // Already there.
      }
      db.executeSync('CREATE INDEX IF NOT EXISTS document_taken_at ON document_index(taken_at);');
      // Rows indexed before: the file time sync recorded is the best guess
      // (photos: seconds from MediaStore; PDFs: ms from the file system).
      db.executeSync(`UPDATE document_index SET taken_at = (
          SELECT CASE WHEN f.kind = 'IMAGE' THEN f.mtime * 1000 ELSE f.mtime END
          FROM files f WHERE f.uri = document_index.filePath)
        WHERE taken_at IS NULL;`);
    },
  },
  {
    version: 4,
    name: 'file fingerprints for duplicates',
    up: () => {
      const db = getDb();
      try {
        db.executeSync('ALTER TABLE files ADD COLUMN fingerprint TEXT;');
      } catch {
        // Already there.
      }
      db.executeSync('CREATE INDEX IF NOT EXISTS files_fingerprint ON files(fingerprint);');
    },
  },
  {
    version: 5,
    name: 'mask spaced and +91 mobile numbers',
    // maskPhone now catches 98765 43210, +91 98765 43210 … (a real phone held
    // hundreds of them in full).
    up: () => remaskStoredText(),
  },
  {
    version: 6,
    name: 'mask numbers OCR misread a digit of',
    // maskSensitiveData now reads "4746 9769 1O85" as the Aadhaar it is.
    up: () => remaskStoredText(),
  },
  {
    version: 7,
    name: 'mask bank account, card and PNR numbers',
    // maskSensitiveData now hides account numbers the paper labels ("A/c No",
    // "खाता संख्या") or prints next to an IFSC code, card numbers and Aadhaar
    // VIDs, and PNRs. The Redmi test (Nov 2026) found a long number (account,
    // PNR, reference) in full in about 600 of its 15,931 stored texts.
    up: () => remaskStoredText(),
  },
  {
    version: 8,
    name: 'indexing state',
    // Where the full photo check stopped (it was in AsyncStorage, apart from
    // the files it describes), the file a reader is working on, and the
    // record of each indexing run (indexingState.ts).
    up: () => {
      getDb().executeSync(`
        CREATE TABLE IF NOT EXISTS indexing_state (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at INTEGER
        ) WITHOUT ROWID;
      `);
    },
  },
  {
    version: 9,
    name: 'new photo search model (PE-Core)',
    // Vectors from another model can't be compared with the new one's, and
    // photos that used up their tries on the old model deserve new ones. Only
    // the photo-search stage starts again: the words stay.
    up: () => {
      const db = getDb();
      if (_vecAvailable) db.executeSync('DELETE FROM vec_index;');
      db.executeSync(`
        UPDATE files SET embed_status = 'pending', embed_model = NULL, attempts = 0, last_error = NULL
        WHERE kind = 'IMAGE' AND ocr_status = 'done' AND embed_status IN ('done', 'failed');
      `);
    },
  },
];

/** The schema version this build expects. */
export const SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;

/** Current PRAGMA user_version (0 for a database that predates migrations). */
export const getSchemaVersion = (): number => {
  try {
    const row = getDb().executeSync('PRAGMA user_version;')?.rows?.[0] as { user_version?: number } | undefined;
    return typeof row?.user_version === 'number' ? row.user_version : 0;
  } catch {
    return 0;
  }
};

const runMigrations = () => {
  const db = getDb();
  let current = getSchemaVersion();
  for (const migration of MIGRATIONS) {
    if (migration.version <= current) continue;
    try {
      db.executeSync('BEGIN TRANSACTION;');
      migration.up();
      db.executeSync(`PRAGMA user_version = ${migration.version};`);
      db.executeSync('COMMIT;');
      current = migration.version;
      AppLogger.info('DB', `Migration ${migration.version} applied (${migration.name})`);
    } catch (e) {
      try { db.executeSync('ROLLBACK;'); } catch { }
      AppLogger.error('DB', `Migration ${migration.version} failed (${migration.name})`, e);
      return; // later migrations may depend on this one
    }
  }
};

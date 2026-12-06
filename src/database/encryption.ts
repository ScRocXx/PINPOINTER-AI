/**
 * The search database is encrypted on the phone: SQLCipher, built into
 * op-sqlite by `"sqlcipher": true` in package.json. Its key is 32 random
 * bytes made once per install and kept wrapped by Android Keystore (native
 * DatabaseKeyModule / DatabaseKeyStore), so the file can't be read off the
 * phone, not even from a copy of every app file.
 *
 * Files in the app's databases folder:
 *   pinpoint-encrypted.db   the database (encrypted)
 *   pinpoint-encrypting.db  the encrypted copy while the old file is moved;
 *                           renamed to pinpoint-encrypted.db only once it is
 *                           complete and checked
 *   pinpoint.db             the database before encryption (plain SQLite).
 *                           Moved once, then deleted. Also used, plain, when
 *                           Keystore gives no key on a phone that has never
 *                           had an encrypted database.
 *
 * The move copies everything (rows, word index, photo vectors, the schema
 * version), so nothing is read again. Any step can be cut off (the app
 * killed, the phone turned off) and the next start carries on safely: the
 * old file is deleted only after the checked copy is renamed into place,
 * and a half-made copy is thrown away and made again.
 *
 * Every connection is opened through openConnection(), which sets the key
 * and CIPHER_SETTINGS itself (op-sqlite's `encryptionKey` option would use
 * the key as a passphrase, with slow key stretching at every open). So
 * op-sqlite logs "Encryption key is missing for SQLCipher" at each open:
 * expected, not a problem.
 */
import { NativeModules } from 'react-native';
import { open } from '@op-engineering/op-sqlite';
import { AppLogger } from '../utils/AppLogger';

type DB = ReturnType<typeof open>;

export const PLAIN_DB = 'pinpoint.db';
export const ENCRYPTED_DB = 'pinpoint-encrypted.db';
export const ENCRYPTING_DB = 'pinpoint-encrypting.db';

/**
 * How every connection to the encrypted file is set up after its key.
 * NEVER change these without re-encrypting existing databases: a phone's
 * file opens only with exactly the settings it was written with, and the
 * app would have to start a new one (reading every photo again).
 *
 * SQLCipher 4's settings, except that pages are checked with HMAC-SHA256
 * instead of SHA-512: phone chips compute SHA-256 in hardware and SHA-512
 * not, and a photo look-alike search reads every vector page (on a 57 MB
 * test copy that search took about half as long as with SHA-512). The key
 * is a raw 256-bit key (`x'…'`), so there is no passphrase stretching at
 * open; the KDF setting only derives the page-check key.
 */
export const CIPHER_SETTINGS: readonly string[] = [
  'cipher_compatibility = 4',
  'cipher_hmac_algorithm = HMAC_SHA256',
  'cipher_kdf_algorithm = PBKDF2_HMAC_SHA256',
];

/** Bump to let phones whose move gave up try again (after fixing why it failed). */
export const MOVE_VERSION = 'v1';
/** Tries of one move version before the app stops trying (each try costs seconds at start). */
export const MAX_MOVE_ATTEMPTS = 5;
/** Room the copy needs beyond the old file's own size. */
export const MOVE_SPARE_BYTES = 16 * 1024 * 1024;

export type DatabaseMode = 'encrypted' | 'plain' | 'memory';

export interface DatabaseTarget {
  /** encrypted: ENCRYPTED_DB with its key; plain: PLAIN_DB; memory: nothing saved (this start only). */
  mode: DatabaseMode;
  name: string;
  /** 64 hex digits for 'encrypted', otherwise null. */
  key: string | null;
}

const PLAIN_TARGET: DatabaseTarget = { mode: 'plain', name: PLAIN_DB, key: null };
const MEMORY_TARGET: DatabaseTarget = { mode: 'memory', name: 'pinpoint-temporary.db', key: null };

type FileKind = 'missing' | 'empty' | 'plain' | 'other';

interface Inspection {
  free: number;
  files: Record<string, { kind: FileKind; bytes: number }>;
}

/** The native module (DatabaseKeyModule.kt). Absent in Jest, the browser preview and the search bench. */
interface DatabaseKeyNative {
  getKey(): string | null;
  inspect(names: string[]): string;
  deleteDatabase(name: string): boolean;
  renameDatabase(from: string, to: string): boolean;
  moveTriesLeft(version: string, max: number): number;
  startMoveAttempt(version: string, max: number): boolean;
  clearMoveAttempts(): boolean;
}

const native = (): DatabaseKeyNative | null =>
  (NativeModules.DatabaseKey as DatabaseKeyNative | undefined) ?? null;

const KEY_SHAPE = /^[0-9a-f]{64}$/;

/** The key as SQLCipher's raw-key literal (hex digits need no escaping). */
const rawKey = (key: string): string => `x'${key}'`;

const isNotADatabase = (e: unknown): boolean => /not a database/i.test(String((e as Error)?.message ?? e));

/** Applies the key (own file only; an attached one gets it from ATTACH … KEY) and CIPHER_SETTINGS. */
const unlock = (db: DB, key: string, schema?: string): void => {
  if (!schema) db.executeSync(`PRAGMA key = "${rawKey(key)}"`);
  for (const setting of CIPHER_SETTINGS) db.executeSync(`PRAGMA ${schema ? `${schema}.` : ''}${setting}`);
};

/** A connection to `target`, keyed when encrypted. Throws when the file can't be opened. */
export const openConnection = (target: DatabaseTarget): DB => {
  if (target.mode === 'memory') return open({ name: target.name, location: ':memory:' });
  const db = open({ name: target.name });
  if (target.mode === 'encrypted' && target.key) {
    try {
      unlock(db, target.key);
    } catch (e) {
      try { db.close(); } catch { }
      throw e;
    }
  }
  return db;
};

// ─── What to do at this start ───────────────────────────────────────────────

type Plan =
  | { action: 'open'; target: DatabaseTarget; cleanUp: string[] }
  | { action: 'move'; key: string; files: Inspection; cleanUp: string[] };

const kindOf = (files: Inspection, name: string): FileKind => files.files[name]?.kind ?? 'missing';
const bytesOf = (files: Inspection, name: string): number => files.files[name]?.bytes ?? 0;

const readKey = (mod: DatabaseKeyNative): string | null => {
  try {
    const key = mod.getKey();
    if (key === null || key === undefined) return null;
    if (KEY_SHAPE.test(key)) return key;
    AppLogger.error('DB', 'The database key has the wrong shape');
  } catch (e) {
    AppLogger.error('DB', 'Could not get the database key', e);
  }
  return null;
};

const readFiles = (mod: DatabaseKeyNative): Inspection | null => {
  try {
    const parsed = JSON.parse(mod.inspect([PLAIN_DB, ENCRYPTED_DB, ENCRYPTING_DB])) as Inspection;
    return parsed && typeof parsed.free === 'number' && parsed.files ? parsed : null;
  } catch (e) {
    AppLogger.error('DB', 'Could not look at the database files', e);
    return null;
  }
};

const enoughRoom = (files: Inspection): boolean => files.free >= bytesOf(files, PLAIN_DB) + MOVE_SPARE_BYTES;

const triesLeft = (mod: DatabaseKeyNative): boolean => {
  try {
    return mod.moveTriesLeft(MOVE_VERSION, MAX_MOVE_ATTEMPTS) > 0;
  } catch {
    return false;
  }
};

/** An old plain file is there, nothing encrypted yet, and the move may run now. */
const moveDue = (mod: DatabaseKeyNative, files: Inspection): boolean =>
  kindOf(files, ENCRYPTED_DB) === 'missing' && kindOf(files, PLAIN_DB) === 'plain' && enoughRoom(files) && triesLeft(mod);

/** Decides from the key and the files; changes nothing. */
const plan = (mod: DatabaseKeyNative): Plan => {
  const key = readKey(mod);
  const files = readFiles(mod);
  // Without knowing which files are there, any choice could hide the index or
  // leave a plain copy: nothing is saved this start, nothing is deleted.
  if (!files) return { action: 'open', target: MEMORY_TARGET, cleanUp: [] };
  const has = (name: string) => kindOf(files, name) !== 'missing';

  if (has(ENCRYPTED_DB)) {
    // Encrypted already. Leftovers of a move that was cut off after the rename go.
    const cleanUp = [PLAIN_DB, ENCRYPTING_DB].filter(has);
    // Without the key this start nothing is saved: never a new plain file next to the encrypted one.
    return { action: 'open', target: key ? { mode: 'encrypted', name: ENCRYPTED_DB, key } : MEMORY_TARGET, cleanUp };
  }
  const halfMade = has(ENCRYPTING_DB) ? [ENCRYPTING_DB] : [];
  if (!key) {
    // Leftover side files of a removed plain file go before a new one is made.
    return { action: 'open', target: PLAIN_TARGET, cleanUp: [...halfMade, ...(has(PLAIN_DB) ? [] : [PLAIN_DB])] };
  }
  if (kindOf(files, PLAIN_DB) === 'plain') {
    if (moveDue(mod, files)) return { action: 'move', key, files, cleanUp: halfMade };
    return { action: 'open', target: PLAIN_TARGET, cleanUp: halfMade };
  }
  // A new install (or an old file that never got anything written).
  return { action: 'open', target: { mode: 'encrypted', name: ENCRYPTED_DB, key }, cleanUp: [...halfMade, PLAIN_DB, ENCRYPTED_DB] };
};

// ─── Checking a copy ────────────────────────────────────────────────────────

interface Snapshot {
  userVersion: number;
  /** Row count of every stored table (the word index's and sqlite-vec's tables included). */
  tables: Record<string, number>;
  /** A few photo vectors as hex: they show the vector table's pages still line up. */
  vectors: Record<string, string>;
}

const rowsOf = (result: unknown): Array<Record<string, unknown>> =>
  ((result as { rows?: Array<Record<string, unknown>> } | null)?.rows ?? []);

const quoteName = (name: string) => `"${name.replace(/"/g, '""')}"`;

const snapshot = (db: DB): Snapshot => {
  const userVersion = Number(rowsOf(db.executeSync('PRAGMA user_version'))[0]?.user_version ?? 0);
  const names = rowsOf(
    db.executeSync("SELECT name FROM sqlite_schema WHERE type = 'table' AND rootpage > 0 ORDER BY name"),
  ).map(r => String(r.name));
  const tables: Record<string, number> = {};
  for (const name of names) {
    tables[name] = Number(rowsOf(db.executeSync(`SELECT COUNT(*) AS n FROM ${quoteName(name)}`))[0]?.n ?? -1);
  }
  const vectors: Record<string, string> = {};
  if (names.includes('vec_index_rowids')) {
    try {
      const ids = [
        ...rowsOf(db.executeSync('SELECT document_id FROM vec_index ORDER BY document_id LIMIT 2')),
        ...rowsOf(db.executeSync('SELECT document_id FROM vec_index ORDER BY document_id DESC LIMIT 1')),
      ].map(r => Number(r.document_id));
      for (const id of ids) {
        const row = rowsOf(db.executeSync('SELECT hex(embedding) AS e FROM vec_index WHERE document_id = ?', [id]))[0];
        vectors[String(id)] = String(row?.e ?? '');
      }
    } catch (e) {
      AppLogger.warn('DB', 'Could not read sample photo vectors to compare', e);
    }
  }
  return { userVersion, tables, vectors };
};

/** What differs between the original and the copy, or null when they match. */
const difference = (before: Snapshot, after: Snapshot): string | null => {
  if (before.userVersion !== after.userVersion) return `schema version ${before.userVersion} → ${after.userVersion}`;
  for (const name of new Set([...Object.keys(before.tables), ...Object.keys(after.tables)])) {
    if (before.tables[name] !== after.tables[name]) return `${name}: ${before.tables[name]} rows → ${after.tables[name]}`;
  }
  for (const id of Object.keys(before.vectors)) {
    if (before.vectors[id] !== after.vectors[id]) return `photo vector ${id} differs`;
  }
  return null;
};

// ─── The move ───────────────────────────────────────────────────────────────

/**
 * Copies the plain database into a new encrypted file, checks the copy the
 * way the app will open it, renames it into place and deletes the old file.
 * False (old file untouched, half-made copy removed) when anything fails;
 * the old file is then used for now and the move tried again next start.
 */
const moveToEncrypted = (mod: DatabaseKeyNative, key: string, files: Inspection): boolean => {
  if (!mod.startMoveAttempt(MOVE_VERSION, MAX_MOVE_ATTEMPTS)) return false;
  const started = Date.now();
  let plain: DB | null = null;
  try {
    plain = open({ name: PLAIN_DB });
    const before = snapshot(plain);
    const path = plain.getDbPath();
    if (!path.endsWith(PLAIN_DB)) throw new Error(`unexpected database path ${path}`);
    const copyPath = path.slice(0, path.length - PLAIN_DB.length) + ENCRYPTING_DB;
    plain.executeSync('ATTACH DATABASE ? AS encrypted KEY ?', [copyPath, rawKey(key)]);
    unlock(plain, key, 'encrypted');
    plain.executeSync("SELECT sqlcipher_export('encrypted')");
    // sqlcipher_export copies tables, indexes, triggers and virtual tables, not the schema version.
    plain.executeSync(`PRAGMA encrypted.user_version = ${Math.floor(before.userVersion)}`);
    plain.executeSync('DETACH DATABASE encrypted');
    plain.close();
    plain = null;

    const copy = openConnection({ mode: 'encrypted', name: ENCRYPTING_DB, key });
    let after: Snapshot;
    try {
      after = snapshot(copy);
    } finally {
      copy.close();
    }
    const diff = difference(before, after);
    if (diff) throw new Error(`the encrypted copy differs: ${diff}`);
    if (!mod.renameDatabase(ENCRYPTING_DB, ENCRYPTED_DB)) throw new Error('could not rename the encrypted copy into place');
  } catch (e) {
    AppLogger.error('DB', 'Could not encrypt the database; using it as it is for now', e);
    if (plain) {
      try { plain.close(); } catch { }
    }
    mod.deleteDatabase(ENCRYPTING_DB);
    return false;
  }
  // The checked copy is in place: from here on the old file is only in the way.
  if (!mod.deleteDatabase(PLAIN_DB)) AppLogger.warn('DB', 'Could not remove every old database file; trying again next start');
  mod.clearMoveAttempts();
  AppLogger.info('DB', `Database encrypted in ${Date.now() - started} ms (${Math.round(bytesOf(files, PLAIN_DB) / 1e5) / 10} MB)`);
  return true;
};

// ─── At start ───────────────────────────────────────────────────────────────

/** Which database to open, after the one-time move when it is due. Never throws. */
export const chooseDatabase = (): DatabaseTarget => {
  const mod = native();
  if (!mod) return PLAIN_TARGET; // no Keystore here: plain SQLite as before
  try {
    const next = plan(mod);
    next.cleanUp.forEach(name => mod.deleteDatabase(name));
    if (next.action === 'open') {
      if (next.target.mode === 'memory') {
        AppLogger.error('DB', 'The encrypted database can’t be opened this start (no key, or its files unknown): nothing is saved until the next start');
      } else if (next.target.mode === 'plain') {
        AppLogger.warn('DB', 'Using the database unencrypted for now');
      }
      return next.target;
    }
    return moveToEncrypted(mod, next.key, next.files) ? { mode: 'encrypted', name: ENCRYPTED_DB, key: next.key } : PLAIN_TARGET;
  } catch (e) {
    AppLogger.error('DB', 'Could not choose the database', e);
    return PLAIN_TARGET;
  }
};

/**
 * The first connection to `target`, checked. An encrypted file its key no
 * longer opens (Android Keystore lost the key, so a new one was made) can
 * never be read again by anyone: it is replaced by a new, empty one, and the
 * photos are read again.
 */
export const openFirstConnection = (target: DatabaseTarget): DB => {
  const db = openConnection(target);
  if (target.mode !== 'encrypted') return db;
  try {
    db.executeSync('SELECT COUNT(*) AS n FROM sqlite_schema');
    return db;
  } catch (e) {
    if (!isNotADatabase(e)) throw e;
    try { db.close(); } catch { }
    AppLogger.error('DB', 'The encrypted database does not open with this phone’s key any more; starting a new one', e);
    native()?.deleteDatabase(target.name);
    return openConnection(target);
  }
};

/**
 * True when this start will encrypt the old database first (a few seconds,
 * once). Looks at the files only, never at Keystore, so the first frame
 * doesn't wait for the key (without one the move waits, and the note shows
 * for a moment only).
 */
export const isMovePending = (): boolean => {
  const mod = native();
  if (!mod) return false;
  try {
    const files = readFiles(mod);
    return files !== null && moveDue(mod, files);
  } catch {
    return false;
  }
};

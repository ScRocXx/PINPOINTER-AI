/**
 * Tests for src/database/encryption.ts: which file each start opens, and the
 * one-time move of an old plain database into the encrypted one.
 *
 * The op-sqlite mock behaves like SQLCipher where it matters here: a written
 * file opens only with its own key and cipher settings (anything else throws
 * "file is not a database"), a new file takes the key it is first written
 * with, and `ATTACH … KEY ?` + `sqlcipher_export()` copies the rows but not
 * the schema version. A fake DatabaseKey native module hands out the key and
 * looks at, deletes and renames the files the way DatabaseKeyModule.kt does,
 * over the mock's files (`__file`, `__deleteFile`, `__renameFile`).
 *
 * A start of the app = closeDatabase() + __resetDatabaseTarget(), then the
 * first database call.
 */
import { NativeModules } from 'react-native';
import { __deleteFile, __file, __renameFile, __resetAll, MockDB, open } from '@op-engineering/op-sqlite';
import {
  __resetDatabaseTarget,
  closeDatabase,
  getDatabaseMode,
  getDb,
  getReadDb,
  isDatabaseTemporary,
  setupDatabase,
} from '../connection';
import {
  CIPHER_SETTINGS,
  ENCRYPTED_DB,
  ENCRYPTING_DB,
  MAX_MOVE_ATTEMPTS,
  MOVE_SPARE_BYTES,
  MOVE_VERSION,
  PLAIN_DB,
  isMovePending,
} from '../encryption';
import { getDocumentByPath, getIndexedCount, indexDocument } from '../documents';
import { getEmbedding, getEmbeddingCount, indexEmbedding } from '../vectors';
import { getReadyCounts, markEmbedDone, markOcrDone, noteFileSeen } from '../fileState';
import { readIndexingState, writeIndexingState } from '../indexingState';
import { searchDocuments } from '../search';
import { AppLogger } from '../../utils/AppLogger';

interface MockFile {
  name: string;
  cipher: { key: string; settings: Record<string, string> } | null;
  userVersion: number;
  vectors: Array<{ document_id: number; embedding: Uint8Array }>;
  executeSync(sql: string, params?: unknown[]): { rows: Array<Record<string, unknown>> };
  close(): void;
  __kind(): 'empty' | 'plain' | 'other';
  __bytes(): number;
  _sqlcipherExport(target: MockFile, cipher: MockFile['cipher']): void;
}

/* eslint-disable @typescript-eslint/no-shadow */
declare module '@op-engineering/op-sqlite' {
  // Test-only exports of __mocks__/op-sqlite.js (see search.test.ts for __resetAll).
  export const __file: (name: string) => MockFile | undefined;
  export const __deleteFile: (name: string) => boolean;
  export const __renameFile: (from: string, to: string) => boolean;
  export const MockDB: { prototype: MockFile };
}
/* eslint-enable @typescript-eslint/no-shadow */

const KEY = '0123456789abcdef'.repeat(4);
const NEW_KEY = 'fedcba9876543210'.repeat(4);
const raw = (key: string) => `x'${key}'`;

/** What every encrypted file must be written with (encryption.ts CIPHER_SETTINGS). */
const PINNED = { cipher_compatibility: '4', cipher_hmac_algorithm: 'HMAC_SHA256', cipher_kdf_algorithm: 'PBKDF2_HMAC_SHA256' };

/** DatabaseKeyModule.kt over the mock's files, with the key and free space as the test sets them. */
interface FakeNative {
  key: string | null;
  free: number;
  attempts: number;
  attemptsVersion: string | null;
  renameWorks: boolean;
  deletesWork: boolean;
  getKey: jest.Mock<string | null, []>;
  inspect: jest.Mock<string, [string[]]>;
  deleteDatabase: jest.Mock<boolean, [string]>;
  renameDatabase: jest.Mock<boolean, [string, string]>;
  moveTriesLeft: jest.Mock<number, [string, number]>;
  startMoveAttempt: jest.Mock<boolean, [string, number]>;
  clearMoveAttempts: jest.Mock<boolean, []>;
}

const makeFakeNative = (): FakeNative => {
  const fake: FakeNative = {
    key: KEY,
    free: 1e9,
    attempts: 0,
    attemptsVersion: null as string | null,
    renameWorks: true,
    deletesWork: true,
    getKey: jest.fn(() => fake.key),
    inspect: jest.fn((names: string[]) =>
      JSON.stringify({
        free: fake.free,
        files: Object.fromEntries(
          names.map(name => {
            const file = __file(name);
            return [name, file ? { kind: file.__kind(), bytes: file.__bytes() } : { kind: 'missing', bytes: 0 }];
          }),
        ),
      }),
    ),
    deleteDatabase: jest.fn((name: string) => {
      if (!fake.deletesWork) return false;
      __deleteFile(name);
      return true;
    }),
    renameDatabase: jest.fn((from: string, to: string) => fake.renameWorks && __renameFile(from, to)),
    moveTriesLeft: jest.fn((version: string, max: number) =>
      Math.max(0, max - (fake.attemptsVersion === version ? fake.attempts : 0)),
    ),
    startMoveAttempt: jest.fn((version: string, max: number) => {
      const used = fake.attemptsVersion === version ? fake.attempts : 0;
      if (used >= max) return false;
      fake.attemptsVersion = version;
      fake.attempts = used + 1;
      return true;
    }),
    clearMoveAttempts: jest.fn(() => {
      fake.attempts = 0;
      fake.attemptsVersion = null;
      return true;
    }),
  };
  return fake;
};

const modules = NativeModules as Record<string, unknown>;
let fake: FakeNative;

/** The app's process ends: the next database call is a new start. */
const endStart = () => {
  closeDatabase();
  __resetDatabaseTarget();
};

/** A start of the app with (or without) the native module. */
const start = (withNative = true) => {
  endStart();
  if (withNative) modules.DatabaseKey = fake;
  else delete modules.DatabaseKey;
  setupDatabase();
};

const vector = (seed: number) => Float32Array.from({ length: 8 }, (_, i) => seed + i / 10);

/** Where the old install's full photo check stopped (indexing_state). */
const CURSOR = 'content://media/external/images/media/4711';

/** An install from before encryption: plain pinpoint.db with photos, a paper, vectors, file states and the photo check's place. */
const makeOldDatabase = () => {
  start(false);
  const photo1 = indexDocument(null, 'Electricity bill amount 1240', '/photos/bill.jpg', 'IMAGE', 'TEXT')!;
  const photo2 = indexDocument(null, 'image', '/photos/dog.jpg', 'IMAGE', 'OBJECT')!;
  indexDocument('Ration card', 'ration card family', '/docs/ration.pdf', 'DOCUMENT', 'TEXT');
  indexEmbedding(photo1, vector(1));
  indexEmbedding(photo2, vector(2));
  for (const uri of ['/photos/bill.jpg', '/photos/dog.jpg']) {
    noteFileSeen(uri, 'IMAGE', 1);
    markOcrDone(uri);
    markEmbedDone(uri);
  }
  noteFileSeen('/docs/ration.pdf', 'DOCUMENT', 1);
  markOcrDone('/docs/ration.pdf', 'DOCUMENT');
  writeIndexingState('gallery_cursor', CURSOR);
  const before = {
    documents: getIndexedCount(),
    vectors: getEmbeddingCount(),
    ready: getReadyCounts(),
    version: Number(getDb().executeSync('PRAGMA user_version').rows[0].user_version),
    photo1,
    photo2,
  };
  endStart();
  expect(__file(PLAIN_DB)?.__kind()).toBe('plain');
  return before;
};

/** An encrypted install with one photo, made with `key`. Forgets the native calls it took. */
const makeEncryptedDatabase = (key = KEY) => {
  fake.key = key;
  start();
  indexDocument(null, 'Gas bill', '/photos/gas.jpg', 'IMAGE', 'TEXT');
  endStart();
  expect(__file(ENCRYPTED_DB)?.__kind()).toBe('other');
  Object.values(fake).forEach(value => {
    if (jest.isMockFunction(value)) value.mockClear();
  });
};

const userVersion = () => Number(getDb().executeSync('PRAGMA user_version').rows[0].user_version);

beforeEach(() => {
  jest.restoreAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  endStart();
  __resetAll();
  delete modules.DatabaseKey;
  fake = makeFakeNative();
});

afterEach(() => {
  endStart();
  delete modules.DatabaseKey;
  jest.restoreAllMocks();
});

describe('the cipher settings', () => {
  it('are pinned: a phone’s file opens only with the settings it was written with', () => {
    // Changing these makes every phone's database unreadable (and every photo read
    // again): only together with a move that re-encrypts the old files.
    expect(CIPHER_SETTINGS).toEqual([
      'cipher_compatibility = 4',
      'cipher_hmac_algorithm = HMAC_SHA256',
      'cipher_kdf_algorithm = PBKDF2_HMAC_SHA256',
    ]);
    expect([PLAIN_DB, ENCRYPTED_DB, ENCRYPTING_DB]).toEqual(['pinpoint.db', 'pinpoint-encrypted.db', 'pinpoint-encrypting.db']);
  });
});

describe('a new install', () => {
  it('starts encrypted, with the Keystore key as a raw key and the pinned settings', () => {
    start();
    indexDocument(null, 'Water bill 300', '/photos/water.jpg', 'IMAGE', 'TEXT');

    expect(getDatabaseMode()).toBe('encrypted');
    expect(isDatabaseTemporary()).toBe(false);
    const file = __file(ENCRYPTED_DB)!;
    expect(file.__kind()).toBe('other');
    expect(file.cipher).toEqual({ key: raw(KEY), settings: PINNED });
    expect(__file(PLAIN_DB)).toBeUndefined();
    // The read connection opens the same file with the same key.
    expect(getReadDb().executeSync('SELECT COUNT(*) AS n FROM sqlite_schema').rows[0].n).toBeGreaterThan(0);
    expect(searchDocuments('water').map(d => d.filePath)).toEqual(['/photos/water.jpg']);
  });

  it('opens the same file again at the next start', () => {
    makeEncryptedDatabase();
    start();
    expect(getDatabaseMode()).toBe('encrypted');
    expect(getIndexedCount()).toBe(1);
    expect(fake.deleteDatabase).not.toHaveBeenCalledWith(ENCRYPTED_DB);
  });

  it('can’t be opened with another key, a passphrase, or SQLCipher’s default settings', () => {
    makeEncryptedDatabase();
    const tries: Array<(db: MockFile) => void> = [
      db => db.executeSync(`PRAGMA key = "${raw(NEW_KEY)}"`),
      // op-sqlite's own encryptionKey option: the hex digits as a passphrase
      db => db.executeSync(`PRAGMA key = '${KEY}'`),
      // the right key without the pinned settings
      db => db.executeSync(`PRAGMA key = "${raw(KEY)}"`),
      () => {}, // no key at all
    ];
    for (const unlock of tries) {
      const db = open({ name: ENCRYPTED_DB }) as unknown as MockFile;
      unlock(db);
      expect(() => db.executeSync('PRAGMA user_version')).toThrow('file is not a database');
      db.close();
    }
  });

  it('is not a move: nothing to wait for on the first frame', () => {
    modules.DatabaseKey = fake;
    expect(isMovePending()).toBe(false);
  });
});

describe('moving an old plain database', () => {
  it('copies every row, vector and file state and the schema version, then deletes the old file', () => {
    const before = makeOldDatabase();
    modules.DatabaseKey = fake;
    expect(isMovePending()).toBe(true);
    const info = jest.spyOn(AppLogger, 'info');

    start();

    expect(getDatabaseMode()).toBe('encrypted');
    expect(__file(PLAIN_DB)).toBeUndefined();
    expect(__file(ENCRYPTING_DB)).toBeUndefined();
    expect(__file(ENCRYPTED_DB)?.cipher).toEqual({ key: raw(KEY), settings: PINNED });
    expect(getIndexedCount()).toBe(before.documents);
    expect(getEmbeddingCount()).toBe(before.vectors);
    expect(getReadyCounts()).toEqual(before.ready);
    expect(userVersion()).toBe(before.version);
    expect(Array.from(getEmbedding(before.photo1)!)).toEqual(Array.from(vector(1)));
    expect(Array.from(getEmbedding(before.photo2)!)).toEqual(Array.from(vector(2)));
    expect(getDocumentByPath('/docs/ration.pdf')?.title).toBe('Ration card');
    expect(searchDocuments('electricity').map(d => d.filePath)).toEqual(['/photos/bill.jpg']);
    // Nothing is read again: every file is already done, and the photo check carries on where it was.
    expect(readIndexingState('gallery_cursor')).toBe(CURSOR);
    expect(noteFileSeen('/photos/bill.jpg', 'IMAGE', 1)).toEqual({ ocr: false, embed: false });
    expect(noteFileSeen('/docs/ration.pdf', 'DOCUMENT', 1)).toEqual({ ocr: false, embed: false });
    expect(fake.clearMoveAttempts).toHaveBeenCalled();
    expect(info).toHaveBeenCalledWith('DB', expect.stringMatching(/^Database encrypted in \d+ ms \([\d.]+ MB\)$/));
    // The next start just opens it.
    expect(isMovePending()).toBe(false);
    start();
    expect(getDatabaseMode()).toBe('encrypted');
    expect(getIndexedCount()).toBe(before.documents);
  });

  it('throws away a copy that lost a row, keeps the old file, and tries again next start', () => {
    const before = makeOldDatabase();
    const realExport = MockDB.prototype._sqlcipherExport;
    const lossy = jest.spyOn(MockDB.prototype, '_sqlcipherExport').mockImplementation(function (this: MockFile, target, cipher) {
      realExport.call(this, target, cipher);
      target.vectors.pop();
    });
    const error = jest.spyOn(AppLogger, 'error');

    start();

    expect(getDatabaseMode()).toBe('plain');
    expect(error).toHaveBeenCalledWith('DB', expect.stringContaining('Could not encrypt'), expect.objectContaining({
      message: expect.stringContaining('vec_index_rowids'),
    }));
    expect(__file(ENCRYPTING_DB)).toBeUndefined();
    expect(__file(ENCRYPTED_DB)).toBeUndefined();
    expect(__file(PLAIN_DB)?.__kind()).toBe('plain');
    expect(getEmbeddingCount()).toBe(before.vectors);
    expect(fake.attempts).toBe(1);

    lossy.mockRestore();
    start();
    expect(getDatabaseMode()).toBe('encrypted');
    expect(getEmbeddingCount()).toBe(before.vectors);
    expect(fake.attempts).toBe(0);
  });

  it('catches a photo vector that changed on the way', () => {
    makeOldDatabase();
    const realExport = MockDB.prototype._sqlcipherExport;
    jest.spyOn(MockDB.prototype, '_sqlcipherExport').mockImplementation(function (this: MockFile, target, cipher) {
      realExport.call(this, target, cipher);
      target.vectors[0].embedding[0] = 255 - target.vectors[0].embedding[0];
    });
    start();
    expect(getDatabaseMode()).toBe('plain');
    expect(__file(ENCRYPTING_DB)).toBeUndefined();
    expect(__file(PLAIN_DB)?.__kind()).toBe('plain');
  });

  it('keeps the old file when the checked copy can’t be renamed into place', () => {
    const before = makeOldDatabase();
    fake.renameWorks = false;
    start();
    expect(getDatabaseMode()).toBe('plain');
    expect(__file(ENCRYPTING_DB)).toBeUndefined();
    expect(__file(ENCRYPTED_DB)).toBeUndefined();
    expect(getIndexedCount()).toBe(before.documents);
  });

  it('cut off while copying: the half-made copy is thrown away and made again', () => {
    const before = makeOldDatabase();
    // What a start killed during sqlcipher_export leaves behind.
    const half = open({ name: ENCRYPTING_DB }) as unknown as MockFile;
    half.executeSync(`PRAGMA key = "${raw(KEY)}"`);
    half.executeSync('PRAGMA user_version = 3');
    half.close();
    fake.attemptsVersion = MOVE_VERSION;
    fake.attempts = 1;

    start();

    expect(fake.deleteDatabase).toHaveBeenCalledWith(ENCRYPTING_DB);
    expect(getDatabaseMode()).toBe('encrypted');
    expect(getIndexedCount()).toBe(before.documents);
    expect(userVersion()).toBe(before.version);
    expect(__file(PLAIN_DB)).toBeUndefined();
  });

  it('cut off after the rename: the old file is deleted at the next start', () => {
    const before = makeOldDatabase();
    fake.deletesWork = false;
    const warn = jest.spyOn(AppLogger, 'warn');
    start();
    expect(getDatabaseMode()).toBe('encrypted');
    expect(__file(PLAIN_DB)?.__kind()).toBe('plain');
    expect(warn).toHaveBeenCalledWith('DB', expect.stringContaining('Could not remove every old database file'));

    fake.deletesWork = true;
    start();
    expect(__file(PLAIN_DB)).toBeUndefined();
    expect(getDatabaseMode()).toBe('encrypted');
    expect(getIndexedCount()).toBe(before.documents);
  });

  it('waits for room: without space for the copy the old file is used, and no try is counted', () => {
    makeOldDatabase();
    const bytes = __file(PLAIN_DB)!.__bytes();
    fake.free = bytes + MOVE_SPARE_BYTES - 1;
    modules.DatabaseKey = fake;
    expect(isMovePending()).toBe(false);
    start();
    expect(getDatabaseMode()).toBe('plain');
    expect(fake.startMoveAttempt).not.toHaveBeenCalled();

    fake.free = bytes + MOVE_SPARE_BYTES;
    start();
    expect(getDatabaseMode()).toBe('encrypted');
  });

  it(`gives up after ${MAX_MOVE_ATTEMPTS} tries (a move that keeps crashing), until the move version changes`, () => {
    const before = makeOldDatabase();
    fake.attemptsVersion = MOVE_VERSION;
    fake.attempts = MAX_MOVE_ATTEMPTS;
    modules.DatabaseKey = fake;
    expect(isMovePending()).toBe(false);
    start();
    expect(getDatabaseMode()).toBe('plain');
    expect(getIndexedCount()).toBe(before.documents);
    expect(__file(ENCRYPTING_DB)).toBeUndefined();

    fake.attemptsVersion = 'an older version';
    start();
    expect(getDatabaseMode()).toBe('encrypted');
    expect(getIndexedCount()).toBe(before.documents);
  });

  it('waits for the key: without one the old file is used as it is', () => {
    const before = makeOldDatabase();
    fake.key = null;
    start();
    expect(getDatabaseMode()).toBe('plain');
    expect(getIndexedCount()).toBe(before.documents);
    expect(__file(ENCRYPTED_DB)).toBeUndefined();
    expect(fake.startMoveAttempt).not.toHaveBeenCalled();

    fake.key = KEY;
    start();
    expect(getDatabaseMode()).toBe('encrypted');
    expect(getIndexedCount()).toBe(before.documents);
  });

  it('never uses a key of the wrong shape', () => {
    makeOldDatabase();
    fake.key = 'not-a-key';
    start();
    expect(getDatabaseMode()).toBe('plain');
    expect(__file(ENCRYPTED_DB)).toBeUndefined();
  });
});

describe('a new install without a key yet', () => {
  it('starts plain and is moved once Keystore gives the key', () => {
    fake.key = null;
    start();
    expect(getDatabaseMode()).toBe('plain');
    indexDocument(null, 'Pension slip', '/photos/pension.jpg', 'IMAGE', 'TEXT');

    fake.key = KEY;
    start();
    expect(getDatabaseMode()).toBe('encrypted');
    expect(getIndexedCount()).toBe(1);
    expect(__file(PLAIN_DB)).toBeUndefined();
  });
});

describe('an encrypted database without its key this start', () => {
  it('saves nothing this start and never writes a plain file next to it', () => {
    makeEncryptedDatabase();
    fake.key = null;
    start();

    expect(getDatabaseMode()).toBe('memory');
    expect(isDatabaseTemporary()).toBe(true);
    expect(getReadDb()).toBe(getDb());
    expect(getIndexedCount()).toBe(0);
    indexDocument(null, 'Kept only in memory', '/photos/temp.jpg', 'IMAGE', 'TEXT');
    expect(__file(PLAIN_DB)).toBeUndefined();
    expect(__file(ENCRYPTED_DB)?.cipher?.key).toBe(raw(KEY));

    fake.key = KEY;
    start();
    expect(getDatabaseMode()).toBe('encrypted');
    expect(getIndexedCount()).toBe(1);
    expect(getDocumentByPath('/photos/temp.jpg')).toBeNull();
  });

  it('also when the files can’t be looked at', () => {
    makeEncryptedDatabase();
    fake.inspect.mockImplementation(() => {
      throw new Error('no access');
    });
    start();
    expect(getDatabaseMode()).toBe('memory');
    expect(fake.deleteDatabase).not.toHaveBeenCalled();
    expect(__file(ENCRYPTED_DB)?.__kind()).toBe('other');
  });
});

describe('an encrypted database the key no longer opens', () => {
  it('is replaced by a new one (Keystore lost the key: nobody can read the old one)', () => {
    makeEncryptedDatabase(KEY);
    fake.key = NEW_KEY;
    const error = jest.spyOn(AppLogger, 'error');

    start();

    expect(error).toHaveBeenCalledWith('DB', expect.stringContaining('does not open'), expect.anything());
    expect(fake.deleteDatabase).toHaveBeenCalledWith(ENCRYPTED_DB);
    expect(getDatabaseMode()).toBe('encrypted');
    expect(__file(ENCRYPTED_DB)?.cipher?.key).toBe(raw(NEW_KEY));
    expect(getIndexedCount()).toBe(0);
  });

  it('but other errors at open are not taken for a lost key', () => {
    makeEncryptedDatabase();
    modules.DatabaseKey = fake;
    const realExecute = MockDB.prototype.executeSync;
    jest.spyOn(MockDB.prototype, 'executeSync').mockImplementation(function (this: MockFile, sql: string, params?: unknown[]) {
      if (sql === 'SELECT COUNT(*) AS n FROM sqlite_schema') throw new Error('disk I/O error');
      return realExecute.call(this, sql, params);
    });
    expect(() => getDb()).toThrow('disk I/O error');
    expect(fake.deleteDatabase).not.toHaveBeenCalledWith(ENCRYPTED_DB);
    expect(__file(ENCRYPTED_DB)?.__kind()).toBe('other');
  });
});

describe('without the native module (tests, the browser preview, the search bench)', () => {
  it('opens plain pinpoint.db as before', () => {
    start(false);
    expect(getDatabaseMode()).toBe('plain');
    expect(open).toHaveBeenCalledWith({ name: PLAIN_DB });
    expect(isMovePending()).toBe(false);
  });
});

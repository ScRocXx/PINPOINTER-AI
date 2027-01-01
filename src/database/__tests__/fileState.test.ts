/**
 * Tests for src/database/fileState.ts — per-file, per-stage indexing state —
 * and the versioned migration that creates and seeds the `files` table.
 *
 * Runs the real modules against the in-memory op-sqlite mock, which models
 * the files table, PRAGMA user_version and the backfill query.
 */
import {
  MAX_ATTEMPTS,
  getFileState,
  getReadyCounts,
  markEmbedDone,
  markOcrDone,
  markStageFailed,
  markStageDied,
  noteFileSeen,
  pendingWork,
  setFingerprint,
  findTwin,
  findTwinWithVector,
  fingerprintsFor,
  type FileState,
} from '../fileState';
import { clearIndex, indexDocument } from '../documents';
import { getImagesMissingEmbeddings, hasEmbedding, indexEmbedding } from '../vectors';
import { SCHEMA_VERSION, getDb, getSchemaVersion, setupDatabase } from '../connection';

type MockDb = { __reset: () => void; files: Map<string, FileState>; userVersion: number };
const mockDb = (): MockDb => getDb() as unknown as MockDb;

const vec = () => new Float32Array(512).fill(0.5);
const URI = 'file:///gallery/a.jpg';

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  mockDb().__reset();
  setupDatabase();
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('migrations', () => {
  test('a fresh database ends at the current schema version', () => {
    expect(getSchemaVersion()).toBe(SCHEMA_VERSION);
  });

  test('upgrading seeds state for already-indexed files instead of redoing them', () => {
    mockDb().__reset(); // an old database: rows but no files table, user_version 0
    const withVec = indexDocument(null, 'bill text', 'file:///p1.jpg', 'IMAGE', 'TEXT')!;
    indexDocument(null, 'image', 'file:///p2.jpg', 'IMAGE', 'OBJECT');
    indexDocument('Bill', 'pdf text', 'file:///d1.pdf', 'DOCUMENT', 'TEXT');
    indexEmbedding(withVec, vec());

    setupDatabase();

    expect(getSchemaVersion()).toBe(SCHEMA_VERSION);
    // Its words are kept, but its vector came from an older photo model.
    expect(getFileState('file:///p1.jpg')).toMatchObject({ ocr_status: 'done', embed_status: 'pending', embed_model: null });
    expect(hasEmbedding(withVec)).toBe(false);
    expect(getFileState('file:///p2.jpg')).toMatchObject({ ocr_status: 'done', embed_status: 'pending' });
    expect(getFileState('file:///d1.pdf')).toMatchObject({ kind: 'DOCUMENT', ocr_status: 'done', embed_status: 'skipped' });
  });

  test('a new photo model starts photo search again, and only that', () => {
    const id = indexDocument(null, 'bill text', URI, 'IMAGE', 'TEXT')!;
    noteFileSeen(URI, 'IMAGE');
    markOcrDone(URI);
    indexEmbedding(id, vec());
    markEmbedDone(URI, 'mobileclip2-s0-q2');
    // This one used up its tries on a model that never loaded.
    const tired = 'file:///gallery/b.jpg';
    indexDocument(null, 'image', tired, 'IMAGE', 'OBJECT');
    noteFileSeen(tired, 'IMAGE');
    markOcrDone(tired);
    for (let i = 0; i < MAX_ATTEMPTS; i++) markStageFailed(tired, 'embed', 'no model');
    // And this one's words could not be read: not the photo model's business.
    const unread = 'file:///gallery/c.jpg';
    noteFileSeen(unread, 'IMAGE');
    markStageFailed(unread, 'ocr', 'boom');
    mockDb().userVersion = 8;

    setupDatabase();

    expect(getSchemaVersion()).toBe(SCHEMA_VERSION);
    expect(hasEmbedding(id)).toBe(false);
    for (const uri of [URI, tired]) {
      expect(getFileState(uri)).toMatchObject({ ocr_status: 'done', embed_status: 'pending', embed_model: null, attempts: 0 });
    }
    expect(getFileState(unread)).toMatchObject({ ocr_status: 'failed', attempts: 1 });
    expect(getImagesMissingEmbeddings().map(m => m.filePath).sort()).toEqual([URI, tired].sort());
  });

  test('runs each migration once: a second setup does not overwrite state', () => {
    noteFileSeen(URI, 'IMAGE');
    markStageFailed(URI, 'ocr', 'boom');

    setupDatabase();

    expect(getFileState(URI)).toMatchObject({ ocr_status: 'failed', attempts: 1 });
  });
});

describe('noteFileSeen', () => {
  test('a new photo needs OCR and, after that, an embedding', () => {
    expect(noteFileSeen(URI, 'IMAGE', 100)).toEqual({ ocr: true, embed: false });
    expect(getFileState(URI)).toMatchObject({ kind: 'IMAGE', mtime: 100, ocr_status: 'pending', embed_status: 'pending', attempts: 0 });

    markOcrDone(URI);
    expect(noteFileSeen(URI, 'IMAGE', 100)).toEqual({ ocr: false, embed: true });

    markEmbedDone(URI);
    expect(noteFileSeen(URI, 'IMAGE', 100)).toEqual({ ocr: false, embed: false });
  });

  test('a new PDF needs OCR and never an embedding', () => {
    expect(noteFileSeen('file:///d.pdf', 'DOCUMENT')).toEqual({ ocr: true, embed: false });
    markOcrDone('file:///d.pdf', 'DOCUMENT');
    expect(noteFileSeen('file:///d.pdf', 'DOCUMENT')).toEqual({ ocr: false, embed: false });
    expect(getFileState('file:///d.pdf')?.embed_status).toBe('skipped');
  });

  test('a file indexed outside sync is adopted instead of OCRed again', () => {
    const id = indexDocument(null, 'scanned', URI, 'IMAGE', 'TEXT')!;
    mockDb().files.clear();

    expect(noteFileSeen(URI, 'IMAGE')).toEqual({ ocr: false, embed: true });

    mockDb().files.clear();
    indexEmbedding(id, vec());
    expect(noteFileSeen(URI, 'IMAGE')).toEqual({ ocr: false, embed: false });
  });

  test('an edited file (new modification time) starts over', () => {
    noteFileSeen(URI, 'IMAGE', 100);
    markOcrDone(URI);
    markEmbedDone(URI);

    expect(noteFileSeen(URI, 'IMAGE', 200)).toEqual({ ocr: true, embed: false });
    expect(getFileState(URI)).toMatchObject({ mtime: 200, ocr_status: 'pending', embed_status: 'pending' });
  });

  test('fills in a missing modification time without redoing the file', () => {
    noteFileSeen(URI, 'IMAGE');
    markOcrDone(URI);
    markEmbedDone(URI);

    expect(noteFileSeen(URI, 'IMAGE', 300)).toEqual({ ocr: false, embed: false });
    expect(getFileState(URI)?.mtime).toBe(300);
  });

  test('an unchanged, finished file costs no write', () => {
    noteFileSeen(URI, 'IMAGE', 100);
    markOcrDone(URI);
    markEmbedDone(URI);
    const exec = jest.spyOn(getDb(), 'executeSync');

    noteFileSeen(URI, 'IMAGE', 100);

    expect(exec.mock.calls.some(([sql]) => /INSERT/i.test(String(sql)))).toBe(false);
  });

  test('falls back to "do the work" when state cannot be read', () => {
    jest.spyOn(getDb(), 'executeSync').mockImplementation(() => {
      throw new Error('db locked');
    });
    expect(noteFileSeen(URI, 'IMAGE')).toEqual({ ocr: true, embed: true });
    expect(noteFileSeen('file:///d.pdf', 'DOCUMENT')).toEqual({ ocr: true, embed: false });
  });
});

describe('retries and model upgrades', () => {
  test(`a failing file is retried until MAX_ATTEMPTS (${MAX_ATTEMPTS}) failures, then left alone`, () => {
    noteFileSeen(URI, 'IMAGE', 100);
    for (let i = 1; i < MAX_ATTEMPTS; i++) {
      markStageFailed(URI, 'ocr', new Error(`fail ${i}`));
      expect(noteFileSeen(URI, 'IMAGE', 100).ocr).toBe(true);
    }
    markStageFailed(URI, 'ocr', new Error('last'));
    expect(noteFileSeen(URI, 'IMAGE', 100)).toEqual({ ocr: false, embed: false });
    expect(getFileState(URI)).toMatchObject({ attempts: MAX_ATTEMPTS, last_error: 'last' });
  });

  test('a capped file is tried again once it changes on disk', () => {
    noteFileSeen(URI, 'IMAGE', 100);
    for (let i = 0; i < MAX_ATTEMPTS; i++) markStageFailed(URI, 'ocr', 'x');
    expect(noteFileSeen(URI, 'IMAGE', 101).ocr).toBe(true);
  });

  test('success resets the attempt count', () => {
    noteFileSeen(URI, 'IMAGE');
    markStageFailed(URI, 'ocr', 'x');
    markOcrDone(URI);
    expect(getFileState(URI)).toMatchObject({ attempts: 0, last_error: null });
  });

  test('long error messages are trimmed', () => {
    noteFileSeen(URI, 'IMAGE');
    markStageFailed(URI, 'embed', 'e'.repeat(1000));
    expect(getFileState(URI)?.last_error).toHaveLength(200);
  });

  test('a vector from an older model needs re-encoding', () => {
    noteFileSeen(URI, 'IMAGE');
    markOcrDone(URI);
    markEmbedDone(URI, 'old-model');
    expect(noteFileSeen(URI, 'IMAGE')).toEqual({ ocr: false, embed: true });
  });

  test('pendingWork: embedding waits for OCR', () => {
    const base: FileState = {
      uri: URI, kind: 'IMAGE', mtime: null, ocr_status: 'failed', embed_status: 'pending',
      embed_model: null, attempts: 1, last_error: 'x',
    };
    expect(pendingWork(base)).toEqual({ ocr: true, embed: false });
  });
});

describe('markStageDied (the app stopped during a file)', () => {
  test('a file that crashes the app twice is left alone until it changes', () => {
    noteFileSeen(URI, 'IMAGE', 100);

    expect(markStageDied(URI, 'ocr', 2, 'crash-native')).toBe(true);
    expect(getFileState(URI)).toMatchObject({ ocr_status: 'failed', attempts: 2, last_error: 'crash-native' });
    expect(noteFileSeen(URI, 'IMAGE', 100).ocr).toBe(true); // once may be bad luck: read again

    markStageDied(URI, 'ocr', 2, 'crash-native');
    expect(noteFileSeen(URI, 'IMAGE', 100)).toEqual({ ocr: false, embed: false });
    expect(noteFileSeen(URI, 'IMAGE', 101).ocr).toBe(true); // changed on disk: a fresh start
  });

  test('a crash and then a failure is enough too', () => {
    noteFileSeen(URI, 'IMAGE', 100);
    markStageDied(URI, 'ocr', 2, 'crash');
    markStageFailed(URI, 'ocr', 'Could not read the image');
    expect(noteFileSeen(URI, 'IMAGE', 100).ocr).toBe(false);
  });

  test('a stop that may not be the file\'s fault counts once, like a failure', () => {
    noteFileSeen(URI, 'IMAGE', 100);
    markStageDied(URI, 'ocr', 1, 'low-memory');
    markStageDied(URI, 'ocr', 1, 'low-memory');
    expect(noteFileSeen(URI, 'IMAGE', 100).ocr).toBe(true);
    markStageDied(URI, 'ocr', 1, 'low-memory');
    expect(noteFileSeen(URI, 'IMAGE', 100).ocr).toBe(false);
  });

  test('the vector stage is marked on its own; the words stay done', () => {
    noteFileSeen(URI, 'IMAGE');
    markOcrDone(URI);
    markStageDied(URI, 'embed', 2, 'crash-native');
    expect(getFileState(URI)).toMatchObject({ ocr_status: 'done', embed_status: 'failed', attempts: 2 });
    expect(noteFileSeen(URI, 'IMAGE')).toEqual({ ocr: false, embed: true });
  });

  test('a file the table no longer knows, or a stage already done, is left as it is', () => {
    expect(markStageDied(URI, 'ocr', 2, 'crash')).toBe(false);
    expect(getFileState(URI)).toBeNull();

    noteFileSeen(URI, 'IMAGE');
    markOcrDone(URI);
    expect(markStageDied(URI, 'ocr', 2, 'crash')).toBe(false);
    expect(getFileState(URI)).toMatchObject({ ocr_status: 'done', attempts: 0 });
  });

  test('a PDF keeps its kind', () => {
    noteFileSeen('file:///docs/a.pdf', 'DOCUMENT', 5);
    markStageDied('file:///docs/a.pdf', 'ocr', 1, 'unknown');
    expect(getFileState('file:///docs/a.pdf')).toMatchObject({ kind: 'DOCUMENT', ocr_status: 'failed', embed_status: 'skipped' });
  });
});

describe('getImagesMissingEmbeddings with file state', () => {
  const indexPhoto = (uri: string) => {
    noteFileSeen(uri, 'IMAGE');
    const id = indexDocument(null, 'text', uri, 'IMAGE', 'TEXT')!;
    markOcrDone(uri);
    return id;
  };

  test('returns photos whose embedding is pending, retryable, or from an old model', () => {
    const pending = indexPhoto('file:///pending.jpg');
    const retry = indexPhoto('file:///retry.jpg');
    markStageFailed('file:///retry.jpg', 'embed', 'x');
    const capped = indexPhoto('file:///capped.jpg');
    for (let i = 0; i < MAX_ATTEMPTS; i++) markStageFailed('file:///capped.jpg', 'embed', 'x');
    const old = indexPhoto('file:///old.jpg');
    indexEmbedding(old, vec());
    markEmbedDone('file:///old.jpg', 'old-model');
    const done = indexPhoto('file:///done.jpg');
    indexEmbedding(done, vec());
    markEmbedDone('file:///done.jpg');

    const ids = getImagesMissingEmbeddings(50).map((r) => r.id);

    expect(ids).toEqual([old, retry, pending]);
    expect(ids).not.toContain(capped);
    expect(ids).not.toContain(done);
  });

  test('still finds photos with no state row and no vector', () => {
    const id = indexDocument(null, 'text', 'file:///legacy.jpg', 'IMAGE', 'TEXT')!;
    mockDb().files.clear();
    expect(getImagesMissingEmbeddings(50).map((r) => r.id)).toEqual([id]);
  });
});

describe('clearIndex', () => {
  test('forgets per-file progress', () => {
    noteFileSeen(URI, 'IMAGE');
    markOcrDone(URI);
    clearIndex();
    expect(getFileState(URI)).toBeNull();
    expect(getReadyCounts()).toEqual({ photos: 0, papers: 0 });
  });
});

describe('getReadyCounts', () => {
  test('counts photos and papers whose text step is finished, failed ones included', () => {
    noteFileSeen('file:///1.jpg', 'IMAGE'); // still waiting
    noteFileSeen('file:///2.jpg', 'IMAGE');
    markOcrDone('file:///2.jpg');
    noteFileSeen('file:///3.jpg', 'IMAGE');
    markStageFailed('file:///3.jpg', 'ocr', 'unreadable');
    noteFileSeen('/docs/a.pdf', 'DOCUMENT');
    markOcrDone('/docs/a.pdf', 'DOCUMENT');
    noteFileSeen('/docs/b.pdf', 'DOCUMENT'); // still waiting

    expect(getReadyCounts()).toEqual({ photos: 2, papers: 1 });
  });

  test('is zero on an empty database', () => {
    expect(getReadyCounts()).toEqual({ photos: 0, papers: 0 });
  });

  test('returns zeros when the query fails', () => {
    jest.spyOn(getDb(), 'executeSync').mockImplementation(() => {
      throw new Error('db locked');
    });
    expect(getReadyCounts()).toEqual({ photos: 0, papers: 0 });
  });
});

describe('fingerprints (byte-identical copies)', () => {
  test('a stored fingerprint survives later state changes', () => {
    noteFileSeen(URI, 'IMAGE', 1000);
    setFingerprint(URI, 'aa:10');
    markOcrDone(URI);
    markStageFailed(URI, 'embed', 'no model');
    markEmbedDone(URI);
    expect(getFileState(URI)?.fingerprint).toBe('aa:10');
  });

  test('findTwin finds another file with the same bytes, only once its words are read', () => {
    noteFileSeen('file:///a.jpg', 'IMAGE');
    setFingerprint('file:///a.jpg', 'aa:10');
    noteFileSeen('file:///b.jpg', 'IMAGE');
    setFingerprint('file:///b.jpg', 'aa:10');

    expect(findTwin('aa:10', 'file:///b.jpg')).toBeNull(); // a.jpg not read yet
    markOcrDone('file:///a.jpg');
    expect(findTwin('aa:10', 'file:///b.jpg')).toBe('file:///a.jpg');
    expect(findTwin('aa:10', 'file:///a.jpg')).toBeNull(); // never itself; b.jpg not read
    expect(findTwin('bb:10', 'file:///b.jpg')).toBeNull();
  });

  test('findTwinWithVector finds a copy only once it has a vector from the current model', () => {
    noteFileSeen('file:///a.jpg', 'IMAGE');
    setFingerprint('file:///a.jpg', 'aa:10');
    markOcrDone('file:///a.jpg');

    expect(findTwinWithVector('aa:10', 'file:///b.jpg')).toBeNull(); // words read, no vector yet
    markEmbedDone('file:///a.jpg', 'old-model');
    expect(findTwinWithVector('aa:10', 'file:///b.jpg')).toBeNull(); // a vector, but from an older model
    markEmbedDone('file:///a.jpg');
    expect(findTwinWithVector('aa:10', 'file:///b.jpg')).toBe('file:///a.jpg');
    expect(findTwinWithVector('aa:10', 'file:///a.jpg')).toBeNull(); // never itself
    expect(findTwinWithVector('bb:10', 'file:///b.jpg')).toBeNull();
  });

  test('fingerprintsFor returns only the files that have one', () => {
    setFingerprint('file:///a.jpg', 'aa:10');
    setFingerprint('file:///b.jpg', 'bb:10');
    noteFileSeen('file:///c.jpg', 'IMAGE');
    const map = fingerprintsFor(['file:///a.jpg', 'file:///c.jpg', 'file:///missing.jpg']);
    expect([...map.entries()]).toEqual([['file:///a.jpg', 'aa:10']]);
    expect(fingerprintsFor([]).size).toBe(0);
  });

  test('lookups fail safe when the database does', () => {
    jest.spyOn(getDb(), 'executeSync').mockImplementation(() => {
      throw new Error('db locked');
    });
    expect(findTwin('aa:10', URI)).toBeNull();
    expect(findTwinWithVector('aa:10', URI)).toBeNull();
    expect(fingerprintsFor([URI]).size).toBe(0);
  });
});

/**
 * indexing_state (migration 8): the small facts indexing keeps about itself,
 * against the repo's in-memory op-sqlite mock.
 */
import { getDb, setupDatabase, SCHEMA_VERSION, getSchemaVersion } from '../connection';
import { beginTransaction, rollbackTransaction } from '../transactions';
import {
  readIndexingJson,
  readIndexingState,
  writeIndexingJson,
  writeIndexingState,
} from '../indexingState';
import { AppLogger } from '../../utils/AppLogger';

const resetHandle = () => (getDb() as unknown as { __reset: () => void }).__reset();

beforeEach(() => {
  jest.restoreAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  resetHandle();
  setupDatabase();
});

describe('migration 8', () => {
  test('creates the indexing_state table, and the schema is at its version', () => {
    resetHandle();
    const statements: string[] = [];
    const db = getDb();
    const real = db.executeSync.bind(db);
    jest.spyOn(db, 'executeSync').mockImplementation(((sql: string, params?: unknown[]) => {
      statements.push(sql.replace(/\s+/g, ' ').trim());
      return real(sql, params as never);
    }) as typeof db.executeSync);

    setupDatabase();

    expect(SCHEMA_VERSION).toBe(8);
    expect(getSchemaVersion()).toBe(8);
    expect(statements.some((q) => /^CREATE TABLE IF NOT EXISTS indexing_state \( key TEXT PRIMARY KEY, value TEXT NOT NULL/.test(q))).toBe(true);
  });

  test('setup asks for WAL without a flush to storage on every commit', () => {
    resetHandle();
    const db = getDb();
    const spy = jest.spyOn(db, 'executeSync');

    setupDatabase();

    const statements = spy.mock.calls.map(([sql]) => String(sql));
    expect(statements).toContain('PRAGMA journal_mode=WAL;');
    expect(statements).toContain('PRAGMA synchronous=NORMAL;');
  });
});

describe('readIndexingState / writeIndexingState', () => {
  test('nothing saved reads as null', () => {
    expect(readIndexingState('gallery_cursor')).toBeNull();
  });

  test('a value is kept per key, replaced by the next write and removed by null', () => {
    writeIndexingState('gallery_cursor', 'cursor_40');
    writeIndexingState('working_on', 'x');
    expect(readIndexingState('gallery_cursor')).toBe('cursor_40');

    writeIndexingState('gallery_cursor', 'cursor_50');
    expect(readIndexingState('gallery_cursor')).toBe('cursor_50');

    writeIndexingState('gallery_cursor', null);
    expect(readIndexingState('gallery_cursor')).toBeNull();
    expect(readIndexingState('working_on')).toBe('x');
  });

  test('a write in a transaction that is rolled back is undone with it', () => {
    beginTransaction();
    writeIndexingState('gallery_cursor', 'cursor_40');
    rollbackTransaction();

    expect(readIndexingState('gallery_cursor')).toBeNull();
  });

  test('a failing database is logged, never thrown', () => {
    const warn = jest.spyOn(AppLogger, 'warn').mockImplementation(() => {});
    jest.spyOn(getDb(), 'executeSync').mockImplementation(() => {
      throw new Error('disk I/O error');
    });

    expect(() => writeIndexingState('run', 'x')).not.toThrow();
    expect(readIndexingState('run')).toBeNull();
    expect(warn).toHaveBeenCalledTimes(2);
  });
});

describe('readIndexingJson / writeIndexingJson', () => {
  test('round-trips a value, and null or undefined removes it', () => {
    writeIndexingJson('runs', [{ how: 'finished', photos: 3 }]);
    expect(readIndexingJson('runs')).toEqual([{ how: 'finished', photos: 3 }]);

    writeIndexingJson('runs', null);
    expect(readIndexingJson('runs')).toBeNull();
    writeIndexingJson('run', { a: 1 });
    writeIndexingJson('run', undefined);
    expect(readIndexingJson('run')).toBeNull();
  });

  test('text that is not JSON reads as null', () => {
    writeIndexingState('run', '{not json');
    expect(readIndexingJson('run')).toBeNull();
  });
});

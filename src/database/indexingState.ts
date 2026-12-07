/**
 * Small facts about indexing itself, kept in the database next to the files
 * they are about (migration 8, `indexing_state`): where the full photo check
 * stopped, which file a reader is working on right now, and the record of
 * each indexing run. In the same database as the `files` table, they can't
 * disagree with it: a new or cleared database starts without them.
 *
 * Every call is one small synchronous statement. The database runs WAL with
 * synchronous=NORMAL (setupDatabase), so a write survives the app being
 * killed a moment later (only a power cut can lose the last few) and costs no
 * flush to storage. Failures are logged, never thrown: indexing goes on
 * without them.
 */
import { AppLogger } from '../utils/AppLogger';
import { getDb } from './connection';

/**
 * - `gallery_cursor`: where the full photo check carries on (GallerySync).
 * - `working_on`: the file a reader is working on (IndexingRecovery).
 * - `run`, `runs`: the indexing run going on, and the last ones (RunLog).
 */
export type IndexingStateKey = 'gallery_cursor' | 'working_on' | 'run' | 'runs';

/** The value stored under `key`, or null. */
export const readIndexingState = (key: IndexingStateKey): string | null => {
  try {
    const row = getDb().executeSync('SELECT value FROM indexing_state WHERE key = ?', [key])?.rows?.[0] as
      | { value?: unknown }
      | undefined;
    return typeof row?.value === 'string' ? row.value : null;
  } catch (e) {
    AppLogger.warn('DB', `Could not read ${key}`, e);
    return null;
  }
};

/** Stores `value` under `key`; null removes it. */
export const writeIndexingState = (key: IndexingStateKey, value: string | null): void => {
  try {
    if (value === null) {
      getDb().executeSync('DELETE FROM indexing_state WHERE key = ?', [key]);
    } else {
      getDb().executeSync('INSERT OR REPLACE INTO indexing_state (key, value, updated_at) VALUES (?, ?, ?)', [
        key,
        value,
        Date.now(),
      ]);
    }
  } catch (e) {
    AppLogger.warn('DB', `Could not save ${key}`, e);
  }
};

/** The JSON value stored under `key`, or null when there is none or it can't be read. */
export const readIndexingJson = <T>(key: IndexingStateKey): T | null => {
  const text = readIndexingState(key);
  if (text === null) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
};

/** Stores `value` as JSON under `key`; null removes it. */
export const writeIndexingJson = (key: IndexingStateKey, value: unknown): void =>
  writeIndexingState(key, value === null || value === undefined ? null : JSON.stringify(value));

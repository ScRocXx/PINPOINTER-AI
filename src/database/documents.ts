/**
 * Document CRUD: indexing, existence checks, counts, clearing, vault listing.
 */
import { maskSensitiveData } from '../utils/DataMasking';
import { visibleContent, withSearchTail } from '../utils/SearchKeys';
import { AppLogger } from '../utils/AppLogger';
import { getDb, isFtsAvailable, isVecAvailable } from './connection';
import { writeIndexingState } from './indexingState';
import type { DocumentRecord } from './types';

/** A raw row as returned by op-sqlite query results. */
interface RawRow {
  id: number;
  title: string | null;
  content: string;
  filePath: string;
  type: string;
  detection_type: string;
  timestamp: number;
  taken_at?: number | null;
}

/**
 * Maps raw DB rows to DocumentRecord objects.
 * @internal Shared with search.ts; not part of the public barrel.
 */
/**
 * What a photo without any text or label is stored as: a row is still needed
 * for its CLIP vector. Word search never returns such rows (FINDINGS 8:
 * "image", "img", "imag" listed 50 random photos).
 */
export const NO_TEXT = 'image';

/** True for a row that holds no words, only the NO_TEXT placeholder. */
export const isNoTextRow = (doc: { content?: string | null }): boolean => (doc.content ?? '').trim() === NO_TEXT;

export const processResults = (
  result: { rows?: Array<Record<string, unknown>> } | null | undefined
): DocumentRecord[] => {
  const rows = result?.rows ?? [];
  return rows.map((row) => {
    const r = row as unknown as RawRow;
    return {
      id: r.id,
      title: r.title,
      content: r.content == null ? r.content : visibleContent(r.content),
      filePath: r.filePath,
      type: r.type,
      detection_type: r.detection_type,
      timestamp: r.timestamp,
      takenAt: typeof r.taken_at === 'number' ? r.taken_at : null,
    };
  }) as DocumentRecord[];
};

export const isFileIndexed = (path: string): boolean => {
  try {
    const db = getDb();
    const result = db.executeSync('SELECT id FROM document_index WHERE filePath = ? LIMIT 1', [path]);
    const rows = result?.rows || [];
    return rows.length > 0;
  } catch (e) {
    AppLogger.warn('DB', 'isFileIndexed check failed:', e);
    return false;
  }
};

/** The document_index id for `path`, or null when it isn't indexed. */
export const getDocumentId = (path: string): number | null => {
  try {
    const result = getDb().executeSync('SELECT id FROM document_index WHERE filePath = ? LIMIT 1', [path]);
    const id = (result?.rows?.[0] as { id?: number } | undefined)?.id;
    return typeof id === 'number' ? id : null;
  } catch (e) {
    AppLogger.warn('DB', 'getDocumentId failed:', e);
    return null;
  }
};

export const indexDocument = (
  title: string | null = null,
  content: string,
  filePath: string,
  type: 'IMAGE' | 'DOCUMENT',
  detection_type: 'TEXT' | 'OBJECT',
  /** When the photo was taken or the PDF last changed (ms), for date searches. */
  takenAt: number | null = null,
): number | null => {
  // C2 fix: Mask PII (Aadhaar, PAN, phone, account, card, PNR) at the single chokepoint so no
  // caller can bypass it: the words and the title (a PDF's title can be its file name).
  content = maskSensitiveData(content ?? '');
  title = title == null ? null : maskSensitiveData(title);
  // Sound keys + concept ids for Indian-language search (after masking, so
  // they are built from what is actually stored).
  if (content.trim()) content = withSearchTail(content, title);

  if (!content.trim() && !title?.trim()) {
    AppLogger.info('DB', 'Skipped empty indexing for:', filePath);
    return null;
  }

  try {
    const db = getDb();
    // Re-indexing gives the row a new id, so drop the old row's vector first;
    // otherwise it stays in vec_index as an orphan and takes up KNN slots.
    if (isVecAvailable()) {
      try {
        const existing = db.executeSync('SELECT id FROM document_index WHERE filePath = ? LIMIT 1', [filePath]);
        const oldId = (existing?.rows?.[0] as { id?: number } | undefined)?.id;
        if (oldId != null) db.executeSync('DELETE FROM vec_index WHERE document_id = ?', [oldId]);
      } catch (e) {
        AppLogger.warn('DB', 'Old vector cleanup failed:', e);
      }
    }
    // Always DELETE first to ensure FTS triggers fire correctly for updates
    db.executeSync('DELETE FROM document_index WHERE filePath = ?', [filePath]);
    db.executeSync(
      'INSERT INTO document_index (title, content, filePath, type, detection_type, timestamp, taken_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [title, content.trim(), filePath, type, detection_type, Date.now(), takenAt]
    );
    const idResult = db.executeSync('SELECT last_insert_rowid() as id');
    const idRows = idResult?.rows || [];
    const insertedId = idRows.length > 0 ? (idRows[0] as { id: number }).id : null;
    AppLogger.info('DB', `Indexed ✅ [${type}] ${filePath} (id=${insertedId})`);
    return insertedId;
  } catch (e) {
    AppLogger.error('DB', 'Save Failed:', e);
    return null;
  }
};

/** Takes a file out of the index: its row, its vector and its sync state. */
export const removeDocument = (filePath: string): void => {
  try {
    const db = getDb();
    const id = getDocumentId(filePath);
    if (id != null && isVecAvailable()) db.executeSync('DELETE FROM vec_index WHERE document_id = ?', [id]);
    db.executeSync('DELETE FROM document_index WHERE filePath = ?', [filePath]);
    db.executeSync('DELETE FROM files WHERE uri = ?', [filePath]);
    AppLogger.info('DB', `Removed from index: ${filePath}`);
  } catch (e) {
    AppLogger.warn('DB', 'removeDocument failed:', e);
  }
};

/** One page of indexed files in id order, for walking the whole index. */
export const listIndexedFiles = (afterId: number, limit: number): Array<{ id: number; filePath: string; type: string }> => {
  try {
    const result = getDb().executeSync(
      'SELECT id, filePath, type FROM document_index WHERE id > ? ORDER BY id LIMIT ?',
      [afterId, limit]
    );
    return (result?.rows ?? []) as unknown as Array<{ id: number; filePath: string; type: string }>;
  } catch (e) {
    AppLogger.warn('DB', 'listIndexedFiles failed:', e);
    return [];
  }
};

/** One page of rows with their stored text, in id order, for re-keying the search tail. */
export const listContentAfter = (
  afterId: number,
  limit: number,
): Array<{ id: number; title: string | null; content: string | null }> => {
  try {
    const result = getDb().executeSync(
      'SELECT id, title, content FROM document_index WHERE id > ? ORDER BY id LIMIT ?',
      [afterId, limit]
    );
    return (result?.rows ?? []) as unknown as Array<{ id: number; title: string | null; content: string | null }>;
  } catch (e) {
    AppLogger.warn('DB', 'listContentAfter failed:', e);
    return [];
  }
};

/** Replace one row's stored text; the fts_update trigger keeps the search index in step. */
export const updateDocumentContent = (id: number, content: string): void => {
  getDb().executeSync('UPDATE document_index SET content = ? WHERE id = ?', [content, id]);
};

/** Records when a file's content dates from (photo taken, PDF changed), in ms. */
export const setTakenAt = (filePath: string, takenAt: number | null | undefined): void => {
  if (typeof takenAt !== 'number' || !Number.isFinite(takenAt)) return;
  try {
    getDb().executeSync('UPDATE document_index SET taken_at = ? WHERE filePath = ?', [takenAt, filePath]);
  } catch (e) {
    AppLogger.warn('DB', 'setTakenAt failed:', e);
  }
};

/** Returns the total number of indexed documents */
export const getIndexedCount = (): number => {
  try {
    const db = getDb();
    const result = db.executeSync('SELECT COUNT(*) as cnt FROM document_index');
    const rows = result?.rows || [];
    return rows.length > 0 ? (rows[0] as { cnt: number }).cnt : 0;
  } catch (e) {
    AppLogger.warn('DB', 'Count Failed:', e);
    return 0;
  }
};

/** Clears all indexed documents — useful for a forced full re-index */
export const clearIndex = () => {
  try {
    const db = getDb();
    db.executeSync('DELETE FROM document_index');
    if (isFtsAvailable()) {
      try { db.executeSync('DELETE FROM fts_index'); } catch { }
    }
    if (isVecAvailable()) {
      try { db.executeSync('DELETE FROM vec_index'); } catch { }
    }
    // Forget per-file progress too, so the next sync redoes every file,
    // and where the full photo check stopped, so it starts from the top.
    try { db.executeSync('DELETE FROM files'); } catch { }
    writeIndexingState('gallery_cursor', null);
    AppLogger.info('DB', 'Index cleared');
  } catch (e) {
    AppLogger.error('DB', 'Clear Failed:', e);
  }
};

/**
 * The indexed row for one file (a photo's content:// uri or a PDF path), or
 * null when Pinpointer hasn't read it yet. The content comes back masked,
 * without the search keys, so it can be shown as "Text in this photo".
 */
export const getDocumentByPath = (filePath: string): DocumentRecord | null => {
  try {
    const result = getDb().executeSync(
      `SELECT id, title, content, filePath, type, detection_type, timestamp, taken_at
       FROM document_index
       WHERE filePath = ?
       LIMIT 1`,
      [filePath]
    );
    return processResults(result)[0] ?? null;
  } catch (e) {
    AppLogger.warn('DB', 'getDocumentByPath failed:', e);
    return null;
  }
};

/** Returns all documents of type 'DOCUMENT' for the vault screen */
export const getAllDocuments = (): DocumentRecord[] => {
  try {
    const db = getDb();
    // NOTE: must be executeSync — the async execute() returns a Promise,
    // which processResults would read as "no rows" (empty vault on device).
    const result = db.executeSync(
      `SELECT id, title, content, filePath, type, detection_type, timestamp, taken_at
       FROM document_index
       WHERE type = 'DOCUMENT'
       ORDER BY timestamp DESC`
    );
    return processResults(result);
  } catch (e) {
    AppLogger.warn('DB', 'getAllDocuments failed:', e);
    return [];
  }
};

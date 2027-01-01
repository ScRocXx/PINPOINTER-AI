/**
 * sqlite-vec embedding storage: per-document 512-dim vectors.
 */
import { getDb, getReadDb, isVecAvailable } from './connection';
import { AppLogger } from '../utils/AppLogger';
import { CURRENT_EMBED_MODEL, MAX_ATTEMPTS } from './fileState';

// ─── Which photos count as "looks like the query" ──────────────────────────
// vec_index uses L2 distance on unit vectors, so distance = sqrt(2 - 2·cosine).
//
// One fixed limit can't do this job: how close a right photo sits depends on
// the word. With this model (PE-Core-S16) ten giraffes lie within 1.14 of
// "giraffe", while the tenth photo of food lies at 1.20 and of a house at 1.22,
// where nonsense ("blorvex") already starts to bring photos.
// What separates a match is how far it stands out from the photos that
// clearly don't match THIS query. The yardstick is the query's distance to
// the 90th-percentile photo (a far one, but not an outlier); a photo counts
// only if it is STAND_OUT_GAP closer than that. A percentile, not the
// average, so a gallery where most photos match (say, mostly family photos)
// still finds them.
// The gap belongs to the model: the old one (MobileCLIP2) needed 0.13, which
// here finds only 5% of the right photos. Measured on a computer with the app's
// INT8 files and 5,000 everyday photos (COCO val2017, January 2027), for 62
// searches for things / 30 for plain words ("food", "beach"), and 19 nonsense words:
//   0.08: 87% / 83% of the photos shown are right, 66% / 62% of the right ones found, 3 nonsense words get photos
//   0.09: 89% / 88% right, 53% / 56% found, 2
//   0.10: 93% / 92% right, 38% / 45% found, 1
// Not yet tuned on a phone: the bench records the distances and sweeps the gap
// (tools/search-bench, CHECKLIST N7).
// Larger = stricter, fewer look-alikes. Keyboard mash is stopped before CLIP instead.
export const FAR_PERCENTILE = 0.9;
export const STAND_OUT_GAP = 0.09;

/** Below this many photos a percentile means little; use the fixed limit. */
export const MIN_PHOTOS_FOR_STAND_OUT = 20;

/**
 * The fixed limit (cosine ≳ 0.29), used only for very small galleries or
 * when the far photo can't be read. On the same 5,000 photos it shows 91%
 * right for things and 89% for plain words. It belongs to the model too.
 */
export const MAX_VECTOR_DISTANCE = 1.195;

/** The furthest a photo may be from the query and still count as a look-alike. */
export const standOutLimit = (farDistance: number): number => farDistance - STAND_OUT_GAP;

/** A photo whose picture is close to a query. */
export interface LookAlike {
  documentId: number;
  distance: number;
}

/**
 * The yardstick is measured on at most about this many photos. The 90th
 * percentile of a 256-photo sample is within a few ranks of the true one,
 * far finer than STAND_OUT_GAP, and it spares a 10,000-photo gallery from
 * measuring and sorting every vector on each search. Galleries this size
 * or smaller are measured whole, exactly as before.
 */
export const FAR_SAMPLE_SIZE = 256;

/** Measure every `stride`-th photo (by id) so about FAR_SAMPLE_SIZE are measured. */
export const sampleStride = (count: number): number => Math.max(1, Math.ceil(count / FAR_SAMPLE_SIZE));

/** The FAR_PERCENTILE distance among `distances` (NaN when there are none). */
export const farDistanceOf = (distances: ReadonlyArray<number>): number => {
  const sorted = distances.filter(d => Number.isFinite(d)).sort((a, b) => a - b);
  if (sorted.length === 0) return NaN;
  return sorted[Math.floor((sorted.length - 1) * FAR_PERCENTILE)];
};

const SAMPLE_SQL = `SELECT vec_distance_l2(embedding, vec_f32(?)) AS distance
       FROM vec_index
       WHERE document_id % ? = 0`;

const KNN_SQL = `SELECT document_id, distance FROM vec_index
       WHERE embedding MATCH vec_f32(?) AND k = ?
       ORDER BY distance`;

const COUNT_SQL = 'SELECT COUNT(*) as cnt FROM vec_index';

type Rows = { rows?: Array<Record<string, unknown>> } | null | undefined;

const countFrom = (result: Rows): number => {
  const cnt = Number((result?.rows?.[0] as { cnt?: number } | undefined)?.cnt);
  return Number.isFinite(cnt) ? cnt : 0;
};

/** The look-alike limit from the sampled distances. */
const limitFrom = (result: Rows): number => {
  const far = farDistanceOf((result?.rows ?? []).map(r => Number((r as { distance?: number }).distance)));
  return Number.isFinite(far) && far > 0 ? standOutLimit(far) : MAX_VECTOR_DISTANCE;
};

/** KNN rows that stand out enough, closest first. */
const lookAlikesFrom = (result: Rows, maxDistance: number): LookAlike[] =>
  ((result?.rows ?? []) as unknown as Array<{ document_id: number; distance: number }>)
    .filter(r => r.distance <= maxDistance)
    .map(r => ({ documentId: r.document_id, distance: r.distance }));

/**
 * The query's bytes. op-sqlite binds a typed array by its whole underlying
 * buffer, so a view into a bigger buffer is copied out first.
 */
const blobOf = (queryVector: Float32Array): Uint8Array =>
  queryVector.byteOffset === 0 && queryVector.byteLength === queryVector.buffer.byteLength
    ? new Uint8Array(queryVector.buffer)
    : new Uint8Array(queryVector.slice().buffer);

const knnLimit = (limit: number) => Math.max(1, Math.floor(limit));

/**
 * The photos that look like `queryVector`, closest first, at most `limit`.
 * Only photos that stand out for this query are returned (see above), so a
 * query nothing matches returns an empty list instead of the nearest photos.
 *
 * Runs on the read connection, off the JS thread: the KNN scan reads every
 * stored vector, and on a slow phone with thousands of photos that is long
 * enough to freeze scrolling and typing if it ran on the JS thread. (There is
 * no sync version, so nothing can run it there by mistake.)
 */
export const findLookAlikesAsync = async (queryVector: Float32Array, limit = 50): Promise<LookAlike[]> => {
  if (!isVecAvailable()) return [];
  try {
    const db = getReadDb();
    const blob = blobOf(queryVector);
    const count = countFrom(await db.execute(COUNT_SQL));
    let maxDistance = MAX_VECTOR_DISTANCE;
    if (count >= MIN_PHOTOS_FOR_STAND_OUT) {
      try {
        maxDistance = limitFrom(await db.execute(SAMPLE_SQL, [blob, sampleStride(count)]));
      } catch (e) {
        AppLogger.warn('DB', 'Could not read the far photo distance, using the fixed limit:', e);
      }
    }
    return lookAlikesFrom(await db.execute(KNN_SQL, [blob, knnLimit(limit)]), maxDistance);
  } catch (e) {
    AppLogger.warn('DB', 'findLookAlikesAsync failed:', e);
    return [];
  }
};

/** What the look-alike rule saw for one query: for measuring and tuning it (the search bench). */
export interface LookAlikeDiagnostics {
  /** Photos with a vector. */
  photos: number;
  /** The FAR_PERCENTILE distance of the sample, or null when not measured (small gallery or failure). */
  farDistance: number | null;
  /** The furthest a photo could be and still count (what findLookAlikesAsync used). */
  limit: number;
  /** The `k` closest photos, closest first, whether or not they count. */
  nearest: LookAlike[];
}

/**
 * The same measurements findLookAlikesAsync makes, without the cut: the
 * closest photos with their distances, the far distance and the limit. Read
 * only, on the read connection. Null without the vector index.
 */
export const lookAlikeDiagnosticsAsync = async (queryVector: Float32Array, k = 50): Promise<LookAlikeDiagnostics | null> => {
  if (!isVecAvailable()) return null;
  try {
    const db = getReadDb();
    const blob = blobOf(queryVector);
    const photos = countFrom(await db.execute(COUNT_SQL));
    let farDistance: number | null = null;
    if (photos >= MIN_PHOTOS_FOR_STAND_OUT) {
      const far = farDistanceOf(
        ((await db.execute(SAMPLE_SQL, [blob, sampleStride(photos)]))?.rows ?? []).map(r => Number((r as { distance?: number }).distance)),
      );
      farDistance = Number.isFinite(far) && far > 0 ? far : null;
    }
    const limit = farDistance !== null ? standOutLimit(farDistance) : MAX_VECTOR_DISTANCE;
    const nearest = lookAlikesFrom(await db.execute(KNN_SQL, [blob, knnLimit(k)]), Infinity);
    return { photos, farDistance, limit, nearest };
  } catch (e) {
    AppLogger.warn('DB', 'lookAlikeDiagnosticsAsync failed:', e);
    return null;
  }
};

/** Store a 512-dim float32 embedding vector for a document. Returns false when it wasn't stored. */
export const indexEmbedding = (documentId: number, embedding: Float32Array): boolean => {
  if (!isVecAvailable()) return false;
  try {
    const db = getDb();
    db.executeSync('DELETE FROM vec_index WHERE document_id = ?', [documentId]);
    db.executeSync(
      'INSERT INTO vec_index (document_id, embedding) VALUES (?, vec_f32(?))',
      [documentId, new Uint8Array(embedding.buffer)]
    );
    AppLogger.info('DB', `Vector indexed ✅ doc_id=${documentId}`);
    return true;
  } catch (e) {
    AppLogger.warn('DB', 'Vector index failed:', e);
    return false;
  }
};

/** A document's stored vector, or null (to give a byte-identical copy the same one). */
export const getEmbedding = (documentId: number): Float32Array | null => {
  if (!isVecAvailable()) return null;
  try {
    const row = getDb().executeSync('SELECT embedding FROM vec_index WHERE document_id = ? LIMIT 1', [documentId])
      ?.rows?.[0] as { embedding?: ArrayBuffer | ArrayBufferView } | undefined;
    const blob = row?.embedding;
    if (!blob) return null;
    const bytes = blob instanceof ArrayBuffer ? new Uint8Array(blob) : new Uint8Array(blob.buffer, blob.byteOffset, blob.byteLength);
    if (bytes.byteLength % 4 !== 0 || bytes.byteLength === 0) return null;
    return new Float32Array(bytes.slice().buffer);
  } catch (e) {
    AppLogger.warn('DB', 'getEmbedding failed:', e);
    return null;
  }
};

/** Check if a document has an embedding stored */
export const hasEmbedding = (documentId: number): boolean => {
  if (!isVecAvailable()) return false;
  try {
    const db = getDb();
    const result = db.executeSync(
      'SELECT document_id FROM vec_index WHERE document_id = ? LIMIT 1',
      [documentId]
    );
    const rows = result?.rows || [];
    return rows.length > 0;
  } catch {
    return false;
  }
};

/** Get embedding count for stats */
export const getEmbeddingCount = (): number => {
  if (!isVecAvailable()) return 0;
  try {
    return countFrom(getDb().executeSync(COUNT_SQL));
  } catch {
    return 0;
  }
};

/** An indexed image that has no embedding yet. */
export interface MissingEmbedding {
  id: number;
  filePath: string;
}

/**
 * Image rows that still need a vector: photos indexed before CLIP worked,
 * whose encoding failed fewer than MAX_ATTEMPTS times, or whose vector came
 * from an older model. Rows with no `files` state (indexed outside sync) count
 * when they have no vector. Used by the embedding backfill.
 * Newest first; pass the last id seen as `beforeId` to page past rows that
 * failed to encode, so the backfill never loops on them.
 */
export const getImagesMissingEmbeddings = (limit = 50, beforeId = Number.MAX_SAFE_INTEGER): MissingEmbedding[] => {
  if (!isVecAvailable()) return [];
  try {
    const db = getDb();
    const result = db.executeSync(
      `SELECT d.id AS id, d.filePath AS filePath FROM document_index d
       LEFT JOIN files f ON f.uri = d.filePath
       WHERE d.type = 'IMAGE' AND d.id < ?
         AND ((f.uri IS NULL AND d.id NOT IN (SELECT document_id FROM vec_index))
           OR (f.ocr_status = 'done' AND (f.embed_status = 'pending'
             OR (f.embed_status = 'failed' AND f.attempts < ?)
             OR (f.embed_status = 'done' AND (f.embed_model IS NULL OR f.embed_model != ?)))))
       ORDER BY d.id DESC
       LIMIT ?`,
      [beforeId, MAX_ATTEMPTS, CURRENT_EMBED_MODEL, limit]
    );
    const rows = (result?.rows || []) as unknown as MissingEmbedding[];
    return rows.map(r => ({ id: r.id, filePath: r.filePath }));
  } catch (e) {
    AppLogger.warn('DB', 'getImagesMissingEmbeddings failed:', e);
    return [];
  }
};

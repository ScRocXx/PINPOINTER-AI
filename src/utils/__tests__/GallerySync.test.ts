/**
 * GallerySync.test.ts — unit tests for the gallery sync engine.
 *
 * Covers performQuickSync (foreground + fire-and-forget background phase),
 * performFullGallerySync (batched deep sync with cursor resume), the
 * per-photo steps (readPhoto reads the words, makeVectors makes the CLIP
 * vectors), the rounds the loops work in (words one model at a time, then
 * vectors, so the readers and the image model take turns in memory), the
 * gates every loop waits at, and the cursor / limit helpers.
 *
 * Fakes: timers (the engine sleeps 200–500ms between batches), CameraRoll,
 * AsyncStorage, VisionPipeline (readRound reads photo by photo with a fake
 * analyzeImage, as it does without the native reader), EmbeddingService.encodeImage
 * (returns null, "no CLIP models", unless a test gives it a vector), and the
 * real in-memory op-sqlite mock behind src/database/*.
 */
import { CameraRoll } from '@react-native-camera-roll/camera-roll';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { NativeModules } from 'react-native';

import {
  FIRST_ROUND,
  performQuickSync,
  performFullGallerySync,
  loadSavedCursor,
  clearSyncCursor,
  getGalleryTotalCount,
  backfillEmbeddings,
  readPhoto,
  makeVectors,
  __resetEncoderProven,
  QUICK_SYNC_LIMIT,
  PHOTO_ROUND,
} from '../GallerySync';
import { analyzeImage } from '../VisionPipeline';
import { encodeImage } from '../../services/EmbeddingService';
import * as DatabaseDocuments from '../../database/documents';
import * as DatabaseTransactions from '../../database/transactions';
import * as DatabaseVectors from '../../database/vectors';
import {
  setupDatabase,
  clearIndex,
  getIndexedCount,
  isFileIndexed,
  getEmbeddingCount,
  indexDocument,
  getFileState,
  markEmbedDone,
  markOcrDone,
  noteFileSeen,
  readIndexingJson,
  readIndexingState,
  writeIndexingState,
} from '../../database';
import { CURRENT_EMBED_MODEL, MAX_ATTEMPTS } from '../../database/fileState';
import { getDocumentByPath, getDocumentId } from '../../database/documents';
import { getEmbedding } from '../../database/vectors';
import { AppLogger } from '../AppLogger';
import { QUIET_AFTER_MS, __resetInteractionGate, noteInteraction } from '../../services/InteractionGate';
import { LOW_MEMORY_PAUSE_MS, __resetModelMemory, holdForSpeech, noteMemoryLow } from '../../services/ModelMemory';

// readRound as it works without the native PhotoReader: photo by photo with
// analyzeImage (VisionPipeline.test.ts covers its passes, one model at a time).
jest.mock('../VisionPipeline', () => {
  const analyze = jest.fn();
  return {
    analyzeImage: analyze,
    readRound: jest.fn(async (
      uris: string[],
      onRead: (uri: string, result: unknown) => void,
      turn: () => Promise<boolean> = async () => true,
      onReading?: (uri: string | null) => void,
    ) => {
      for (const uri of uris) {
        if (!(await turn())) return;
        let result: unknown;
        onReading?.(uri);
        try {
          result = await analyze(uri);
        } catch (e) {
          result = e instanceof Error ? e : new Error(String(e));
        } finally {
          onReading?.(null);
        }
        onRead(uri, result);
      }
    }),
  };
});

jest.mock('../../services/EmbeddingService', () => ({
  encodeImage: jest.fn(),
}));

const encodeImageMock = encodeImage as jest.Mock;

const getPhotosMock = CameraRoll.getPhotos as jest.Mock;
const analyzeImageMock = analyzeImage as jest.Mock;
const asyncStoreReset = AsyncStorage as unknown as { __reset: () => void };

// ─── test helpers ───────────────────────────────────────────────────────────

const uriFor = (i: number): string => `file:///gallery/photo_${i}.jpg`;

/**
 * Serve `total` photos through CameraRoll.getPhotos, paginated according to
 * the requested `first` / `after` cursor (cursor_N == photo index N).
 */
const mockGallery = (total: number): void => {
  getPhotosMock.mockImplementation(
    async (params: { first: number; after?: string; assetType?: string }) => {
      const start = params.after ? parseInt(params.after.replace('cursor_', ''), 10) : 0;
      const end = Math.min(start + params.first, total);
      const edges = [];
      for (let i = start; i < end; i++) {
        edges.push({ node: { image: { uri: uriFor(i) } } });
      }
      const has_next_page = end < total;
      return {
        edges,
        page_info: {
          has_next_page,
          end_cursor: has_next_page ? `cursor_${end}` : undefined,
        },
      };
    },
  );
};

const visionResult = (uri: string, overrides = {}) => ({
  detection_type: 'TEXT' as const,
  raw_text: `ocr text for ${uri}`,
  content: `ocr text for ${uri}`,
  search_index: ['ocr'],
  optimized_status: 'ok',
  ...overrides,
});

/** Where `uri` comes in a mock's calls, as a global call order (for "read before encoded"). */
const callOrder = (mock: jest.Mock, uri: string): number =>
  mock.mock.invocationCallOrder[mock.mock.calls.findIndex((c) => c[0] === uri)];

/** Run a full deep sync to completion under fake timers. */
const runFullSync = async (
  onProgress: (count: number, uri?: string) => void,
  cancelRef?: { current: boolean },
  resumeFrom?: string,
) => {
  const p = performFullGallerySync(onProgress, cancelRef, resumeFrom);
  // Attach a handler immediately so a mid-run rejection is never "unhandled"
  // while we advance timers; callers still observe it via `return p`.
  p.catch(() => {});
  await jest.advanceTimersByTimeAsync(60_000);
  return p;
};

// ─── setup ──────────────────────────────────────────────────────────────────

beforeAll(() => {
  setupDatabase();
});

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  asyncStoreReset.__reset();
  clearIndex();
  __resetEncoderProven();
  __resetInteractionGate();
  __resetModelMemory();
  analyzeImageMock.mockImplementation(async (uri: string) => visionResult(uri));
  // default: no CLIP models, so no vectors (tests that need them give one)
  encodeImageMock.mockReset();
  encodeImageMock.mockResolvedValue(null);
  // default: empty gallery
  getPhotosMock.mockResolvedValue({
    edges: [],
    page_info: { has_next_page: false, end_cursor: undefined },
  });
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

// ─── performQuickSync ───────────────────────────────────────────────────────

describe('performQuickSync', () => {
  test('indexes every photo in a small gallery and reports the processed count', async () => {
    mockGallery(5);
    const onProgress = jest.fn();
    const indexSpy = jest.spyOn(DatabaseDocuments, 'indexDocument');

    const result = await performQuickSync(onProgress);

    expect(result).toEqual({ processed: 5, wasCancelled: false });
    expect(getIndexedCount()).toBe(5);
    expect(analyzeImageMock).toHaveBeenCalledTimes(5);
    // every photo was passed to indexDocument with its own uri, as an IMAGE
    expect(indexSpy.mock.calls.map((c) => c[2]).sort()).toEqual(
      [0, 1, 2, 3, 4].map((i) => uriFor(i)).sort(),
    );
    expect(indexSpy.mock.calls.every((c) => c[3] === 'IMAGE')).toBe(true);
    expect([0, 1, 2, 3, 4].every((i) => isFileIndexed(uriFor(i)))).toBe(true);
  });

  test('calls onProgress with strictly increasing counts', async () => {
    mockGallery(5);
    const onProgress = jest.fn();

    await performQuickSync(onProgress);

    expect(onProgress.mock.calls.map((c) => c[0])).toEqual([1, 2, 3, 4, 5]);
  });

  test('requests photos in QUICK_BATCH_SIZE pages of 50', async () => {
    mockGallery(3);

    await performQuickSync(jest.fn());

    expect(getPhotosMock).toHaveBeenCalledWith({
      first: 50,
      after: undefined,
      assetType: 'Photos',
    });
  });

  test('skips already-indexed photos without re-analyzing them', async () => {
    const indexSpy = jest.spyOn(DatabaseDocuments, 'indexDocument');
    indexDocument(null, 'old content', uriFor(2), 'IMAGE', 'TEXT');
    indexSpy.mockClear(); // ignore the pre-index call above
    mockGallery(5);
    const onProgress = jest.fn();

    const result = await performQuickSync(onProgress);

    // skipped photos still count as processed (source increments regardless)
    expect(result.processed).toBe(5);
    const analyzedUris = analyzeImageMock.mock.calls.map((c) => c[0] as string);
    expect(analyzedUris).not.toContain(uriFor(2));
    expect(analyzedUris).toHaveLength(4);
    expect(getIndexedCount()).toBe(5);
    // the pre-existing row was never re-indexed, so its content is untouched
    expect(indexSpy.mock.calls.some((c) => c[2] === uriFor(2))).toBe(false);
    expect(isFileIndexed(uriFor(2))).toBe(true);
  });

  test('continues past per-photo failures: failed photo left unindexed for retry, no transaction opened', async () => {
    analyzeImageMock.mockImplementation(async (uri: string) => {
      if (uri === uriFor(1)) throw new Error('OCR exploded');
      return visionResult(uri);
    });
    const warnSpy = jest.spyOn(AppLogger, 'warn');
    const beginSpy = jest.spyOn(DatabaseTransactions, 'beginTransaction');
    const commitSpy = jest.spyOn(DatabaseTransactions, 'commitTransaction');
    const rollbackSpy = jest.spyOn(DatabaseTransactions, 'rollbackTransaction');
    const indexSpy = jest.spyOn(DatabaseDocuments, 'indexDocument');
    mockGallery(5);

    const result = await performQuickSync(jest.fn());

    expect(result).toEqual({ processed: 5, wasCancelled: false });
    // the failed photo gets no placeholder row, so the next sync retries it
    expect(getIndexedCount()).toBe(4);
    expect(isFileIndexed(uriFor(1))).toBe(false);
    expect(indexSpy.mock.calls.some((c) => c[2] === uriFor(1))).toBe(false);
    expect(
      indexSpy.mock.calls.find((c) => c[2] === uriFor(0))?.[1],
    ).toContain('ocr text');
    // transaction discipline: the DB writes are wrapped only after analysis
    // succeeds, so the failed photo never opens a transaction
    expect(beginSpy).toHaveBeenCalledTimes(4);
    expect(commitSpy).toHaveBeenCalledTimes(4);
    expect(rollbackSpy).not.toHaveBeenCalled();
    // the failure is recorded so retries are capped
    expect(getFileState(uriFor(1))).toMatchObject({ ocr_status: 'failed', attempts: 1 });
    expect(warnSpy).toHaveBeenCalledWith(
      'GallerySync',
      expect.stringContaining(uriFor(1)),
      expect.any(Error),
    );
  });

  test('wraps each photo in a begin/commit transaction on the happy path', async () => {
    const beginSpy = jest.spyOn(DatabaseTransactions, 'beginTransaction');
    const commitSpy = jest.spyOn(DatabaseTransactions, 'commitTransaction');
    const rollbackSpy = jest.spyOn(DatabaseTransactions, 'rollbackTransaction');
    mockGallery(3);

    await performQuickSync(jest.fn());

    expect(beginSpy).toHaveBeenCalledTimes(3);
    expect(commitSpy).toHaveBeenCalledTimes(3);
    expect(rollbackSpy).not.toHaveBeenCalled();
  });

  test('caps the foreground phase at QUICK_SYNC_LIMIT and finishes the rest in the background', async () => {
    mockGallery(70);
    const onProgress = jest.fn();

    const result = await performQuickSync(onProgress);

    expect(QUICK_SYNC_LIMIT).toBe(50);
    expect(result).toEqual({ processed: 50, wasCancelled: false, nextCursor: 'cursor_50' });
    expect(onProgress).toHaveBeenCalledTimes(50);
    expect(onProgress).toHaveBeenLastCalledWith(50);

    // background phase drains the remaining 20 once its sleeps elapse
    await jest.advanceTimersByTimeAsync(10_000);
    expect(getIndexedCount()).toBe(70);
  });

  test('returns immediately while the background phase is still running (fire-and-forget)', async () => {
    mockGallery(120);
    const onProgress = jest.fn();

    const result = await performQuickSync(onProgress);
    expect(result.processed).toBe(50);

    // flush queued microtasks but do NOT elapse any timers
    await jest.advanceTimersByTimeAsync(0);
    const countAfterForeground = getIndexedCount();
    expect(countAfterForeground).toBeGreaterThanOrEqual(50);
    expect(countAfterForeground).toBeLessThan(120); // background not finished yet

    await jest.advanceTimersByTimeAsync(60_000);
    expect(getIndexedCount()).toBe(120);
  });

  test('handles an empty gallery cleanly', async () => {
    const onProgress = jest.fn();

    const result = await performQuickSync(onProgress);

    expect(result).toEqual({ processed: 0, wasCancelled: false });
    expect(onProgress).not.toHaveBeenCalled();
    expect(getIndexedCount()).toBe(0);
  });

  test('honours a cancel request mid-run and never starts the background phase', async () => {
    // 60 photos => has_next_page stays true, so the cancel is observed at the
    // top of the page loop and reported as wasCancelled: true
    mockGallery(60);
    const cancelRef = { current: false };
    const onProgress = jest.fn((count: number) => {
      if (count >= 3) cancelRef.current = true;
    });

    const result = await performQuickSync(onProgress, cancelRef);

    expect(result).toEqual({ processed: 3, wasCancelled: true });
    await jest.advanceTimersByTimeAsync(5_000);
    expect(getIndexedCount()).toBe(3); // no background work ran
  });

  test('cancel on the final gallery page exits the loop without the cancelled flag', async () => {
    // single page (has_next_page === false): the `break` leaves the page loop
    // and the while condition is already false, so the top-of-loop cancel
    // check never runs — processed count is still honoured
    mockGallery(20);
    const cancelRef = { current: false };
    const onProgress = jest.fn((count: number) => {
      if (count >= 3) cancelRef.current = true;
    });

    const result = await performQuickSync(onProgress, cancelRef);

    expect(result).toEqual({ processed: 3, wasCancelled: false });
    expect(getIndexedCount()).toBe(3);
  });

  test('returns immediately when already cancelled before starting', async () => {
    const result = await performQuickSync(jest.fn(), { current: true });

    expect(result).toEqual({ processed: 0, wasCancelled: true });
    expect(getPhotosMock).not.toHaveBeenCalled();
    expect(getIndexedCount()).toBe(0);
  });
});

// ─── performFullGallerySync ─────────────────────────────────────────────────

describe('when each photo was taken', () => {
  test('stores the gallery\'s taken time (seconds) as ms, for date searches', async () => {
    getPhotosMock.mockResolvedValue({
      edges: [{ node: { image: { uri: uriFor(0) }, timestamp: 1699780000, modificationTimestamp: 1699790000 } }],
      page_info: { has_next_page: false, end_cursor: undefined },
    });
    const indexSpy = jest.spyOn(DatabaseDocuments, 'indexDocument');
    await performQuickSync(jest.fn(), undefined, { background: false });
    expect(indexSpy.mock.calls[0][5]).toBe(1699780000000);
  });
});

describe('byte-identical copies (WhatsApp keeps several)', () => {
  afterEach(() => {
    delete NativeModules.PhotoReader;
  });

  test('a copy in the same round takes its twin\'s words and new vector: read once, encoded once', async () => {
    NativeModules.PhotoReader = { fingerprint: jest.fn(async () => 'abc:1234') };
    const vector = new Float32Array(512).fill(0.5);
    encodeImageMock.mockResolvedValue(vector);
    mockGallery(2);

    await performQuickSync(jest.fn(), undefined, { background: false });

    expect(analyzeImageMock).toHaveBeenCalledTimes(1);
    expect(encodeImageMock).toHaveBeenCalledTimes(1);
    expect(isFileIndexed(uriFor(0))).toBe(true);
    expect(isFileIndexed(uriFor(1))).toBe(true);
    const [first, copy] = [0, 1].map(i => getDocumentByPath(uriFor(i)));
    expect(copy?.content).toBe(first?.content);
    expect(getEmbedding(getDocumentId(uriFor(1))!)).toEqual(vector);
    expect(getFileState(uriFor(1))).toMatchObject({ ocr_status: 'done', embed_status: 'done', fingerprint: 'abc:1234' });
  });

  test('a copy found later takes its twin\'s words and vector at once', async () => {
    NativeModules.PhotoReader = { fingerprint: jest.fn(async () => 'abc:1234') };
    const vector = new Float32Array(512).fill(0.5);
    encodeImageMock.mockResolvedValue(vector);
    mockGallery(1);
    await performQuickSync(jest.fn(), undefined, { background: false });
    encodeImageMock.mockClear();

    mockGallery(2);
    await performQuickSync(jest.fn(), undefined, { background: false });

    expect(analyzeImageMock).toHaveBeenCalledTimes(1);
    expect(encodeImageMock).not.toHaveBeenCalled();
    expect(getEmbedding(getDocumentId(uriFor(1))!)).toEqual(vector);
  });

  test('a vector from an older model is not copied: the round encodes the photo once and the copy takes that', async () => {
    NativeModules.PhotoReader = { fingerprint: jest.fn(async () => 'abc:1234') };
    encodeImageMock.mockResolvedValue(new Float32Array(512).fill(0.5));
    mockGallery(1);
    await performQuickSync(jest.fn(), undefined, { background: false });
    markEmbedDone(uriFor(0), 'old-model');
    const fresh = new Float32Array(512).fill(0.7);
    encodeImageMock.mockClear();
    encodeImageMock.mockResolvedValue(fresh);

    mockGallery(2);
    await performQuickSync(jest.fn(), undefined, { background: false });

    expect(analyzeImageMock).toHaveBeenCalledTimes(1);
    expect(encodeImageMock).toHaveBeenCalledTimes(1);
    expect(getEmbedding(getDocumentId(uriFor(0))!)).toEqual(fresh);
    expect(getEmbedding(getDocumentId(uriFor(1))!)).toEqual(fresh);
    expect(getFileState(uriFor(1))).toMatchObject({ ocr_status: 'done', embed_status: 'done', embed_model: CURRENT_EMBED_MODEL });
  });

  test('different files are each read', async () => {
    let n = 0;
    NativeModules.PhotoReader = { fingerprint: jest.fn(async () => `fp${n++}:1`) };
    mockGallery(2);
    await performQuickSync(jest.fn(), undefined, { background: false });
    expect(analyzeImageMock).toHaveBeenCalledTimes(2);
  });
});

describe('stepping aside while the phone is in use', () => {
  test('the next photo waits while someone is scrolling, then indexing carries on', async () => {
    mockGallery(3);
    noteInteraction();
    const p = performQuickSync(jest.fn(), undefined, { background: false });

    await jest.advanceTimersByTimeAsync(QUIET_AFTER_MS / 2);
    expect(analyzeImageMock).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(QUIET_AFTER_MS);
    await expect(p).resolves.toMatchObject({ processed: 3, wasCancelled: false });
    expect(analyzeImageMock).toHaveBeenCalledTimes(3);
  });

  test('pausing while it waits stops deep sync and keeps the cursor', async () => {
    mockGallery(25);
    const cancel = { current: false };
    noteInteraction();
    const p = performFullGallerySync(jest.fn(), cancel);
    p.catch(() => {});
    await jest.advanceTimersByTimeAsync(100);
    cancel.current = true;
    await jest.advanceTimersByTimeAsync(1000);

    await expect(p).resolves.toEqual({ processed: 0, wasCancelled: true });
    expect(analyzeImageMock).not.toHaveBeenCalled();
  });

  test('indexing waits while the voice model is in memory, then carries on', async () => {
    mockGallery(3);
    await holdForSpeech(true);
    const p = performQuickSync(jest.fn(), undefined, { background: false });

    await jest.advanceTimersByTimeAsync(10_000);
    expect(analyzeImageMock).not.toHaveBeenCalled();

    await holdForSpeech(false);
    await jest.advanceTimersByTimeAsync(1_000);
    await expect(p).resolves.toMatchObject({ processed: 3, wasCancelled: false });
    expect(analyzeImageMock).toHaveBeenCalledTimes(3);
  });

  test('after Android says memory is low, indexing waits, then carries on', async () => {
    mockGallery(3);
    noteMemoryLow('test');
    const p = performQuickSync(jest.fn(), undefined, { background: false });

    await jest.advanceTimersByTimeAsync(LOW_MEMORY_PAUSE_MS - 1_000);
    expect(analyzeImageMock).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(2_000);
    await expect(p).resolves.toMatchObject({ processed: 3, wasCancelled: false });
    expect(analyzeImageMock).toHaveBeenCalledTimes(3);
  });

  test('stopping deep sync while it waits for the voice model ends the job', async () => {
    mockGallery(25);
    const cancel = { current: false };
    await holdForSpeech(true);
    const p = performFullGallerySync(jest.fn(), cancel);
    p.catch(() => {});
    await jest.advanceTimersByTimeAsync(3_000);
    cancel.current = true;
    await jest.advanceTimersByTimeAsync(2_000);

    await expect(p).resolves.toEqual({ processed: 0, wasCancelled: true });
    expect(analyzeImageMock).not.toHaveBeenCalled();
  });
});

describe('performFullGallerySync', () => {
  test('indexes all photos across multiple 10-photo batches', async () => {
    mockGallery(25);
    const onProgress = jest.fn();

    const result = await runFullSync(onProgress);

    expect(result).toEqual({ processed: 25, wasCancelled: false });
    expect(getIndexedCount()).toBe(25);
    expect(analyzeImageMock).toHaveBeenCalledTimes(25);
  });

  test('reports (count, uri) progress for every photo', async () => {
    mockGallery(5);
    const onProgress = jest.fn();

    await runFullSync(onProgress);

    expect(onProgress).toHaveBeenCalledTimes(5);
    expect(onProgress).toHaveBeenNthCalledWith(1, 1, uriFor(0));
    expect(onProgress).toHaveBeenNthCalledWith(5, 5, uriFor(4));
  });

  test('paces itself: parks at the inter-batch sleep instead of rushing through', async () => {
    mockGallery(25);
    const onProgress = jest.fn();
    let settled = false;
    const p = performFullGallerySync(onProgress).then((r) => {
      settled = true;
      return r;
    });

    // advance less than DEEP_SLEEP_MS (200ms): first batch done, sync not finished
    await jest.advanceTimersByTimeAsync(50);
    expect(settled).toBe(false);
    expect(onProgress).toHaveBeenCalledTimes(10);

    await jest.advanceTimersByTimeAsync(60_000);
    const result = await p;
    expect(settled).toBe(true);
    expect(result.processed).toBe(25);
  });

  test('requests photos in DEEP_BATCH_SIZE pages of 10', async () => {
    mockGallery(3);

    await runFullSync(jest.fn());

    expect(getPhotosMock).toHaveBeenCalledWith({
      first: 10,
      after: undefined,
      assetType: 'Photos',
    });
  });

  test('skips already-indexed photos without re-analyzing them', async () => {
    indexDocument(null, 'old content', uriFor(0), 'IMAGE', 'TEXT');
    indexDocument(null, 'old content', uriFor(5), 'IMAGE', 'TEXT');
    mockGallery(10);

    const result = await runFullSync(jest.fn());

    expect(result.processed).toBe(10);
    const analyzedUris = analyzeImageMock.mock.calls.map((c) => c[0] as string);
    expect(analyzedUris).not.toContain(uriFor(0));
    expect(analyzedUris).not.toContain(uriFor(5));
    expect(analyzedUris).toHaveLength(8);
    expect(getIndexedCount()).toBe(10);
  });

  test('recovers from per-photo errors: failed photo recorded and left for retry', async () => {
    analyzeImageMock.mockImplementation(async (uri: string) => {
      if (uri === uriFor(3)) throw new Error('OCR exploded');
      return visionResult(uri);
    });
    const warnSpy = jest.spyOn(AppLogger, 'warn');
    const rollbackSpy = jest.spyOn(DatabaseTransactions, 'rollbackTransaction');
    const commitSpy = jest.spyOn(DatabaseTransactions, 'commitTransaction');
    const indexSpy = jest.spyOn(DatabaseDocuments, 'indexDocument');
    mockGallery(10);

    const result = await runFullSync(jest.fn());

    expect(result).toEqual({ processed: 10, wasCancelled: false });
    expect(getIndexedCount()).toBe(9);
    expect(isFileIndexed(uriFor(3))).toBe(false);
    expect(indexSpy.mock.calls.some((c) => c[2] === uriFor(3))).toBe(false);
    expect(rollbackSpy).not.toHaveBeenCalled();
    expect(commitSpy).toHaveBeenCalledTimes(9);
    expect(getFileState(uriFor(3))).toMatchObject({ ocr_status: 'failed', attempts: 1 });
    expect(warnSpy).toHaveBeenCalledWith(
      'GallerySync',
      expect.stringContaining(uriFor(3)),
      expect.any(Error),
    );
  });

  test("indexes empty OCR output as the 'image' placeholder", async () => {
    analyzeImageMock.mockResolvedValue(
      visionResult(uriFor(0), { detection_type: 'OBJECT', raw_text: '   ', content: '   ' }),
    );
    const indexSpy = jest.spyOn(DatabaseDocuments, 'indexDocument');
    mockGallery(1);

    await runFullSync(jest.fn());

    expect(indexSpy).toHaveBeenCalledWith(null, 'image', uriFor(0), 'IMAGE', 'OBJECT', null);
    expect(isFileIndexed(uriFor(0))).toBe(true);
  });

  test('wraps each photo in a begin/commit transaction on the happy path', async () => {
    const beginSpy = jest.spyOn(DatabaseTransactions, 'beginTransaction');
    const commitSpy = jest.spyOn(DatabaseTransactions, 'commitTransaction');
    const rollbackSpy = jest.spyOn(DatabaseTransactions, 'rollbackTransaction');
    mockGallery(4);

    await runFullSync(jest.fn());

    expect(beginSpy).toHaveBeenCalledTimes(4);
    expect(commitSpy).toHaveBeenCalledTimes(4);
    expect(rollbackSpy).not.toHaveBeenCalled();
  });

  test('saves the cursor on cancel and resumes from it on the next run', async () => {
    mockGallery(20);
    const cancelRef = { current: false };
    const onProgress = jest.fn((count: number) => {
      if (count >= 15) cancelRef.current = true;
    });

    const cancelled = await runFullSync(onProgress, cancelRef);

    expect(cancelled).toEqual({ processed: 15, wasCancelled: true });
    expect(await loadSavedCursor()).toBe('cursor_10');

    // resume: picks up the saved cursor automatically, skips already-indexed
    const resumed = await runFullSync(jest.fn());
    expect(resumed).toEqual({ processed: 10, wasCancelled: false });
    expect(getIndexedCount()).toBe(20);
    // successful completion clears the cursor
    expect(await loadSavedCursor()).toBeUndefined();
  });

  test('accepts an explicit resumeFrom cursor', async () => {
    mockGallery(20);

    const result = await runFullSync(jest.fn(), undefined, 'cursor_10');

    expect(result).toEqual({ processed: 10, wasCancelled: false });
    expect(getIndexedCount()).toBe(10);
    const analyzedUris = analyzeImageMock.mock.calls.map((c) => c[0] as string);
    expect(analyzedUris[0]).toBe(uriFor(10));
  });

  test('saves the cursor and rethrows when getPhotos itself fails', async () => {
    getPhotosMock.mockRejectedValueOnce(new Error('camera roll exploded'));

    await expect(runFullSync(jest.fn())).rejects.toThrow('camera roll exploded');
    expect(getIndexedCount()).toBe(0);
  });

  test('clears any stale cursor after a successful run', async () => {
    writeIndexingState('gallery_cursor', 'cursor_stale');
    mockGallery(3);

    await runFullSync(jest.fn());

    expect(await loadSavedCursor()).toBeUndefined();
  });

  test('keeps its place in the database, next to the files it describes', async () => {
    mockGallery(20);
    const cancelRef = { current: false };

    await runFullSync(jest.fn((count: number) => { if (count >= 15) cancelRef.current = true; }), cancelRef);

    expect(readIndexingState('gallery_cursor')).toBe('cursor_10');
    expect(await AsyncStorage.getItem('gallery_sync_cursor')).toBeNull();
  });

  test('notes the photo a reader has, and clears the note once the read is back', async () => {
    const notes: unknown[] = [];
    analyzeImageMock.mockImplementation(async (uri: string) => {
      notes.push(readIndexingJson('working_on'));
      if (uri === uriFor(1)) throw new Error('unreadable');
      return visionResult(uri);
    });
    mockGallery(2);

    await runFullSync(jest.fn());

    expect(notes).toEqual([
      expect.objectContaining({ uri: uriFor(0), kind: 'IMAGE', stage: 'ocr', pid: 4242 }),
      expect.objectContaining({ uri: uriFor(1), kind: 'IMAGE', stage: 'ocr' }),
    ]);
    // Cleared after a failed read too: only a call that never comes back leaves it.
    expect(readIndexingState('working_on')).toBeNull();
  });

  test('notes the photo while its vector is made', async () => {
    let note: unknown = null;
    encodeImageMock.mockImplementation(async () => {
      note = readIndexingJson('working_on');
      return new Float32Array(512);
    });
    mockGallery(1);

    await runFullSync(jest.fn());

    expect(note).toEqual(expect.objectContaining({ uri: uriFor(0), kind: 'IMAGE', stage: 'embed' }));
    expect(readIndexingState('working_on')).toBeNull();
  });

  test('makes each photo\'s vector after reading it', async () => {
    const embedding = new Float32Array([0.1, 0.2, 0.3]);
    encodeImageMock.mockResolvedValue(embedding);
    const embeddingSpy = jest.spyOn(DatabaseVectors, 'indexEmbedding');
    mockGallery(1);

    await runFullSync(jest.fn());

    expect(encodeImageMock).toHaveBeenCalledWith(uriFor(0));
    expect(embeddingSpy).toHaveBeenCalledTimes(1);
    expect(embeddingSpy).toHaveBeenCalledWith(expect.any(Number), embedding);
    expect(getEmbeddingCount()).toBe(1);
  });

  test('a vector that fails to save is recorded as failed, not done', async () => {
    encodeImageMock.mockResolvedValue(new Float32Array(512));
    jest.spyOn(DatabaseVectors, 'indexEmbedding').mockReturnValue(false);
    mockGallery(1);

    await runFullSync(jest.fn());

    expect(isFileIndexed(uriFor(0))).toBe(true);
    expect(getFileState(uriFor(0))).toMatchObject({ ocr_status: 'done', embed_status: 'failed' });
  });

  test('returns immediately when already cancelled before starting', async () => {
    const result = await runFullSync(jest.fn(), { current: true });

    expect(result).toEqual({ processed: 0, wasCancelled: true });
    expect(getPhotosMock).not.toHaveBeenCalled();
  });
});

// ─── cursor helpers & misc ──────────────────────────────────────────────────

describe('cursor helpers', () => {
  test('loadSavedCursor returns undefined when nothing was saved', async () => {
    await expect(loadSavedCursor()).resolves.toBeUndefined();
  });

  test('clearSyncCursor removes a saved cursor', async () => {
    writeIndexingState('gallery_cursor', 'cursor_42');
    await expect(loadSavedCursor()).resolves.toBe('cursor_42');

    await clearSyncCursor();

    await expect(loadSavedCursor()).resolves.toBeUndefined();
  });

  test('takes over the place saved before the update once, next to photos already read', async () => {
    noteFileSeen(uriFor(0), 'IMAGE', 1);
    markOcrDone(uriFor(0));
    await AsyncStorage.setItem('gallery_sync_cursor', 'cursor_40');

    await expect(loadSavedCursor()).resolves.toBe('cursor_40');

    expect(readIndexingState('gallery_cursor')).toBe('cursor_40');
    expect(await AsyncStorage.getItem('gallery_sync_cursor')).toBeNull();
  });

  test('a database with no photo read yet starts from the top instead of the old place', async () => {
    await AsyncStorage.setItem('gallery_sync_cursor', 'cursor_40');

    await expect(loadSavedCursor()).resolves.toBeUndefined();

    expect(readIndexingState('gallery_cursor')).toBeNull();
    expect(await AsyncStorage.getItem('gallery_sync_cursor')).toBeNull();
  });

  test('clearing the index forgets the place too', async () => {
    writeIndexingState('gallery_cursor', 'cursor_42');

    clearIndex();

    await expect(loadSavedCursor()).resolves.toBeUndefined();
  });
});

describe('sync limits', () => {
  test('getGalleryTotalCount adds up the photo albums', async () => {
    (CameraRoll.getAlbums as jest.Mock).mockResolvedValueOnce([
      { id: '1', title: 'Camera', count: 2100, type: 'Album' },
      { id: '2', title: 'WhatsApp Images', count: 300, type: 'Album' },
    ]);
    await expect(getGalleryTotalCount()).resolves.toBe(2400);
    expect(CameraRoll.getAlbums).toHaveBeenCalledWith({ assetType: 'Photos' });
  });

  test('getGalleryTotalCount is 0 with no albums and skips bad counts', async () => {
    (CameraRoll.getAlbums as jest.Mock).mockResolvedValueOnce([]);
    await expect(getGalleryTotalCount()).resolves.toBe(0);
    (CameraRoll.getAlbums as jest.Mock).mockResolvedValueOnce([
      { id: '1', title: 'Camera', count: 5, type: 'Album' },
      { id: '2', title: 'Broken', count: Number.NaN, type: 'Album' },
    ]);
    await expect(getGalleryTotalCount()).resolves.toBe(5);
  });

  test('getGalleryTotalCount is -1 when the gallery cannot be read', async () => {
    (CameraRoll.getAlbums as jest.Mock).mockRejectedValueOnce(new Error('no permission'));
    await expect(getGalleryTotalCount()).resolves.toBe(-1);
  });

  test('QUICK_SYNC_LIMIT is 50', () => {
    expect(QUICK_SYNC_LIMIT).toBe(50);
  });
});

describe('backfillEmbeddings', () => {
  const vec = () => new Float32Array(512).fill(0.01);

  const runBackfill = async (cancelRef?: { current: boolean }) => {
    const p = backfillEmbeddings(cancelRef);
    await jest.advanceTimersByTimeAsync(60_000);
    return p;
  };

  test('adds embeddings to indexed photos that have none', async () => {
    for (let i = 0; i < 3; i++) indexDocument(null, `photo ${i}`, uriFor(i), 'IMAGE', 'TEXT');
    encodeImageMock.mockResolvedValue(vec());

    const added = await runBackfill();

    expect(added).toBe(3);
    expect(getEmbeddingCount()).toBe(3);
    expect(encodeImageMock).toHaveBeenCalledWith(uriFor(0));
  });

  test('skips documents (PDFs) and photos that already have a vector', async () => {
    const withVec = indexDocument(null, 'has vector', uriFor(0), 'IMAGE', 'TEXT')!;
    DatabaseVectors.indexEmbedding(withVec, vec());
    indexDocument('Doc', 'pdf text', '/docs/a.pdf', 'DOCUMENT', 'TEXT');
    indexDocument(null, 'needs vector', uriFor(1), 'IMAGE', 'TEXT');
    encodeImageMock.mockResolvedValue(vec());

    const added = await runBackfill();

    expect(added).toBe(1);
    expect(encodeImageMock).toHaveBeenCalledTimes(1);
    expect(encodeImageMock).toHaveBeenCalledWith(uriFor(1));
  });

  test('does not loop on photos that fail to encode', async () => {
    for (let i = 0; i < 4; i++) indexDocument(null, `photo ${i}`, uriFor(i), 'IMAGE', 'TEXT');
    encodeImageMock.mockImplementation(async (uri: string) => (uri === uriFor(2) ? null : vec()));

    const added = await runBackfill();

    expect(added).toBe(3);
    expect(encodeImageMock).toHaveBeenCalledTimes(4);
  });

  test('gives up quickly when the encoder is unavailable', async () => {
    for (let i = 0; i < 30; i++) indexDocument(null, `photo ${i}`, uriFor(i), 'IMAGE', 'TEXT');
    encodeImageMock.mockResolvedValue(null);

    const added = await runBackfill();

    expect(added).toBe(0);
    expect(encodeImageMock).toHaveBeenCalledTimes(5);
  });

  test('stops when cancelled', async () => {
    for (let i = 0; i < 3; i++) indexDocument(null, `photo ${i}`, uriFor(i), 'IMAGE', 'TEXT');
    encodeImageMock.mockResolvedValue(vec());

    const added = await runBackfill({ current: true });

    expect(added).toBe(0);
    expect(encodeImageMock).not.toHaveBeenCalled();
  });

  test('only one backfill runs at a time', async () => {
    indexDocument(null, 'photo', uriFor(0), 'IMAGE', 'TEXT');
    encodeImageMock.mockResolvedValue(vec());

    const first = backfillEmbeddings();
    const second = await backfillEmbeddings();
    await jest.advanceTimersByTimeAsync(60_000);

    expect(second).toBe(0);
    expect(await first).toBe(1);
  });
});

// ─── photo rounds ───────────────────────────────────────────────────────────

describe('photo rounds: the photo readers and the image model take turns', () => {
  const vec = () => new Float32Array(512).fill(0.03);

  test('quick sync reads every photo first, then makes their vectors', async () => {
    encodeImageMock.mockResolvedValue(vec());
    mockGallery(5);

    await performQuickSync(jest.fn(), undefined, { background: false });

    expect(analyzeImageMock).toHaveBeenCalledTimes(5);
    expect(encodeImageMock).toHaveBeenCalledTimes(5);
    expect(Math.max(...analyzeImageMock.mock.invocationCallOrder))
      .toBeLessThan(Math.min(...encodeImageMock.mock.invocationCallOrder));
    expect(getEmbeddingCount()).toBe(5);
    expect([0, 1, 2, 3, 4].every((i) => getFileState(uriFor(i))?.embed_status === 'done')).toBe(true);
  });

  test(`deep sync works in rounds of ${FIRST_ROUND}, then ${PHOTO_ROUND}: each round's words, then its vectors`, async () => {
    encodeImageMock.mockResolvedValue(vec());
    mockGallery(FIRST_ROUND + PHOTO_ROUND + 5);

    await runFullSync(jest.fn());

    expect(encodeImageMock).toHaveBeenCalledTimes(FIRST_ROUND + PHOTO_ROUND + 5);
    const read = (i: number) => callOrder(analyzeImageMock, uriFor(i));
    const encoded = (i: number) => callOrder(encodeImageMock, uriFor(i));
    // A small first round, so the first photos are ready soon.
    expect(encoded(0)).toBeGreaterThan(read(FIRST_ROUND - 1));
    expect(encoded(FIRST_ROUND - 1)).toBeLessThan(read(FIRST_ROUND));
    // Then full rounds: a round's vectors start after its last photo is read, and end before the next photo is.
    const last = FIRST_ROUND + PHOTO_ROUND - 1;
    expect(encoded(FIRST_ROUND)).toBeGreaterThan(read(last));
    expect(encoded(last)).toBeLessThan(read(last + 1));
    // The last photos get theirs at the end.
    expect(encoded(last + 1)).toBeGreaterThan(read(last + 5));
    expect(getEmbeddingCount()).toBe(FIRST_ROUND + PHOTO_ROUND + 5);
  });

  test('a stopped deep sync leaves the words it did not read pending, the vectors of its round to the backfill, and resumes before them', async () => {
    encodeImageMock.mockResolvedValue(vec());
    mockGallery(20);
    const cancelRef = { current: false };
    const onProgress = jest.fn((count: number) => {
      if (count >= 15) cancelRef.current = true;
    });

    const result = await runFullSync(onProgress, cancelRef);

    expect(result).toEqual({ processed: 15, wasCancelled: true });
    expect(encodeImageMock).toHaveBeenCalledTimes(FIRST_ROUND); // the first round finished
    expect(getFileState(uriFor(12))).toMatchObject({ ocr_status: 'done', embed_status: 'pending' });
    expect(getFileState(uriFor(17))?.ocr_status).toBe('pending');
    // Resumes where the unfinished round began, so photos 15-19 are not skipped.
    expect(await loadSavedCursor()).toBe(`cursor_${FIRST_ROUND}`);
    const p = backfillEmbeddings();
    await jest.advanceTimersByTimeAsync(60_000);
    expect(await p).toBe(5);
  });

  test('without the image model, a round gives up after 5 tries and later rounds leave vectors to the backfill', async () => {
    mockGallery(PHOTO_ROUND + 10); // encodeImage returns null: no CLIP models

    const result = await runFullSync(jest.fn());

    expect(result).toEqual({ processed: PHOTO_ROUND + 10, wasCancelled: false });
    expect(getIndexedCount()).toBe(PHOTO_ROUND + 10);
    expect(encodeImageMock).toHaveBeenCalledTimes(5);
    expect(getFileState(uriFor(0))).toMatchObject({ embed_status: 'pending', attempts: 0 });
  });
});

describe('makeVectors', () => {
  const vec = () => new Float32Array(512).fill(0.04);

  test('makes and records the vectors of photos whose words are read', async () => {
    for (let i = 0; i < 3; i++) await readPhoto(uriFor(i));
    encodeImageMock.mockResolvedValue(vec());

    expect(await makeVectors([0, 1, 2].map(uriFor))).toBe(3);

    expect(getEmbeddingCount()).toBe(3);
    expect(getFileState(uriFor(2))).toMatchObject({ ocr_status: 'done', embed_status: 'done', embed_model: CURRENT_EMBED_MODEL });
  });

  test('does nothing once stopped', async () => {
    await readPhoto(uriFor(0));
    encodeImageMock.mockResolvedValue(vec());

    expect(await makeVectors([uriFor(0)], { current: true })).toBe(0);
    expect(encodeImageMock).not.toHaveBeenCalled();
  });

  test('waits while the voice model is in memory', async () => {
    await readPhoto(uriFor(0));
    encodeImageMock.mockResolvedValue(vec());
    await holdForSpeech(true);

    const p = makeVectors([uriFor(0)]);
    await jest.advanceTimersByTimeAsync(5_000);
    expect(encodeImageMock).not.toHaveBeenCalled();

    await holdForSpeech(false);
    await jest.advanceTimersByTimeAsync(1_000);
    expect(await p).toBe(1);
  });

  test('a photo whose text row is gone is started over', async () => {
    encodeImageMock.mockResolvedValue(vec());

    expect(await makeVectors(['file:///gallery/gone.jpg'])).toBe(0);

    expect(encodeImageMock).not.toHaveBeenCalled();
    expect(getFileState('file:///gallery/gone.jpg')).toMatchObject({ ocr_status: 'failed', last_error: 'indexed row missing' });
  });
});

// ─── per-file state (files table) ───────────────────────────────────────────

describe('readPhoto and makeVectors — per-file, per-stage state', () => {
  const vec = () => new Float32Array(512).fill(0.02);

  test('a new photo gets OCR and a text row, and its vector in the round after', async () => {
    expect(await readPhoto(uriFor(0), 1000)).toEqual({ outcome: 'indexed', needsVector: true });

    expect(isFileIndexed(uriFor(0))).toBe(true);
    expect(encodeImageMock).not.toHaveBeenCalled(); // made later, in a round
    expect(getFileState(uriFor(0))).toMatchObject({ mtime: 1000, ocr_status: 'done', embed_status: 'pending', attempts: 0 });

    encodeImageMock.mockResolvedValue(vec());
    expect(await makeVectors([uriFor(0)])).toBe(1);
    expect(getEmbeddingCount()).toBe(1);
    expect(getFileState(uriFor(0))).toMatchObject({ mtime: 1000, ocr_status: 'done', embed_status: 'done', attempts: 0 });
  });

  test('a finished photo is skipped without any ML work', async () => {
    encodeImageMock.mockResolvedValue(vec());
    await readPhoto(uriFor(0), 1000);
    await makeVectors([uriFor(0)]);
    analyzeImageMock.mockClear();
    encodeImageMock.mockClear();

    expect(await readPhoto(uriFor(0), 1000)).toEqual({ outcome: 'skipped', needsVector: false });
    expect(analyzeImageMock).not.toHaveBeenCalled();
    expect(encodeImageMock).not.toHaveBeenCalled();
  });

  test('a photo with text but no vector is not read again: only its vector is still needed', async () => {
    await readPhoto(uriFor(0)); // no vector yet
    analyzeImageMock.mockClear();

    expect(await readPhoto(uriFor(0))).toEqual({ outcome: 'skipped', needsVector: true });
    expect(analyzeImageMock).not.toHaveBeenCalled();
  });

  test('missing vectors before the encoder has ever worked do not use up retries', async () => {
    await readPhoto(uriFor(0)); // encodeImage returns null: e.g. CLIP models not installed
    for (let i = 0; i < MAX_ATTEMPTS + 1; i++) await makeVectors([uriFor(0)]);

    expect(encodeImageMock).toHaveBeenCalledTimes(MAX_ATTEMPTS + 1);
    expect(getFileState(uriFor(0))).toMatchObject({ embed_status: 'pending', attempts: 0 });
  });

  test('once the encoder has worked, a photo that keeps failing to encode is capped', async () => {
    await readPhoto(uriFor(9));
    encodeImageMock.mockResolvedValueOnce(vec());
    await makeVectors([uriFor(9)]); // proves the encoder works

    for (let i = 0; i < MAX_ATTEMPTS + 2; i++) {
      const read = await readPhoto(uriFor(0));
      if (read.needsVector) await makeVectors([uriFor(0)]);
    }

    expect(getFileState(uriFor(0))).toMatchObject({ embed_status: 'failed', attempts: MAX_ATTEMPTS });
    expect(encodeImageMock).toHaveBeenCalledTimes(1 + MAX_ATTEMPTS);
  });

  test(`a photo whose OCR keeps failing is retried ${MAX_ATTEMPTS} times, then left alone until edited`, async () => {
    analyzeImageMock.mockRejectedValue(new Error('corrupt image'));

    for (let i = 0; i < MAX_ATTEMPTS + 2; i++) await readPhoto(uriFor(0), 1000);

    expect(analyzeImageMock).toHaveBeenCalledTimes(MAX_ATTEMPTS);
    expect(getFileState(uriFor(0))).toMatchObject({ ocr_status: 'failed', attempts: MAX_ATTEMPTS, last_error: 'corrupt image' });
    expect(await readPhoto(uriFor(0), 1000)).toEqual({ outcome: 'skipped', needsVector: false });

    analyzeImageMock.mockResolvedValue(visionResult(uriFor(0)));
    expect(await readPhoto(uriFor(0), 2000)).toEqual({ outcome: 'indexed', needsVector: true });
  });

  test('an edited photo is OCRed again', async () => {
    await readPhoto(uriFor(0), 1000);
    analyzeImageMock.mockResolvedValue(visionResult(uriFor(0), { content: 'new text' }));

    expect((await readPhoto(uriFor(0), 2000)).outcome).toBe('indexed');
    expect(analyzeImageMock).toHaveBeenCalledTimes(2);
  });

  test('a failed save is rolled back and recorded', async () => {
    jest.spyOn(DatabaseDocuments, 'indexDocument').mockReturnValue(null);
    const rollbackSpy = jest.spyOn(DatabaseTransactions, 'rollbackTransaction');

    expect(await readPhoto(uriFor(0))).toEqual({ outcome: 'failed', needsVector: false });

    expect(rollbackSpy).toHaveBeenCalledTimes(1);
    expect(getFileState(uriFor(0))).toMatchObject({ ocr_status: 'failed', attempts: 1 });
  });

  test('sync passes each photo\'s modification time through', async () => {
    getPhotosMock.mockResolvedValue({
      edges: [{ node: { image: { uri: uriFor(0) }, modificationTimestamp: 1234, timestamp: 1000 } }],
      page_info: { has_next_page: false, end_cursor: undefined },
    });

    await performQuickSync(jest.fn());

    expect(getFileState(uriFor(0))?.mtime).toBe(1234);
  });

  test('backfill records the vector in file state', async () => {
    await readPhoto(uriFor(0));
    encodeImageMock.mockResolvedValue(vec());
    const p = backfillEmbeddings();
    await jest.advanceTimersByTimeAsync(60_000);

    expect(await p).toBe(1);
    expect(getFileState(uriFor(0))?.embed_status).toBe('done');
  });

  test('backfill re-encodes vectors from an older model', async () => {
    encodeImageMock.mockResolvedValue(vec());
    await readPhoto(uriFor(0));
    await makeVectors([uriFor(0)]);
    markEmbedDone(uriFor(0), 'old-model');
    const p = backfillEmbeddings();
    await jest.advanceTimersByTimeAsync(60_000);

    expect(await p).toBe(1);
    expect(getEmbeddingCount()).toBe(1);
    expect(getFileState(uriFor(0))?.embed_model).not.toBe('old-model');
  });

  test('backfill gives a copy the vector its twin just got instead of encoding it again', async () => {
    NativeModules.PhotoReader = { fingerprint: jest.fn(async () => 'same:99') };
    try {
      await readPhoto(uriFor(0));
      await readPhoto(uriFor(1)); // a copy: takes the words, no vector yet
      encodeImageMock.mockResolvedValue(vec());
      const p = backfillEmbeddings();
      await jest.advanceTimersByTimeAsync(60_000);

      expect(await p).toBe(2);
      expect(encodeImageMock).toHaveBeenCalledTimes(1);
      expect(getEmbedding(getDocumentId(uriFor(0))!)).toEqual(getEmbedding(getDocumentId(uriFor(1))!));
    } finally {
      delete NativeModules.PhotoReader;
    }
  });
});

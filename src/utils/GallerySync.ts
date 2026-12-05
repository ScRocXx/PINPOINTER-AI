import { CameraRoll } from "@react-native-camera-roll/camera-roll";
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
    indexDocument, beginTransaction, commitTransaction, rollbackTransaction, indexEmbedding,
    getImagesMissingEmbeddings, getDocumentId, noteFileSeen, markOcrDone, markEmbedDone, markStageFailed,
    setFingerprint, findTwin, findTwinWithVector, getDocumentByPath, getEmbedding, getFileState,
} from '../database';
import { NO_TEXT } from '../database/documents';
import { CURRENT_EMBED_MODEL } from '../database/fileState';
import { fingerprintOf } from './Duplicates';
import { encodeImage } from '../services/EmbeddingService';
import { analyzeImage } from './VisionPipeline';
import { isQuiet, waitForQuiet } from '../services/InteractionGate';
import { isDeviceOk, waitForDeviceOk } from '../services/DeviceGate';
import { isMemoryFree, waitForMemory } from '../services/ModelMemory';
import { AppLogger } from './AppLogger';

/** Max photos processed in the quick sync pass (fast cap for UI loading). */
export const QUICK_SYNC_LIMIT = 50;
/** Max photos processed in the silent background pass (quick + background = 300 total). */
export const SILENT_BACKGROUND_LIMIT = 250;
const DEEP_BATCH_SIZE = 10;          // Smaller batches for deep sync (memory safe)
const QUICK_BATCH_SIZE = 50;         // Larger batches for quick sync (no sleep needed)
const DEEP_SLEEP_MS = 200;           // Sleep between deep sync batches

const CURSOR_KEY = 'gallery_sync_cursor';
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

const saveCursor = async (cursor: string | undefined) => {
    try {
        if (cursor) await AsyncStorage.setItem(CURSOR_KEY, cursor);
        else await AsyncStorage.removeItem(CURSOR_KEY);
    } catch (e) {
        AppLogger.warn('GallerySync', 'Failed to save cursor', e);
    }
};

/** Load the persisted gallery-sync cursor (photo id to resume from). */
export const loadSavedCursor = async (): Promise<string | undefined> => {
    try {
        const val = await AsyncStorage.getItem(CURSOR_KEY);
        return val ?? undefined;
    } catch (e) {
        AppLogger.warn('GallerySync', 'Failed to load cursor', e);
        return undefined;
    }
};

/** Clear the persisted gallery-sync cursor so the next sync starts over. */
export const clearSyncCursor = async () => {
    try {
        await AsyncStorage.removeItem(CURSOR_KEY);
    } catch (e) {
        AppLogger.warn('GallerySync', 'Failed to clear cursor', e);
    }
};

// ─── Per-photo pipeline ─────────────────────────────────────────────────────

/** What happened to one photo during sync. */
export type PhotoOutcome = 'indexed' | 'embedded' | 'skipped' | 'failed';

/** What reading one photo did, and whether it still needs its CLIP vector. */
export interface PhotoRead {
    outcome: Exclude<PhotoOutcome, 'embedded'>;
    needsVector: boolean;
}

type CancelRef = { current: boolean };

/**
 * Photos read in a row before their CLIP vectors are made. The photo readers
 * (ML Kit) and CLIP's image model take turns in memory (ModelMemory), so they
 * swap once a round, not once a photo: each swap loads a model again (about a
 * second). 50 photos are about a minute and a half of work on the test phone.
 */
export const VECTOR_ROUND = 50;
/** A round stops when this many vectors fail before the encoder has ever worked (e.g. the CLIP models are missing). */
const ROUND_GIVE_UP_AFTER = 5;

type GalleryEdge = { node: { image: { uri: string }; modificationTimestamp?: number; timestamp?: number } };

/** The photo's modification time, used to notice edited photos. */
const mtimeOf = (edge: GalleryEdge): number | undefined => {
    const t = edge.node.modificationTimestamp ?? edge.node.timestamp;
    return typeof t === 'number' ? t : undefined;
};

/** When the photo was taken, in ms (MediaStore gives seconds), for date searches. */
const takenOf = (edge: GalleryEdge): number | undefined => {
    const t = edge.node.timestamp ?? edge.node.modificationTimestamp;
    return typeof t === 'number' && t > 0 ? Math.round(t * 1000) : undefined;
};

/**
 * Set once any image encode succeeds this session. Until then a missing
 * embedding is blamed on the encoder (models missing, still loading), not the
 * photo, so it doesn't use up the photo's retry attempts.
 */
let encoderProven = false;
/** Set when a round gave up on the encoder: later rounds this session leave vectors to the backfill. */
let encoderGaveUp = false;

/** @internal Test helper. */
export const __resetEncoderProven = () => {
    encoderProven = false;
    encoderGaveUp = false;
};

/**
 * Waits while someone is using the phone, the phone is hot or nearly flat,
 * or the memory is needed elsewhere (voice search, a low-memory warning).
 * Every indexing loop calls it before each file. Returns false when the job
 * was stopped meanwhile. The usual case adds no await.
 */
const waitForTurn = async (cancelRef?: CancelRef): Promise<boolean> => {
    const cancelled = () => !!cancelRef?.current;
    if (!isQuiet()) await waitForQuiet(cancelled);
    if (!isDeviceOk()) await waitForDeviceOk(cancelled); // hot or nearly flat phone
    if (!isMemoryFree()) await waitForMemory(cancelled); // voice search, or Android low on memory
    return !cancelled();
};

/** Writes the vector and its state, or records why there isn't one. Sync DB work only. */
const recordEmbedding = (uri: string, docId: number, embedding: Float32Array | null | undefined): boolean => {
    if (embedding) {
        encoderProven = true;
        if (indexEmbedding(docId, embedding)) {
            markEmbedDone(uri);
            return true;
        }
        markStageFailed(uri, 'embed', 'vector write failed');
        return false;
    }
    if (encoderProven) markStageFailed(uri, 'embed', 'no embedding returned');
    return false;
};

/**
 * Reads the words of one photo when its row in the files table says they are
 * still needed (a new or edited photo, or one that failed fewer than
 * MAX_ATTEMPTS times), and says whether the photo still needs its CLIP
 * vector. The vector itself is made later, in a round (`makeVectors`), so the
 * readers and the image model are never in memory together. The ML work
 * happens first; the DB writes then run in one short transaction with no
 * await inside, so other sync loops can't interleave.
 */
export const readPhoto = async (uri: string, mtime?: number, takenAt?: number): Promise<PhotoRead> => {
    const work = noteFileSeen(uri, 'IMAGE', mtime);
    if (!work.ocr) return { outcome: 'skipped', needsVector: work.embed };

    // A byte-identical copy of a photo already read: take its words (and vector, when current).
    const copied = await copyFromTwin(uri, takenAt);
    if (copied) return { outcome: 'indexed', needsVector: !copied.withVector };

    let content: string;
    let detection: 'TEXT' | 'OBJECT';
    try {
        const vision = await analyzeImage(uri);
        // Only the words read; indexDocument adds the search keys (SearchKeys).
        content = (vision.content ?? '').trim() || NO_TEXT;
        detection = vision.detection_type as 'TEXT' | 'OBJECT';
    } catch (e) {
        markStageFailed(uri, 'ocr', e);
        AppLogger.warn('GallerySync', `Failed to process ${uri}`, e);
        return { outcome: 'failed', needsVector: false };
    }

    beginTransaction();
    try {
        const docId = indexDocument(null, content, uri, 'IMAGE', detection, takenAt ?? null);
        if (docId == null) throw new Error('indexDocument did not write a row');
        markOcrDone(uri);
        commitTransaction();
        return { outcome: 'indexed', needsVector: true };
    } catch (e) {
        rollbackTransaction();
        // Outside the rolled-back transaction, so the failure is remembered.
        markStageFailed(uri, 'ocr', e);
        AppLogger.warn('GallerySync', `Failed to save ${uri}`, e);
        return { outcome: 'failed', needsVector: false };
    }
};

/**
 * When `uri` has the same bytes as a photo already read (WhatsApp keeps copies
 * in several folders), gives it that photo's words, and its vector when that
 * is from the current model, and says whether the vector came too. Otherwise
 * records its fingerprint and returns null.
 */
const copyFromTwin = async (uri: string, takenAt?: number): Promise<{ withVector: boolean } | null> => {
    const fingerprint = await fingerprintOf(uri);
    if (!fingerprint) return null;
    setFingerprint(uri, fingerprint);
    const twinUri = findTwin(fingerprint, uri);
    const twin = twinUri ? getDocumentByPath(twinUri) : null;
    if (!twinUri || !twin) return null;
    // The vector too, when it is from the current model (an older one is re-encoded in a vector round).
    const twinState = getFileState(twinUri);
    const twinId = getDocumentId(twinUri);
    const vectorIsCurrent = twinState?.embed_status === 'done' && twinState.embed_model === CURRENT_EMBED_MODEL;
    const vector = twinId != null && vectorIsCurrent ? getEmbedding(twinId) : null;
    beginTransaction();
    try {
        const docId = indexDocument(twin.title ?? null, twin.content || NO_TEXT, uri, 'IMAGE', twin.detection_type, takenAt ?? null);
        if (docId == null) throw new Error('indexDocument did not write a row');
        markOcrDone(uri);
        const withVector = !!vector && indexEmbedding(docId, vector);
        if (withVector) markEmbedDone(uri);
        commitTransaction();
        AppLogger.info('GallerySync', `Copy of an indexed photo, read once: ${uri}`);
        return { withVector };
    } catch (e) {
        rollbackTransaction();
        AppLogger.warn('GallerySync', `Could not copy from ${twinUri}`, e);
        return null;
    }
};

/**
 * A byte-identical copy (WhatsApp keeps several, and they sit next to each
 * other in the gallery, so in the same round) takes the vector its twin got
 * instead of being encoded again. Sync DB work only. True when it did.
 */
const vectorFromTwin = (uri: string, docId: number): boolean => {
    const fingerprint = getFileState(uri)?.fingerprint;
    const twinUri = fingerprint ? findTwinWithVector(fingerprint, uri) : null;
    const twinId = twinUri ? getDocumentId(twinUri) : null;
    const vector = twinId != null ? getEmbedding(twinId) : null;
    if (!vector || !indexEmbedding(docId, vector)) return false;
    markEmbedDone(uri);
    return true;
};

/** Embedding only, for a photo whose text is already indexed. */
const embedPhoto = async (uri: string, knownDocId?: number): Promise<PhotoOutcome> => {
    const docId = knownDocId ?? getDocumentId(uri);
    if (docId == null) {
        // The text row is gone (e.g. cleared): start the photo over next time.
        markStageFailed(uri, 'ocr', 'indexed row missing');
        return 'failed';
    }
    if (vectorFromTwin(uri, docId)) return 'embedded';
    const embedding = await encodeImage(uri);
    return recordEmbedding(uri, docId, embedding) ? 'embedded' : 'failed';
};

/**
 * One vector round: makes the CLIP vectors of photos whose words are already
 * read. encodeImage claims the image model, which frees the readers first
 * (ModelMemory), so the readers and the image model are never in memory
 * together. Waits like the reading loops do. Returns how many vectors were
 * made; a photo left without one (stopped, failed) stays pending for a later
 * round or the backfill.
 */
export const makeVectors = async (uris: readonly string[], cancelRef?: CancelRef): Promise<number> => {
    if (encoderGaveUp) return 0;
    let made = 0;
    let failedBeforeAny = 0;
    for (const uri of uris) {
        if (!(await waitForTurn(cancelRef))) break;
        if ((await embedPhoto(uri)) === 'embedded') {
            made++;
        } else if (!encoderProven && ++failedBeforeAny >= ROUND_GIVE_UP_AFTER) {
            AppLogger.warn('GallerySync', 'Image encoder unavailable: vectors are left for the backfill.');
            encoderGaveUp = true;
            break;
        }
    }
    return made;
};

/**
 * Collects the photos a reading loop has read until a round is full, then
 * makes their vectors (`makeVectors`). `finish()` makes the rest at the end
 * of a loop; a loop that was stopped leaves them to the backfill.
 */
const vectorRounds = (cancelRef?: CancelRef) => {
    let waiting: string[] = [];
    const run = async () => {
        const uris = waiting;
        waiting = [];
        if (uris.length > 0) await makeVectors(uris, cancelRef);
    };
    return {
        add: (uri: string, read: PhotoRead) => {
            if (read.needsVector) waiting.push(uri);
        },
        /** Makes the vectors once VECTOR_ROUND photos are waiting. */
        whenFull: async () => {
            if (waiting.length >= VECTOR_ROUND) await run();
        },
        finish: run,
    };
};

/**
 * How many photos Pinpointer can see, for "120 of 2,400" progress. Android
 * groups every photo into one album (its folder), so the album counts add up
 * to the whole gallery; with "Select photos" access only the picked ones are
 * counted. -1 when the count can't be read.
 */
export const getGalleryTotalCount = async (): Promise<number> => {
    try {
        const albums = await CameraRoll.getAlbums({ assetType: 'Photos' });
        return (albums ?? []).reduce((sum, album) => sum + (Number.isFinite(album?.count) ? album.count : 0), 0);
    } catch (e) {
        AppLogger.warn('GallerySync', 'Could not count photos', e);
        return -1;
    }
};

/**
 * QUICK SYNC — Lazy Approach.
 * Processes the most recent 50 photos while holding the UI.
 * Then silently spins off a background task to process the remaining 250 photos.
 * Words first, then the vectors of the photos read (one round, `makeVectors`).
 */
export const performQuickSync = async (
    onProgress: (count: number) => void,
    cancelRef?: React.MutableRefObject<boolean>,
    options: { background?: boolean } = {},
): Promise<{ processed: number; wasCancelled: boolean; nextCursor?: string }> => {
    const { background = true } = options;
    let hasNextPage = true;
    let after: string | undefined;
    let totalProcessed = 0;
    const rounds = vectorRounds(cancelRef);

    // Phase 1: Foreground loading (Block UI up to QUICK_SYNC_LIMIT)
    while (hasNextPage && totalProcessed < QUICK_SYNC_LIMIT) {
        if (cancelRef?.current) return { processed: totalProcessed, wasCancelled: true };

        const pageResult = await CameraRoll.getPhotos({
            first: QUICK_BATCH_SIZE,
            after,
            assetType: 'Photos',
        });

        if (pageResult.edges.length === 0) break;

        for (const edge of pageResult.edges) {
            if (totalProcessed >= QUICK_SYNC_LIMIT || cancelRef?.current) {
                break;
            }
            // Someone is scrolling or typing, a hot phone, voice search: let them go first.
            if (!(await waitForTurn(cancelRef))) break;

            const uri = edge.node.image.uri;
            rounds.add(uri, await readPhoto(uri, mtimeOf(edge), takenOf(edge)));

            totalProcessed++;
            onProgress(totalProcessed);
            await rounds.whenFull();
        }

        hasNextPage = pageResult.page_info.has_next_page;
        after = pageResult.page_info.end_cursor;
    }
    // The vectors of the photos just read (a stopped sync leaves them to the backfill).
    if (!cancelRef?.current) await rounds.finish();

    // Phase 2: Silent background processing of the next SILENT_BACKGROUND_LIMIT photos.
    // IndexingService passes background: false and queues this itself, so it
    // never runs alongside another sync loop.
    const nextCursor = hasNextPage && !cancelRef?.current ? after : undefined;
    if (background && nextCursor) {
        // Fire and forget (do not await)
        performQuickSyncBackground(nextCursor, cancelRef).catch((e) =>
            AppLogger.warn('QuickSync', 'Background pass failed', e));
    }

    // Return immediately to release the UI
    return { processed: totalProcessed, wasCancelled: false, nextCursor };
};

/**
 * The silent second half of quick sync: up to SILENT_BACKGROUND_LIMIT more
 * photos after `after`, in small batches with a pause between them, words
 * first and their vectors in rounds. No progress is reported, so the UI
 * ignores it.
 */
export const performQuickSyncBackground = async (
    after: string | undefined,
    cancelRef?: React.MutableRefObject<boolean>,
): Promise<number> => {
    let hasNextPage = true;
    let bgProcessed = 0;
    const rounds = vectorRounds(cancelRef);
    while (hasNextPage && bgProcessed < SILENT_BACKGROUND_LIMIT) {
        if (cancelRef?.current) break;

        const bgPageResult = await CameraRoll.getPhotos({
            first: DEEP_BATCH_SIZE, // smaller batches in background
            after,
            assetType: 'Photos',
        });

        if (bgPageResult.edges.length === 0) break;

        for (const edge of bgPageResult.edges) {
            if (bgProcessed >= SILENT_BACKGROUND_LIMIT || cancelRef?.current) {
                break;
            }
            if (!(await waitForTurn(cancelRef))) break;
            const uri = edge.node.image.uri;
            rounds.add(uri, await readPhoto(uri, mtimeOf(edge), takenOf(edge)));
            bgProcessed++;
        }
        await rounds.whenFull();

        hasNextPage = bgPageResult.page_info.has_next_page;
        after = bgPageResult.page_info.end_cursor;
        await sleep(500); // 500ms sleep between bg batches to keep UI fully responsive
    }
    if (!cancelRef?.current) await rounds.finish();
    AppLogger.info('QuickSync', `Finished silent background sync of ${bgProcessed} photos.`);
    return bgProcessed;
};

/**
 * DEEP SYNC — processes ALL photos.
 * Batches of 10 with 200ms sleep between batches (memory safe for 10k+ galleries).
 * Crash-resumable via AsyncStorage cursor. Words first; every VECTOR_ROUND
 * photos read, their vectors (`makeVectors`). Photos whose vectors a stop or
 * a crash left out are found by the backfill.
 */
export const performFullGallerySync = async (
    onProgress: (count: number, uri?: string) => void,
    cancelRef?: React.MutableRefObject<boolean>,
    resumeFrom?: string,
): Promise<{ processed: number; wasCancelled: boolean }> => {
    let hasNextPage = true;
    let after: string | undefined = resumeFrom ?? await loadSavedCursor();
    let totalProcessed = 0;
    const rounds = vectorRounds(cancelRef);

    try {
        while (hasNextPage) {
            if (cancelRef?.current) {
                await saveCursor(after);
                return { processed: totalProcessed, wasCancelled: true };
            }

            const pageResult = await CameraRoll.getPhotos({
                first: DEEP_BATCH_SIZE,
                after,
                assetType: 'Photos',
            });

            if (pageResult.edges.length === 0) break;

            for (const edge of pageResult.edges) {
                // Someone using the phone, a hot or nearly flat phone, voice search: wait (or stop).
                if (cancelRef?.current || !(await waitForTurn(cancelRef))) {
                    await saveCursor(after);
                    return { processed: totalProcessed, wasCancelled: true };
                }

                const uri = edge.node.image.uri;
                rounds.add(uri, await readPhoto(uri, mtimeOf(edge), takenOf(edge)));

                totalProcessed++;
                onProgress(totalProcessed, uri);
            }

            hasNextPage = pageResult.page_info.has_next_page;
            after = pageResult.page_info.end_cursor;
            await saveCursor(after);
            // After the cursor moved on: a crash in the round leaves those vectors to the backfill.
            await rounds.whenFull();
            await sleep(DEEP_SLEEP_MS);
        }

        // The last round's vectors (a stop just now leaves them to the backfill).
        if (!cancelRef?.current) await rounds.finish();
        await clearSyncCursor();
        return { processed: totalProcessed, wasCancelled: false };
    } catch (error) {
        await saveCursor(after);
        throw error;
    }
};

// ─── Embedding backfill ─────────────────────────────────────────────────────

const BACKFILL_BATCH_SIZE = 20;
const BACKFILL_SLEEP_MS = 300;
/** Stop early when the encoder clearly isn't working (e.g. models missing). */
const BACKFILL_GIVE_UP_AFTER = 5;
let backfillRunning = false;

/**
 * Adds CLIP embeddings to photos that are already indexed but need one:
 * photos synced before semantic search worked, whose encoding failed fewer
 * than MAX_ATTEMPTS times, or whose vector is from an older model. Sync makes
 * the vectors of the photos it reads in rounds; this covers the ones a stop,
 * a crash or the app being closed left out, and the ones sync never reaches.
 * Only the image model is in memory meanwhile (ModelMemory).
 *
 * Runs newest first, in small batches with a pause between them. Only one
 * backfill runs at a time; a second call while one is running returns 0.
 */
export const backfillEmbeddings = async (
    cancelRef?: React.MutableRefObject<boolean>,
): Promise<number> => {
    if (backfillRunning) return 0;
    backfillRunning = true;
    let added = 0;
    let beforeId = Number.MAX_SAFE_INTEGER;
    let failuresBeforeFirstSuccess = 0;
    let encoderUnavailable = false;
    try {
        while (!cancelRef?.current) {
            const batch = getImagesMissingEmbeddings(BACKFILL_BATCH_SIZE, beforeId);
            if (batch.length === 0) break;
            for (const row of batch) {
                if (cancelRef?.current || !(await waitForTurn(cancelRef))) break;
                beforeId = row.id;
                const outcome = await embedPhoto(row.filePath, row.id);
                if (outcome === 'embedded') {
                    added++;
                } else if (added === 0 && ++failuresBeforeFirstSuccess >= BACKFILL_GIVE_UP_AFTER) {
                    AppLogger.warn('Backfill', 'Image encoder unavailable, skipping backfill for now.');
                    encoderUnavailable = true;
                    break;
                }
            }
            if (encoderUnavailable) break;
            await sleep(BACKFILL_SLEEP_MS);
        }
        if (added > 0) AppLogger.info('Backfill', `Added embeddings to ${added} photos.`);
        return added;
    } catch (e) {
        AppLogger.warn('Backfill', 'Embedding backfill stopped early', e);
        return added;
    } finally {
        backfillRunning = false;
    }
};

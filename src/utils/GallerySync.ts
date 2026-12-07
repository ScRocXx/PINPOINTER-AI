import { CameraRoll } from "@react-native-camera-roll/camera-roll";
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
    indexDocument, beginTransaction, commitTransaction, rollbackTransaction, indexEmbedding,
    getImagesMissingEmbeddings, getDocumentId, noteFileSeen, markOcrDone, markEmbedDone, markStageFailed,
    setFingerprint, findTwin, findTwinWithVector, getDocumentByPath, getEmbedding, getFileState,
    countCheckedFiles, readIndexingState, writeIndexingState,
} from '../database';
import { NO_TEXT } from '../database/documents';
import { CURRENT_EMBED_MODEL } from '../database/fileState';
import { fingerprintOf } from './Duplicates';
import { encodeImage } from '../services/EmbeddingService';
import { readRound, type VisionResult } from './VisionPipeline';
import { isQuiet, waitForQuiet } from '../services/InteractionGate';
import { isDeviceOk, waitForDeviceOk } from '../services/DeviceGate';
import { isMemoryFree, waitForMemory } from '../services/ModelMemory';
import { doneWorking, workingOn } from '../services/IndexingRecovery';
import { AppLogger } from './AppLogger';

/** Max photos processed in the quick sync pass (fast cap for UI loading). */
export const QUICK_SYNC_LIMIT = 50;
/** Max photos processed in the silent background pass (quick + background = 300 total). */
export const SILENT_BACKGROUND_LIMIT = 250;
const DEEP_BATCH_SIZE = 10;          // Smaller batches for deep sync (memory safe)
const QUICK_BATCH_SIZE = 50;         // Larger batches for quick sync (no sleep needed)
const DEEP_SLEEP_MS = 200;           // Sleep between deep sync batches

/** Where the full photo check kept its place before it moved into the database (indexing_state). */
const OLD_CURSOR_KEY = 'gallery_sync_cursor';
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Saves where the full photo check carries on, in the database next to the
 * files table (indexing_state). Deep sync saves it only once every photo it
 * has looked at is handled, after their rows are written, so it is never
 * ahead of them: a kill at any moment costs a second look at one round's
 * photos at most (a database read each), never a skipped photo.
 */
const saveCursor = (cursor: string | undefined) => writeIndexingState('gallery_cursor', cursor || null);

/**
 * One time after the update: takes over the place AsyncStorage kept. Only
 * next to the photos it was saved with: a database that holds no read photo
 * (new, or cleared) starts from the top instead of skipping the newest ones.
 */
const adoptOldCursor = async (): Promise<string | undefined> => {
    try {
        const old = await AsyncStorage.getItem(OLD_CURSOR_KEY);
        if (old == null) return undefined;
        await AsyncStorage.removeItem(OLD_CURSOR_KEY);
        if (countCheckedFiles('IMAGE') === 0) return undefined;
        saveCursor(old);
        return old;
    } catch (e) {
        AppLogger.warn('GallerySync', 'Could not read the place saved before the update', e);
        return undefined;
    }
};

/** The saved gallery-sync cursor (photo id to resume from). */
export const loadSavedCursor = async (): Promise<string | undefined> =>
    readIndexingState('gallery_cursor') || (await adoptOldCursor());

/** Clear the saved gallery-sync cursor so the next sync starts over. */
export const clearSyncCursor = async () => saveCursor(undefined);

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
 * Photos handled together. A round reads its photos' words one model at a
 * time (the Latin reader, then the Devanagari one, then the labeler:
 * VisionPipeline.readRound), then makes their CLIP vectors. Only one of those
 * models is in memory at a time (ModelMemory), and each loads once a round,
 * not once a photo (about a second each). 50 photos are about two minutes of
 * work on the test phone.
 */
export const PHOTO_ROUND = 50;
/** A loop's first round is smaller, so the first photos are ready soon (the first run's "120 of 2,400"). */
export const FIRST_ROUND = 10;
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

/** What a first look at a photo found: done with (skipped, or a copy of one read before), or to be read. */
type Look = { read: PhotoRead } | { toRead: ToRead };

/** A photo whose words a round will read. */
interface ToRead {
    uri: string;
    takenAt?: number;
    fingerprint: string | null;
}

/**
 * The first look at a photo, before any model: whether its row in the files
 * table says its words are still needed (a new or edited photo, or one that
 * failed fewer than MAX_ATTEMPTS times); if so, its fingerprint, and the words
 * of a byte-identical copy already read when there is one.
 */
const lookAt = async (uri: string, mtime?: number, takenAt?: number): Promise<Look> => {
    const work = noteFileSeen(uri, 'IMAGE', mtime);
    if (!work.ocr) return { read: { outcome: 'skipped', needsVector: work.embed } };
    const fingerprint = await fingerprintOf(uri);
    if (fingerprint) {
        setFingerprint(uri, fingerprint);
        // A byte-identical copy of a photo already read: take its words (and vector, when current).
        const copied = copyFromTwin(uri, fingerprint, takenAt);
        if (copied) return { read: { outcome: 'indexed', needsVector: !copied.withVector } };
    }
    return { toRead: { uri, takenAt, fingerprint } };
};

/**
 * Writes the words a round read for one photo, or notes why there are none.
 * The DB writes run in one short transaction with no await inside, so other
 * sync loops can't interleave. True when the words were written.
 */
const writeWords = (uri: string, result: VisionResult | Error, takenAt?: number): boolean => {
    if (result instanceof Error) {
        markStageFailed(uri, 'ocr', result);
        AppLogger.warn('GallerySync', `Failed to process ${uri}`, result);
        return false;
    }
    // Only the words read; indexDocument adds the search keys (SearchKeys).
    const content = (result.content ?? '').trim() || NO_TEXT;
    const detection = result.detection_type as 'TEXT' | 'OBJECT';
    beginTransaction();
    try {
        const docId = indexDocument(null, content, uri, 'IMAGE', detection, takenAt ?? null);
        if (docId == null) throw new Error('indexDocument did not write a row');
        markOcrDone(uri);
        commitTransaction();
        return true;
    } catch (e) {
        rollbackTransaction();
        // Outside the rolled-back transaction, so the failure is remembered.
        markStageFailed(uri, 'ocr', e);
        AppLogger.warn('GallerySync', `Failed to save ${uri}`, e);
        return false;
    }
};

/**
 * Reads a round's photos (VisionPipeline.readRound: one model at a time) and
 * writes each one's words as soon as they are read. A byte-identical copy of
 * a photo in the same round (WhatsApp keeps several, side by side in the
 * gallery) is not read: it takes the words once its twin has them. Photos
 * whose words were written and still need their vector are added to
 * `toEncode`; `onDone` hears of every photo whose words are written or that
 * failed. A stopped round leaves the photos it didn't finish pending.
 */
const readPhotos = async (
    photos: readonly ToRead[],
    toEncode: string[],
    cancelRef?: CancelRef,
    onDone?: (uri: string) => void,
): Promise<void> => {
    const readFor = new Map<string, ToRead>(); // fingerprint → the photo read for it
    const copies = new Map<string, ToRead[]>(); // uri read → its copies in this round
    const reading = new Map<string, ToRead>();
    for (const photo of photos) {
        const twin = photo.fingerprint ? readFor.get(photo.fingerprint) : undefined;
        if (twin) {
            copies.set(twin.uri, [...(copies.get(twin.uri) ?? []), photo]);
            continue;
        }
        if (photo.fingerprint) readFor.set(photo.fingerprint, photo);
        reading.set(photo.uri, photo);
    }
    await readRound(
        [...reading.keys()],
        (uri, result) => {
            const written = writeWords(uri, result, reading.get(uri)?.takenAt);
            onDone?.(uri);
            if (!written) return; // its copies are read on their own next time
            toEncode.push(uri);
            for (const copy of copies.get(uri) ?? []) {
                const copied = copy.fingerprint ? copyFromTwin(copy.uri, copy.fingerprint, copy.takenAt) : null;
                if (!copied) continue;
                if (!copied.withVector) toEncode.push(copy.uri);
                onDone?.(copy.uri);
            }
        },
        () => waitForTurn(cancelRef),
        // A crash inside a read is traced to the photo at the next start (IndexingRecovery).
        uri => (uri ? workingOn(uri, 'IMAGE', 'ocr') : doneWorking()),
    );
};

/**
 * Reads the words of one photo when its row in the files table says they are
 * still needed, and says whether the photo still needs its CLIP vector: a
 * round of one. The sync loops collect photos into rounds instead
 * (`photoRounds`).
 */
export const readPhoto = async (uri: string, mtime?: number, takenAt?: number): Promise<PhotoRead> => {
    const look = await lookAt(uri, mtime, takenAt);
    if ('read' in look) return look.read;
    const toEncode: string[] = [];
    await readPhotos([look.toRead], toEncode);
    return toEncode.length > 0 ? { outcome: 'indexed', needsVector: true } : { outcome: 'failed', needsVector: false };
};

/**
 * When the photo has the same bytes as a photo already read (WhatsApp keeps
 * copies in several folders), gives it that photo's words, and its vector
 * when that is from the current model, and says whether the vector came too.
 * Otherwise null. Sync DB work only.
 */
const copyFromTwin = (uri: string, fingerprint: string, takenAt?: number): { withVector: boolean } | null => {
    const twinUri = findTwin(fingerprint, uri);
    const twin = twinUri ? getDocumentByPath(twinUri) : null;
    if (!twinUri || !twin) return null;
    // The vector too, when it is from the current model (an older one is re-encoded in a round).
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
    // A crash inside the encoder is traced to the photo at the next start (IndexingRecovery).
    workingOn(uri, 'IMAGE', 'embed');
    let embedding: Float32Array | null;
    try {
        embedding = await encodeImage(uri);
    } finally {
        doneWorking();
    }
    return recordEmbedding(uri, docId, embedding) ? 'embedded' : 'failed';
};

/**
 * A round's vectors: makes the CLIP vectors of photos whose words are already
 * read. encodeImage claims the image model, which frees the reader before it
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
 * Collects the photos a loop looks at into rounds: photos whose words are
 * still needed, and photos read before that still need their vector. Once a
 * round is full (FIRST_ROUND photos for a loop's first, then PHOTO_ROUND), it
 * reads the words one model at a time and writes them (`readPhotos`), then
 * makes the vectors (`makeVectors`). `finish()` runs the last round of a loop;
 * a stopped loop leaves the words it didn't read pending and the vectors to
 * the backfill. `onDone(uri)` is called for each photo as its words are done
 * (written, failed, already there, or copied from a twin), so progress moves
 * while a round runs.
 */
const photoRounds = (cancelRef?: CancelRef, onDone?: (uri: string) => void) => {
    let toRead: ToRead[] = [];
    let toEncode: string[] = [];
    let rounds = 0;
    const run = async () => {
        rounds++;
        const reading = toRead;
        toRead = [];
        if (reading.length > 0) await readPhotos(reading, toEncode, cancelRef, onDone);
        const encoding = toEncode;
        toEncode = [];
        if (encoding.length > 0 && !cancelRef?.current) await makeVectors(encoding, cancelRef);
    };
    return {
        /** A first look at the photo (no model); it joins the round when it needs work. */
        add: async (uri: string, mtime?: number, takenAt?: number) => {
            const look = await lookAt(uri, mtime, takenAt);
            if ('toRead' in look) {
                toRead.push(look.toRead);
                return;
            }
            if (look.read.needsVector) toEncode.push(uri);
            onDone?.(uri);
        },
        /** Runs the round once it is full. */
        whenFull: async () => {
            if (toRead.length + toEncode.length >= (rounds === 0 ? FIRST_ROUND : PHOTO_ROUND)) await run();
        },
        finish: run,
        /** True when every photo added so far has been handled (read, or left for the backfill). */
        isEmpty: () => toRead.length === 0 && toEncode.length === 0,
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
 * In rounds (`photoRounds`): words one model at a time, then their vectors.
 */
export const performQuickSync = async (
    onProgress: (count: number) => void,
    cancelRef?: React.MutableRefObject<boolean>,
    options: { background?: boolean } = {},
): Promise<{ processed: number; wasCancelled: boolean; nextCursor?: string }> => {
    const { background = true } = options;
    let hasNextPage = true;
    let after: string | undefined;
    let looked = 0;
    let totalProcessed = 0;
    // Counted as each photo's words are done, so "120 of 2,400" moves while a round reads.
    const rounds = photoRounds(cancelRef, () => onProgress(++totalProcessed));

    // Phase 1: Foreground loading (Block UI up to QUICK_SYNC_LIMIT)
    while (hasNextPage && looked < QUICK_SYNC_LIMIT) {
        if (cancelRef?.current) return { processed: totalProcessed, wasCancelled: true };

        const pageResult = await CameraRoll.getPhotos({
            first: QUICK_BATCH_SIZE,
            after,
            assetType: 'Photos',
        });

        if (pageResult.edges.length === 0) break;

        for (const edge of pageResult.edges) {
            if (looked >= QUICK_SYNC_LIMIT || cancelRef?.current) {
                break;
            }
            // Someone is scrolling or typing, a hot phone, voice search: let them go first.
            if (!(await waitForTurn(cancelRef))) break;

            await rounds.add(edge.node.image.uri, mtimeOf(edge), takenOf(edge));
            looked++;
            await rounds.whenFull();
        }

        hasNextPage = pageResult.page_info.has_next_page;
        after = pageResult.page_info.end_cursor;
    }
    // The last round (a stopped sync leaves its words pending and its vectors to the backfill).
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
 * photos after `after`, in small batches with a pause between them, in
 * rounds. No progress is reported, so the UI ignores it.
 */
export const performQuickSyncBackground = async (
    after: string | undefined,
    cancelRef?: React.MutableRefObject<boolean>,
): Promise<number> => {
    let hasNextPage = true;
    let looked = 0;
    let bgProcessed = 0;
    const rounds = photoRounds(cancelRef, () => bgProcessed++);
    while (hasNextPage && looked < SILENT_BACKGROUND_LIMIT) {
        if (cancelRef?.current) break;

        const bgPageResult = await CameraRoll.getPhotos({
            first: DEEP_BATCH_SIZE, // smaller batches in background
            after,
            assetType: 'Photos',
        });

        if (bgPageResult.edges.length === 0) break;

        for (const edge of bgPageResult.edges) {
            if (looked >= SILENT_BACKGROUND_LIMIT || cancelRef?.current) {
                break;
            }
            if (!(await waitForTurn(cancelRef))) break;
            await rounds.add(edge.node.image.uri, mtimeOf(edge), takenOf(edge));
            looked++;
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
 * Batches of 10 with 200ms sleep between batches (memory safe for 10k+ galleries),
 * in rounds (`photoRounds`: words one model at a time, then their vectors).
 * Crash-resumable via a cursor in the database (`saveCursor`): it moves on
 * only once a round is done, so a stop or a crash never skips photos whose
 * words weren't read (looking at a photo again is cheap). Vectors a stop or a
 * crash left out are found by the backfill.
 */
export const performFullGallerySync = async (
    onProgress: (count: number, uri?: string) => void,
    cancelRef?: React.MutableRefObject<boolean>,
    resumeFrom?: string,
): Promise<{ processed: number; wasCancelled: boolean }> => {
    let hasNextPage = true;
    let after: string | undefined = resumeFrom ?? await loadSavedCursor();
    /** Where a resumed check starts: every photo before it has been handled. */
    let safeCursor = after;
    let totalProcessed = 0;
    // Counted as each photo's words are done, so "120 of 2,400" moves while a round reads.
    const rounds = photoRounds(cancelRef, uri => onProgress(++totalProcessed, uri));
    const stop = async () => {
        saveCursor(safeCursor);
        return { processed: totalProcessed, wasCancelled: true };
    };

    try {
        while (hasNextPage) {
            if (cancelRef?.current) return await stop();

            const pageResult = await CameraRoll.getPhotos({
                first: DEEP_BATCH_SIZE,
                after,
                assetType: 'Photos',
            });

            if (pageResult.edges.length === 0) break;

            for (const edge of pageResult.edges) {
                // Someone using the phone, a hot or nearly flat phone, voice search: wait (or stop).
                if (cancelRef?.current || !(await waitForTurn(cancelRef))) return await stop();

                await rounds.add(edge.node.image.uri, mtimeOf(edge), takenOf(edge));
            }

            hasNextPage = pageResult.page_info.has_next_page;
            after = pageResult.page_info.end_cursor;
            await rounds.whenFull();
            // Stopped during the round: the photos it didn't read come again next time.
            if (cancelRef?.current) return await stop();
            if (rounds.isEmpty()) {
                safeCursor = after;
                saveCursor(safeCursor);
            }
            await sleep(DEEP_SLEEP_MS);
        }

        // The last round.
        if (!cancelRef?.current) await rounds.finish();
        if (cancelRef?.current) return await stop();
        saveCursor(undefined);
        return { processed: totalProcessed, wasCancelled: false };
    } catch (error) {
        saveCursor(safeCursor);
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

/**
 * ModelMemory — the big on-device models take turns, so Pinpointer stays
 * small enough for a 2–3 GB phone.
 *
 * The phone bench measured 455–690 MB while indexing (P8; the target is
 * 350 MB) and 1.15 GB with the voice model loaded as well (P17). Everything
 * was in memory at once. Three groups of models are big:
 *
 *  - the photo readers: ML Kit's Latin and Devanagari text readers and its
 *    labeler (PhotoReaderModule), for photos, PDF pages and Scan;
 *  - CLIP's image model (MobileCLIPModule's vision session), for a photo's
 *    vector ("find photos of a dog");
 *  - the voice model (Whisper, or the Hindi model; SherpaOnnxModule).
 *
 * The rules:
 *
 *  - The readers and the image model are never loaded together. Callers
 *    `claimModels('reader')` before reading and `claimModels('clip')` before
 *    making a vector; a claim frees the other group first, on that group's own
 *    native thread, so never under a photo it is still working on. Gallery
 *    sync reads photos in rounds (GallerySync's VECTOR_ROUND), so the groups
 *    swap once a round, not once a photo.
 *  - While the voice model is loaded, indexing frees its models and waits
 *    (`holdForSpeech`). SpeechModel frees the voice model a minute after the
 *    last voice search when indexing is waiting for it.
 *  - When Android says memory is low (onTrimMemory up to Android 13; the
 *    low-memory flag DeviceGate reads every 30 s, on every version), every
 *    model that can go is freed and indexing waits LOW_MEMORY_PAUSE_MS.
 *
 * Indexing loops check it like the other gates, so the usual case adds no await:
 *
 *   if (!isMemoryFree()) await waitForMemory(() => cancelled);
 *
 * Plain TypeScript, no React. Other services hook in with `onIndexingWaiting`
 * and `onMemoryLow`; this module imports none of them.
 */
import { DeviceEventEmitter, NativeModules } from 'react-native';
import { AppLogger } from '../utils/AppLogger';

/** The two groups indexing uses (the voice model is held separately). */
export type ModelGroup = 'reader' | 'clip';

/** How long indexing waits after Android says memory is low. */
export const LOW_MEMORY_PAUSE_MS = 30_000;
/** Must match IndexingSchedulerModule.MEMORY_LOW_EVENT. */
export const MEMORY_LOW_EVENT = 'PinpointerMemoryLow';
/** Voice search never waits longer than this for indexing to let go of its models. */
export const RELEASE_WAIT_MS = 1500;
/** A waiting loop looks again this often. */
const WAIT_STEP_MS = 1000;

/** The group the last claim asked for (the other one has been freed, or is being freed). */
let claimed: ModelGroup | null = null;
/** Frees run one after another, in the order they were asked for. */
let turn: Promise<void> = Promise.resolve();
let heldBySpeech = false;
let pausedUntil = Number.NEGATIVE_INFINITY;
let waiters = 0;
const waitingListeners = new Set<() => void>();
const lowListeners = new Set<() => void>();
let warnings: { remove: () => void } | null = null;

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

const callAll = (listeners: ReadonlySet<() => void>, what: string) => {
    listeners.forEach(listener => {
        try {
            listener();
        } catch (e) {
            AppLogger.warn('ModelMemory', `${what} listener failed`, e);
        }
    });
};

const freeGroup = async (group: ModelGroup): Promise<void> => {
    try {
        if (group === 'reader') await NativeModules.PhotoReader?.release?.();
        else await NativeModules.MobileCLIPModule?.unloadVision?.();
    } catch (e) {
        AppLogger.warn('ModelMemory', `Could not free the ${group} models`, e);
    }
};

const enqueue = (free: () => Promise<unknown>): Promise<void> => {
    turn = turn.then(free).then(
        () => undefined,
        () => undefined,
    );
    return turn;
};

/**
 * Call before using a group's models: frees the other group first. Cheap when
 * the group is already the claimed one (one await, no native call).
 */
export const claimModels = (group: ModelGroup): Promise<void> => {
    if (claimed === group) return turn;
    const previous = claimed;
    claimed = group;
    return previous ? enqueue(() => freeGroup(previous)) : turn;
};

/** Frees the readers and the image model. The next claim loads its group again. */
export const freeIndexingModels = (): Promise<void> => {
    claimed = null;
    return enqueue(() => Promise.all([freeGroup('reader'), freeGroup('clip')]));
};

/**
 * The voice model is loading or loaded (`true`), or was freed (`false`).
 * While it is held, indexing waits; holding frees indexing's models first,
 * waiting at most RELEASE_WAIT_MS so voice search starts quickly.
 */
export const holdForSpeech = async (held: boolean): Promise<void> => {
    if (held === heldBySpeech) return;
    heldBySpeech = held;
    if (!held) {
        AppLogger.info('ModelMemory', 'Voice model freed: indexing goes on');
        return;
    }
    AppLogger.info('ModelMemory', 'Voice model in memory: indexing waits');
    let timer: ReturnType<typeof setTimeout> | undefined;
    const enough = new Promise<void>(resolve => {
        timer = setTimeout(resolve, RELEASE_WAIT_MS);
    });
    await Promise.race([freeIndexingModels(), enough]);
    clearTimeout(timer);
};

/**
 * Android says memory is low: free every model that can go and let indexing
 * wait LOW_MEMORY_PAUSE_MS. A warning during the wait only makes it longer.
 */
export const noteMemoryLow = (why: string): void => {
    const alreadyWaiting = Date.now() < pausedUntil;
    pausedUntil = Date.now() + LOW_MEMORY_PAUSE_MS;
    if (alreadyWaiting) return;
    AppLogger.warn('ModelMemory', `Memory is low (${why}): models freed, indexing waits ${LOW_MEMORY_PAUSE_MS / 1000} s`);
    freeIndexingModels().catch(() => undefined);
    callAll(lowListeners, 'Memory-low');
};

/** True unless the voice model holds the memory or Android said memory is low just now. */
export const isMemoryFree = (): boolean => !heldBySpeech && Date.now() >= pausedUntil;

/** True while an indexing loop is waiting in `waitForMemory`. */
export const isIndexingWaiting = (): boolean => waiters > 0;

/**
 * Waits until the memory is free again, or until `isCancelled` says the job
 * was stopped. Returns how long it waited.
 */
export const waitForMemory = async (isCancelled?: () => boolean): Promise<number> => {
    const started = Date.now();
    if (isMemoryFree() || isCancelled?.()) return 0;
    waiters++;
    // The voice model is freed sooner when indexing waits for it (SpeechModel).
    if (heldBySpeech) callAll(waitingListeners, 'Waiting');
    try {
        while (!isMemoryFree() && !isCancelled?.()) {
            const untilFree = heldBySpeech ? WAIT_STEP_MS : pausedUntil - Date.now();
            await sleep(Math.max(16, Math.min(WAIT_STEP_MS, untilFree)));
        }
    } finally {
        waiters--;
    }
    return Date.now() - started;
};

/** Called when an indexing loop starts waiting for the voice model to go. Returns unsubscribe. */
export const onIndexingWaiting = (listener: () => void): (() => void) => {
    waitingListeners.add(listener);
    return () => {
        waitingListeners.delete(listener);
    };
};

/** Called when Android says memory is low, so other models (voice, search) can go too. Returns unsubscribe. */
export const onMemoryLow = (listener: () => void): (() => void) => {
    lowListeners.add(listener);
    return () => {
        lowListeners.delete(listener);
    };
};

/**
 * Listens for Android's low-memory warnings (IndexingSchedulerModule's
 * onTrimMemory). Safe to call more than once: the app's start and the
 * charging-time job both call it.
 */
export const watchMemoryWarnings = (): void => {
    if (warnings) return;
    warnings = DeviceEventEmitter.addListener(MEMORY_LOW_EVENT, (event?: { level?: number }) =>
        noteMemoryLow(`Android trim level ${event?.level ?? '?'}`),
    );
};

/** @internal Test helper. */
export const __resetModelMemory = (): void => {
    claimed = null;
    turn = Promise.resolve();
    heldBySpeech = false;
    pausedUntil = Number.NEGATIVE_INFINITY;
    waiters = 0;
    waitingListeners.clear();
    lowListeners.clear();
    warnings?.remove();
    warnings = null;
};

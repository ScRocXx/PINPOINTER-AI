/**
 * The JS half of background indexing. Android's IndexingJobService starts
 * this headless task only while the phone is charging and the battery isn't
 * low, and only when the app isn't open (the app runs its own sync then).
 *
 * It resumes deep gallery sync from the saved cursor, removes files deleted
 * from the phone, then backfills missing embeddings, through the same
 * IndexingService queue the app uses. It stops
 * by itself after `budgetMs`, or as soon as native says the conditions no
 * longer hold; deep sync saves its cursor, so the next run carries on.
 * Photos still unread then: native leaves the quiet "Tap to keep reading"
 * note (KeepReadingNote.kt); everything done: nothing is left to carry on.
 *
 * The indexing service runs the same list without the time limit when
 * Android starts it by itself (`resumeIndexingWork`, from ForegroundIndexing:
 * a restart, the phone restarting, the charging job handing its work over).
 */
import { AppState, DeviceEventEmitter, NativeModules, Platform } from 'react-native';
import { setupDatabase } from '../database';
import { isDatabaseTemporary } from '../database/connection';
import { loadSavedCursor } from '../utils/GallerySync';
import { AppLogger } from '../utils/AppLogger';
import { hasPhotoAccess } from '../utils/StoragePermissions';
import { IndexingService } from './IndexingService';
import { watchMemoryWarnings } from './ModelMemory';

/** Must match IndexingJobService.TASK_KEY. */
export const BACKGROUND_TASK_KEY = 'PinpointerBackgroundIndexing';
/** Must match IndexingJobService.STOP_EVENT. */
export const STOP_EVENT = 'PinpointerBackgroundIndexingStop';
/** Used when native passes no budget. */
const DEFAULT_BUDGET_MS = 8 * 60 * 1000;

/** What one background run did, for logs and tests. */
export type BackgroundRunOutcome = 'no-permission' | 'stopped' | 'finished' | 'failed' | 'not-android';

// Checks, never requests: nobody is there to answer a prompt. Counts the
// Android 14+ "Select photos" (limited) grant too, so those users still get
// background indexing of the photos they picked.
const hasGalleryPermission = (): Promise<boolean> => hasPhotoAccess();

/**
 * What the app's mount effect does that indexing needs, for a start without
 * the app's screen (the charging job, the indexing service started by
 * Android): the database and Android's low-memory warnings. Safe to repeat.
 */
export const prepareForWork = (): void => {
    setupDatabase();
    watchMemoryWarnings();
};

interface WorkRun {
    outcome: BackgroundRunOutcome;
    /** The photo pass stopped before the end: photos are still unread. */
    photosLeft: boolean;
}

/** The charging job's half of the native module (IndexingForegroundModule). */
interface CarryOnModule {
    setWorkLeft?: (left: boolean) => void;
    offerKeepReading?: () => void;
}

/**
 * The list: photos from the saved place, deleted files, search keys, photo
 * search vectors. `budgetMs` null: no time limit (the indexing service runs
 * it until the work is done or the person pauses). `jobStop`: the charging
 * job's stop event ends it too.
 */
const runWork = async (budgetMs: number | null, jobStop: boolean): Promise<WorkRun> => {
    if (Platform.OS !== 'android') return { outcome: 'not-android', photosLeft: false };
    if (!(await hasGalleryPermission())) return { outcome: 'no-permission', photosLeft: false };

    // A full check already running or queued was started by someone else (the person, the
    // first run): this run joins it, and its stop must not cut it short. On the phone a
    // forced job stopping paused the check the bench had started, at 9,410 photos.
    const snapshot = IndexingService.getSnapshot();
    const joined = snapshot.running === 'gallery-deep' || snapshot.queued.includes('gallery-deep');
    let stopped = false;
    const stop = () => {
        if (stopped) return;
        stopped = true;
        if (joined) IndexingService.pauseBackgroundWork();
        else IndexingService.pause();
    };
    const timer = budgetMs === null ? null : setTimeout(stop, budgetMs);
    const subscription = jobStop ? DeviceEventEmitter.addListener(STOP_EVENT, stop) : null;

    try {
        prepareForWork(); // the app's mount effect doesn't run in a headless start
        // No database key this start (encryption.ts): nothing read could be kept, and the
        // "Tap to keep reading" note would only lead back here. The next start tries again.
        if (isDatabaseTemporary()) return { outcome: 'failed', photosLeft: false };
        const cursor = await loadSavedCursor();
        const { processed, wasCancelled } = await IndexingService.deepGallerySync(undefined, cursor);
        AppLogger.info('BackgroundIndexing', `Gallery pass: ${processed} photos${wasCancelled ? ' (paused)' : ''}`);
        if (!stopped && !wasCancelled) {
            // Drop deleted files first, so the backfill doesn't spend time on them.
            const removed = await IndexingService.pruneMissing();
            AppLogger.info('BackgroundIndexing', `Removed ${removed} deleted files`);
            if (!stopped) {
                const rekeyed = await IndexingService.rekey();
                if (rekeyed > 0) AppLogger.info('BackgroundIndexing', `Updated search keys on ${rekeyed} rows`);
            }
            if (!stopped) {
                const added = await IndexingService.backfill();
                AppLogger.info('BackgroundIndexing', `Backfill added ${added} embeddings`);
            }
        }
        return { outcome: stopped || wasCancelled ? 'stopped' : 'finished', photosLeft: wasCancelled };
    } catch (e) {
        AppLogger.warn('BackgroundIndexing', 'Background run failed', e);
        return { outcome: 'failed', photosLeft: false };
    } finally {
        if (timer) clearTimeout(timer);
        subscription?.remove();
    }
};

/**
 * After a charging run, for the ways back into indexing (IndexingWork.kt):
 * all done (or no photos allowed any more), nothing to carry on; photos
 * still unread, the "Tap to keep reading" note (not while the app is open:
 * it carries on by itself there).
 */
const tellNative = ({ outcome, photosLeft }: WorkRun) => {
    const module = NativeModules.IndexingForeground as CarryOnModule | undefined;
    if (Platform.OS !== 'android' || !module) return;
    try {
        if (outcome === 'finished' || outcome === 'no-permission') module.setWorkLeft?.(false);
        else if (photosLeft && AppState.currentState !== 'active') module.offerKeepReading?.();
    } catch (e) {
        AppLogger.warn('BackgroundIndexing', 'Could not tell native how the run ended', e);
    }
};

/** The charging-time job's run: at most `budgetMs`, ended early by the job's stop. */
export const runBackgroundIndexing = async (data?: { budgetMs?: number }): Promise<BackgroundRunOutcome> => {
    const budgetMs = data?.budgetMs && data.budgetMs > 0 ? data.budgetMs : DEFAULT_BUDGET_MS;
    const run = await runWork(budgetMs, true);
    tellNative(run);
    return run.outcome;
};

/**
 * The indexing service, started by Android without the app (ForegroundIndexing):
 * the same list with no time limit. It ends when the work is done or paused;
 * Android stopping the service just leaves it waiting.
 */
export const resumeIndexingWork = async (): Promise<BackgroundRunOutcome> => (await runWork(null, false)).outcome;

/**
 * Asks Android to run background indexing while charging. Safe to call on
 * every start: an existing schedule is kept as it is.
 */
export const scheduleBackgroundIndexing = async (): Promise<boolean> => {
    const scheduler = NativeModules.IndexingScheduler;
    if (Platform.OS !== 'android' || !scheduler?.schedule) return false;
    try {
        return Boolean(await scheduler.schedule());
    } catch (e) {
        AppLogger.warn('BackgroundIndexing', 'Could not schedule background indexing', e);
        return false;
    }
};

/**
 * The run log: a small "still working" record while indexing has work, so a
 * later start can tell how each run ended: it ran out of work, the person
 * paused it, Android's daily limit stopped the foreground service, or the app
 * was stopped from outside (a crash, memory running out, the person or the
 * phone maker's cleaner closing it, an update, a restart). P25 plan step 3;
 * the kill check of step 5 reads it.
 *
 * - IndexingService begins a run when it gets work, notes each job, and ends
 *   the run when the queue is empty ('finished', or 'paused' after a pause).
 * - While a run is open, a beat every BEAT_EVERY_MS saves the time, the job
 *   and how many photos and papers are done (one small write, indexing_state
 *   `run`). JS timers fire only while indexing can run (app open, or the
 *   foreground service's task), so the last beat says when indexing last ran.
 * - A run still open at the next start was cut short: IndexingRecovery closes
 *   it with how the process ended (ProcessExit).
 * - The last RUNS_KEPT runs are kept (`runs`, oldest first). A run that did
 *   nothing and ended normally is left out.
 * - A run closed after a stop from outside keeps what Android said about the
 *   process (how visible it was, Android's own words), for the kill check
 *   (PhoneStops) and the phone tests.
 */
import { AppState } from 'react-native';
import { getReadyCounts, readIndexingJson, writeIndexingJson } from '../database';
import { currentPid, type ExitReason } from './ProcessExit';
import { AppLogger } from '../utils/AppLogger';

export const BEAT_EVERY_MS = 60_000;
export const RUNS_KEPT = 20;

/**
 * How a run ended. The first three come from IndexingService; the rest from
 * IndexingRecovery, for a run a process left open: 'killed' covers every stop
 * from outside but a crash (memory, the person, the phone maker's cleaner, an
 * update: `reason` says which), 'restarted' is the app's JS starting again in
 * the same process, 'unknown' a stop Android has no record of (Android 10 and
 * older).
 */
export type RunEnd = 'finished' | 'paused' | 'stopped' | 'crashed' | 'killed' | 'phone-restarted' | 'restarted' | 'unknown';

/** The run going on, as saved at its last beat. */
export interface OpenRun {
    started: number;
    /** The last beat (ms). */
    at: number;
    job: string | null;
    /** Photos and papers whose text step was finished when the run began. */
    photosAtStart: number;
    papersAtStart: number;
    /** The same at the last beat. */
    photos: number;
    papers: number;
    pid: number | null;
    /** The app was on screen at the last beat. */
    appOpen: boolean;
    /** Android's daily limit stopped the foreground service during this run (ForegroundIndexing). */
    timedOut?: boolean;
}

/** A run that ended. */
export interface RunRecord {
    started: number;
    /** The last beat: when indexing last ran. */
    lastBeat: number;
    /** When it ended: Android's time for a stop from outside, else the last beat. */
    ended: number;
    how: RunEnd;
    /** Android's reason, for a stop from outside it has a record of. */
    reason?: ExitReason;
    /** The job running at the last beat. */
    job: string | null;
    /** Photos and papers read during the run. */
    photos: number;
    papers: number;
    /** The app was on screen at the last beat. */
    appOpen: boolean;
    timedOut?: boolean;
    /**
     * How visible the process was when it was stopped from outside, by
     * Android's record (ActivityManager importance: 100 on screen, 125 a
     * foreground service, 400 cached).
     */
    importance?: number;
    /** Android's own words about that stop, when it gave any (no personal data: who stopped it, and why). */
    description?: string;
}

/** What Android said about a stop from outside (ProcessExit), kept on the run. */
export interface StopDetails {
    importance: number | null;
    description: string | null;
}

/** The run log is a record, never in the way: a failure is logged and indexing goes on. */
const quietly = <T>(what: string, fallback: T, fn: () => T): T => {
    try {
        return fn();
    } catch (e) {
        AppLogger.warn('RunLog', `Could not ${what}`, e);
        return fallback;
    }
};

let beatTimer: ReturnType<typeof setInterval> | null = null;
/** This process's open run, as last saved; null when none. */
let current: OpenRun | null = null;

const appOpen = () => AppState.currentState === 'active';

const beat = (job?: string | null) => quietly('save the beat', undefined, () => {
    if (!current) return;
    const counts = getReadyCounts();
    current = {
        ...current,
        at: Date.now(),
        job: job === undefined ? current.job : job,
        photos: counts.photos,
        papers: counts.papers,
        appOpen: appOpen(),
    };
    writeIndexingJson('run', current);
});

/** Indexing has work: begins a run (or, with one open, notes the job). */
export const beginRun = (job: string | null): void => quietly('begin the run', undefined, () => {
    if (current) {
        beat(job);
        return;
    }
    const counts = getReadyCounts();
    const now = Date.now();
    current = {
        started: now,
        at: now,
        job,
        photosAtStart: counts.photos,
        papersAtStart: counts.papers,
        photos: counts.photos,
        papers: counts.papers,
        pid: currentPid(),
        appOpen: appOpen(),
    };
    writeIndexingJson('run', current);
    if (!beatTimer) {
        beatTimer = setInterval(() => beat(), BEAT_EVERY_MS);
        // Under Node (tests) a beat must not keep the process alive; React Native's timers have no unref.
        (beatTimer as unknown as { unref?: () => void }).unref?.();
    }
});

/** A job starts in the open run. */
export const noteJob = (job: string): void => beat(job);

/** Android's daily limit stopped the foreground service: the work waits for the app to open. */
export const noteTimeout = (): void => {
    if (!current) return;
    current = { ...current, timedOut: true };
    beat();
};

const recordOf = (run: OpenRun, how: RunEnd, ended: number, reason?: ExitReason | null, said?: StopDetails | null): RunRecord => ({
    started: run.started,
    lastBeat: run.at,
    ended,
    how,
    ...(reason ? { reason } : {}),
    job: run.job,
    photos: Math.max(0, run.photos - run.photosAtStart),
    papers: Math.max(0, run.papers - run.papersAtStart),
    appOpen: run.appOpen,
    ...(run.timedOut ? { timedOut: true } : {}),
    ...(typeof said?.importance === 'number' ? { importance: said.importance } : {}),
    // Short: it is a note for the log, not a place for long text.
    ...(said?.description ? { description: said.description.slice(0, 160) } : {}),
});

type RunClosedListener = (record: RunRecord) => void;
const closedListeners = new Set<RunClosedListener>();

/**
 * Called with each run an earlier process left open, once it is closed
 * (IndexingRecovery, at the start after the stop): the kill check looks again.
 */
export const onRunClosed = (listener: RunClosedListener): (() => void) => {
    closedListeners.add(listener);
    return () => {
        closedListeners.delete(listener);
    };
};

/** The last runs that ended, oldest first. */
export const lastRuns = (): RunRecord[] => quietly('read the last runs', [], () => {
    const runs = readIndexingJson<RunRecord[]>('runs');
    return Array.isArray(runs) ? runs : [];
});

const keep = (record: RunRecord) => {
    if (record.how === 'finished' && record.photos === 0 && record.papers === 0 && !record.timedOut) return;
    writeIndexingJson('runs', [...lastRuns(), record].slice(-RUNS_KEPT));
};

/** The queue is empty: the run ends (`how`: finished, or paused). */
export const endRun = (how: RunEnd): RunRecord | null => {
    if (beatTimer) {
        clearInterval(beatTimer);
        beatTimer = null;
    }
    if (!current) return null;
    beat();
    const run = current;
    current = null;
    return quietly('end the run', null, () => {
        writeIndexingJson('run', null);
        const record = recordOf(run, how, run.at);
        keep(record);
        return record;
    });
};

/** The run an earlier process left open, if any; null once this process has begun its own. */
export const leftOpenRun = (): OpenRun | null =>
    current ? null : quietly('read the open run', null, () => readIndexingJson<OpenRun>('run'));

/**
 * Closes the run an earlier process left open: how it ended, Android's
 * reason, and when (the last beat when Android doesn't say), with what
 * Android said about the process (`said`).
 */
export const closeLeftOpenRun = (
    how: RunEnd,
    reason: ExitReason | null,
    endedAt: number | null,
    said?: StopDetails | null,
): RunRecord | null => {
    const record = quietly('close the open run', null, () => {
        const run = leftOpenRun();
        if (!run) return null;
        writeIndexingJson('run', null);
        const closed = recordOf(run, how, endedAt ?? run.at, reason, said);
        keep(closed);
        return closed;
    });
    if (record) {
        closedListeners.forEach(listener => quietly('tell about the closed run', undefined, () => listener(record)));
    }
    return record;
};

/** True while this process has a run open. */
export const isRunOpen = (): boolean => current !== null;

/** @internal Test helper. */
export const __resetRunLog = () => {
    if (beatTimer) clearInterval(beatTimer);
    beatTimer = null;
    current = null;
    closedListeners.clear();
};

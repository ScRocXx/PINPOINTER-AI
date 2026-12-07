/**
 * Indexing that survives a sudden stop (P25 plan step 3).
 *
 * One file can take the whole app down: a native crash in a decoder or a
 * reader, or memory running out on a huge photo. Without a note of which file
 * it was, the next start reads that file first and goes down again, every
 * time. So every native call on one file is wrapped: `workingOn` saves the
 * file (indexing_state `working_on`, one small write) right before it, and
 * `doneWorking` clears it right after, whether it worked or not. GallerySync
 * does this for each reader's pass over a photo and each CLIP vector,
 * DocumentSync for each PDF.
 *
 * At the next start, before the first job (IndexingService waits for it),
 * `recoverFromLastRun` finds the note a process left when it never came back
 * from the call, asks Android how that process ended (ProcessExit) and counts
 * it against the file (fileState.markStageDied):
 *   - a crash counts as two failed attempts, so a file that crashes the app
 *     twice is left alone until it changes (MAX_ATTEMPTS is 3);
 *   - a stop that may be the file's fault counts as one, like any failure:
 *     memory ran out, the app stopped responding, or Android has no record
 *     (Android 10 and older);
 *   - a stop that isn't doesn't count: the person or the phone maker's
 *     cleaner closed the app, an update, a permission change, the phone
 *     restarting, the app's JS starting again in the same process.
 * It also closes the run that process left open (RunLog) with how it ended,
 * and logs it in one line.
 */
import {
    markStageDied, readIndexingJson, writeIndexingState, writeIndexingJson,
    type FileKind, type Stage,
} from '../database';
import { currentPid, howProcessEnded, type ExitReason, type ProcessEnd } from './ProcessExit';
import { closeLeftOpenRun, leftOpenRun, type OpenRun, type RunEnd, type RunRecord } from './RunLog';
import { AppLogger } from '../utils/AppLogger';

/** The file a native call is working on. */
export interface WorkingOn {
    uri: string;
    kind: FileKind;
    stage: Stage;
    /** When the call began (ms). */
    at: number;
    pid: number | null;
}

/** Notes that a native call on `uri` begins (one small write). Never throws: indexing goes on without it. */
export const workingOn = (uri: string, kind: FileKind, stage: Stage): void => {
    try {
        writeIndexingJson('working_on', { uri, kind, stage, at: Date.now(), pid: currentPid() } satisfies WorkingOn);
    } catch (e) {
        AppLogger.warn('IndexingRecovery', 'Could not note the file being read', e);
    }
};

/** The call came back (with a result or an error): nothing is being worked on. Never throws. */
export const doneWorking = (): void => {
    try {
        writeIndexingState('working_on', null);
    } catch (e) {
        AppLogger.warn('IndexingRecovery', 'Could not clear the note of the file being read', e);
    }
};

/** Stops that are a crash: the file counts two failed attempts. */
const CRASHES: ReadonlySet<ExitReason> = new Set<ExitReason>(['crash', 'crash-native']);
/** Stops the file may have caused: one attempt. */
const MAYBE_THE_FILE: ReadonlySet<ExitReason> = new Set<ExitReason>(['low-memory', 'anr', 'excessive-resource-usage', 'unknown']);
/** Android's time and ours may differ by a little. */
const CLOCK_SLACK_MS = 1_000;

/** What a stop means for the file being worked on, and for the run. */
export interface Verdict {
    how: RunEnd;
    /** Failed attempts it counts against the file. */
    weight: 0 | 1 | 2;
    reason: ExitReason | null;
    /** When Android says the process ended. */
    at: number | null;
}

/**
 * How the process `deadPid` ended, from Android's record (`end`) when it is
 * from after `since` (pids are reused), else from what is known: the same
 * process now means only the JS started again; a phone started after `since`
 * means a restart took it; anything else is unknown. Pure.
 */
export const verdictFor = (end: ProcessEnd | null, deadPid: number | null, since: number, nowPid: number | null): Verdict => {
    if (end?.reason && end.at !== null && end.at + CLOCK_SLACK_MS >= since) {
        const { reason, at } = end;
        if (CRASHES.has(reason)) return { how: 'crashed', weight: 2, reason, at };
        if (MAYBE_THE_FILE.has(reason)) return { how: reason === 'anr' ? 'crashed' : 'killed', weight: 1, reason, at };
        return { how: 'killed', weight: 0, reason, at };
    }
    if (deadPid !== null && deadPid === nowPid) return { how: 'restarted', weight: 0, reason: null, at: null };
    if (end && end.bootedAt > since) return { how: 'phone-restarted', weight: 0, reason: null, at: null };
    return { how: 'unknown', weight: 1, reason: null, at: null };
};

const when = (ms: number) => new Date(ms).toISOString();

/** One line about a run that ended, for the log. */
export const describeRun = (r: RunRecord): string =>
    `Indexing run ${when(r.started)} to ${when(r.ended)} ended: ${r.how}${r.reason ? ` (${r.reason})` : ''}; ` +
    `${r.photos} photos and ${r.papers} papers read; last job ${r.job ?? 'none'}, last beat ${when(r.lastBeat)}` +
    `${r.appOpen ? ', app open' : ', app closed'}${r.timedOut ? ", Android's daily limit reached" : ''}` +
    `${r.importance !== undefined ? `; importance ${r.importance}` : ''}${r.description ? `; Android: "${r.description}"` : ''}`;

const recover = async (note: WorkingOn | null, run: OpenRun | null): Promise<void> => {
    // Both were left by the last process that indexed: each start recovers before its first job.
    const deadPid = note?.pid ?? run?.pid ?? null;
    const since = note?.at ?? run?.at ?? 0;
    const end = deadPid !== null ? await howProcessEnded(deadPid) : null;
    const verdict = verdictFor(end, deadPid, since, currentPid());
    if (note) {
        writeIndexingState('working_on', null);
        const { weight } = verdict;
        if (weight !== 0 && typeof note.uri === 'string' && (note.stage === 'ocr' || note.stage === 'embed')) {
            const why = `the app stopped while it was being read (${verdict.reason ?? 'no record'})`;
            if (markStageDied(note.uri, note.stage, weight, why)) {
                AppLogger.warn('IndexingRecovery', `The app stopped (${verdict.how}, ${verdict.reason ?? 'no record'}) during ${note.stage} of ${note.uri}: counted ${weight} failed attempt(s)`);
            }
        }
    }
    if (run) {
        // What Android said about the process, only when its record is about that process.
        const said = verdict.reason && end ? { importance: end.importance, description: end.description } : null;
        const record = closeLeftOpenRun(verdict.how, verdict.reason, verdict.at, said);
        if (record) AppLogger.info('IndexingRecovery', describeRun(record));
    }
};

let done = false;
let recovering: Promise<void> | null = null;

/**
 * Once per start of the app's JS, before the first indexing job: what the
 * last process left behind. Returns null when there is nothing (left) to do,
 * decided at once, so the queue starts its job without a wait; else the
 * promise to await (IndexingService does). Never rejects.
 */
export const recoverFromLastRun = (): Promise<void> | null => {
    if (done) return null;
    if (recovering) return recovering;
    let note: WorkingOn | null = null;
    let run: OpenRun | null = null;
    try {
        note = readIndexingJson<WorkingOn>('working_on');
        run = leftOpenRun();
    } catch (e) {
        AppLogger.warn('IndexingRecovery', 'Could not read what the last run left', e);
    }
    if (!note && !run) {
        done = true;
        return null;
    }
    recovering = recover(note, run)
        .catch((e) => AppLogger.warn('IndexingRecovery', 'Could not look at the last run', e))
        .finally(() => {
            done = true;
            recovering = null;
        });
    return recovering;
};

/** @internal Test helper: look again at the next call. */
export const __resetIndexingRecovery = () => {
    done = false;
    recovering = null;
};

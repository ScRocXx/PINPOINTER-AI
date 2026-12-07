/**
 * ForegroundIndexing — indexing keeps going after the person leaves the app (P25).
 *
 * React Native fires JS timers only while the app is on screen or a headless
 * task runs, and phone makers freeze or close apps in the background. So a
 * big gallery used to finish only with the app open, or in the charging-time
 * job's few minutes every 6 hours (which MIUI froze too). Now, while
 * IndexingService has work, the app runs IndexingForegroundService
 * (Android): a foreground service with a quiet, low-importance notification
 * ("Getting your photos ready · 1,240 of 7,800", Pause, a tap opens the app).
 * The service runs the headless task KEEP_TASK_KEY (runKeepAliveTask below),
 * which keeps JS timers firing and ends when the queue is empty, and holds a
 * wake lock while indexing works.
 *
 * - Started after START_AFTER_MS of work with the app on screen, so short
 *   checks never show a notification, or the moment the person leaves the
 *   app with work going (Android allows a start for a few seconds after).
 *   Android 12+ allows no start from the background, so that's all.
 * - The notification says what IndexingService and DeviceGate say: photos or
 *   papers with their counts, "Almost done" for the tidying jobs, or why it
 *   waits. At most every UPDATE_EVERY_MS, and within a second when that
 *   changes.
 * - Wake lock: renewed every AWAKE_EVERY_MS while indexing works, let go
 *   while DeviceGate makes it wait (a hot phone, a low battery, or below half
 *   a battery with the app closed), so a waiting phone can sleep.
 * - Pause in the notification pauses everything (IndexingService.pauseAll),
 *   and no service starts again until the person opens the app.
 * - Android 15+ allows 6 hours a day in the background: at the limit the
 *   service stops, the work waits (no timers without the task), and it goes
 *   on when the person opens the app, which also resets Android's clock.
 * - When Android refuses a start, no new try for RETRY_AFTER_MS or until the
 *   app is opened again.
 * - Work cut short comes back by itself (plan step 4, CarryOn.kt): Android
 *   starts the service again after closing the app, after the phone restarts
 *   or the app is updated, or from the charging-time job, and runs the task
 *   with `resume`. Then this side may never have seen the app's screen: the
 *   task starts watching, takes the running service as its own, and queues
 *   the work again (`resumeIndexingWork`, the charging job's list without its
 *   time limit). Where Android doesn't allow the start, native leaves the
 *   "Tap to keep reading" note; its words come from here (`saveTexts`, on
 *   every app open), in the app's language.
 *
 * `watchForegroundIndexing()` is called from App's mount effect. It never
 * stops watching: the queue (and the service) outlive the app's screen.
 */
import { AppState, DeviceEventEmitter, NativeModules, Platform, type AppStateStatus } from 'react-native';
import { getReadyCounts, type ReadyCounts } from '../database';
import { isDatabaseTemporary } from '../database/connection';
import { tNow } from '../i18n/current';
import { AppLogger } from '../utils/AppLogger';
import { getGalleryTotalCount } from '../utils/GallerySync';
import { prepareForWork, resumeIndexingWork } from './BackgroundIndexingTask';
import { WAIT_TEXT, devicePauseReason, refreshDeviceState, subscribeDevicePause, type PauseReason } from './DeviceGate';
import { IndexingService, type IndexingSnapshot, type JobKind } from './IndexingService';
import { noteTimeout } from './RunLog';

/** Must match IndexingForegroundService.TASK_KEY (and index.js registers it). */
export const KEEP_TASK_KEY = 'PinpointerKeepIndexing';
/** Must match IndexingForegroundService.EVENT. */
export const FOREGROUND_EVENT = 'PinpointerForeground';
/** Work this long with the app on screen starts the service. */
export const START_AFTER_MS = 10_000;
/** The queue empty this long: done (a job often queues the next a moment after it ends). */
export const IDLE_GRACE_MS = 3_000;
/** The counts in the notification change at most this often. */
export const UPDATE_EVERY_MS = 30_000;
/** A new kind of note (photos, papers, waiting, almost done) shows this soon after the last one. */
export const URGENT_UPDATE_MS = 1_000;
/** While indexing works, the wake lock is renewed this often (it lapses after 5 minutes by itself). */
export const AWAKE_EVERY_MS = 60_000;
/** After Android refused a start, try again no sooner than this (or when the app opens). */
export const RETRY_AFTER_MS = 5 * 60_000;

/** What the notification says; the fields IndexingForegroundModule reads (ForegroundNote.kt). */
export interface ForegroundNote {
  /** The channel's name in Android's notification settings. */
  channel: string;
  title: string;
  text: string;
  /** The Pause button's label. */
  pause: string;
  /** The bar: `done` of `max`; no end when 0; none when below 0 (waiting). */
  max: number;
  done: number;
}

/** Messages from IndexingForegroundService. */
export type ForegroundEvent = 'pause' | 'timeout' | 'refused' | 'stopped';

/** What the note is about; a change shows within URGENT_UPDATE_MS. */
export type NoteStage = 'photos' | 'papers' | 'finishing' | `wait-${PauseReason}`;

/**
 * The words native shows before this side has said anything in a process (a
 * restart of the phone or of the service), and in the "Tap to keep reading"
 * note; CarryOnTexts in CarryOn.kt.
 */
export interface CarryOnTexts {
  channel: string;
  title: string;
  pause: string;
  keepTitle: string;
  keepText: string;
}

/** What native passes the keep-alive task. */
export interface KeepAliveData {
  /** Started from Android's side (a restart, the charging job, the note): pick the work up again. */
  resume?: boolean;
}

interface ForegroundModule {
  start(note: ForegroundNote): Promise<boolean>;
  update(note: ForegroundNote): void;
  setAwake(awake: boolean): void;
  stop(): void;
  setTexts(texts: CarryOnTexts): void;
  setWorkLeft(left: boolean): void;
}

const GALLERY_JOBS: ReadonlySet<JobKind> = new Set<JobKind>(['gallery-quick', 'gallery-quick-background', 'gallery-deep']);

const native = (): ForegroundModule | undefined =>
  Platform.OS === 'android' ? (NativeModules.IndexingForeground as ForegroundModule | undefined) : undefined;

const isBusy = (s: IndexingSnapshot): boolean => s.running !== null || s.queued.length > 0;

/** The job the note is about: the running one, else the next. */
const jobOf = (s: IndexingSnapshot): JobKind | null => s.running ?? s.queued[0] ?? null;

/** Pure: what the note is about. */
export const stageOf = (snapshot: IndexingSnapshot, waiting: PauseReason | null): NoteStage => {
  if (waiting) return `wait-${waiting}`;
  const job = jobOf(snapshot);
  if (job === 'documents') return 'papers';
  if (job !== null && GALLERY_JOBS.has(job)) return 'photos';
  // Removing deleted files, new search keys, missing photo-search vectors: after the photos.
  return 'finishing';
};

/**
 * Pure: the notification for this moment, in the app's language. Photos
 * count like the app's progress card ("1,240 of 7,800", useIndexingProgress);
 * papers count this pass.
 */
export const noteFor = (
  snapshot: IndexingSnapshot,
  counts: ReadyCounts,
  photoTotal: number | null,
  waiting: PauseReason | null,
): ForegroundNote => {
  const papers = jobOf(snapshot) === 'documents';
  const base = {
    channel: tNow('notify.channel'),
    title: tNow(papers ? 'progress.papersTitle' : 'progress.photosTitle'),
    pause: tNow('progress.pause'),
  };
  const stage = stageOf(snapshot, waiting);
  if (waiting) return { ...base, text: tNow(WAIT_TEXT[waiting]), max: -1, done: 0 };
  if (stage === 'papers') {
    const total = snapshot.running === 'documents' ? snapshot.docsTotal : 0;
    if (total <= 0) return { ...base, text: '', max: 0, done: 0 };
    const done = Math.min(snapshot.docsProcessed, total);
    return { ...base, text: tNow('progress.countShort', { done, total }), max: total, done };
  }
  if (stage === 'photos') {
    if (photoTotal === null || photoTotal <= 0) {
      return { ...base, text: tNow('progress.countSoFar', { done: counts.photos }), max: 0, done: 0 };
    }
    const total = Math.max(photoTotal, counts.photos);
    return { ...base, text: tNow('progress.countShort', { done: counts.photos, total }), max: total, done: counts.photos };
  }
  return { ...base, text: tNow('notify.finishing'), max: 0, done: 0 };
};

/** Pure: the words native keeps for when this side isn't running, in the app's language. */
export const carryOnTexts = (): CarryOnTexts => ({
  channel: tNow('notify.channel'),
  title: tNow('progress.photosTitle'),
  pause: tNow('progress.pause'),
  keepTitle: tNow('notify.keepTitle'),
  keepText: tNow('notify.keepText'),
});

type Timer = ReturnType<typeof setTimeout>;

interface State {
  watching: boolean;
  /** Native started the service, and hasn't said it stopped since. */
  on: boolean;
  starting: boolean;
  /** Pause in the notification: no service until the app opens again. */
  pausedByPerson: boolean;
  /** No start before this (Android refused, or the day's time is used up); the app opening clears it. */
  quietUntil: number;
  /** When the queue last went from empty to busy. */
  busySince: number | null;
  lastJob: JobKind | null;
  /** Every photo Pinpointer can see, for "1,240 of 7,800"; null until counted. */
  photoTotal: number | null;
  /** The count on its way, if one is. */
  counting: Promise<void> | null;
  /** The busy spell the photos were last counted for (once each, even if counting fails). */
  countedFor: number | null;
  /** The last note shown (or found unchanged), and when. */
  lastNote: { stage: NoteStage; text: string; at: number } | null;
  startTimer: Timer | null;
  updateTimer: Timer | null;
  updateDue: number;
  idleTimer: Timer | null;
  awakeTimer: ReturnType<typeof setInterval> | null;
  /** The running keep-alive task: resolving it ends the task, and the service with it. */
  task: (() => void) | null;
  /** A resume (started from Android's side) is queueing its work: the empty queue isn't the end yet. */
  resuming: boolean;
  /** The queue had work since it was last found empty for IDLE_GRACE_MS (native knows: work left). */
  hadWork: boolean;
  /**
   * The queue last ran dry with the app on screen. Only then does it mean
   * done or paused by the person; in the background without the service it
   * is the charging job's time running out, which says what is left itself.
   */
  emptiedInApp: boolean;
  /** Counts Android's refusals, so one that arrives while a start is still answering isn't missed. */
  refusals: number;
  unsubscribe: Array<() => void>;
}

const fresh = (): State => ({
  watching: false,
  on: false,
  starting: false,
  pausedByPerson: false,
  quietUntil: 0,
  busySince: null,
  lastJob: null,
  photoTotal: null,
  counting: null,
  countedFor: null,
  lastNote: null,
  startTimer: null,
  updateTimer: null,
  updateDue: 0,
  idleTimer: null,
  awakeTimer: null,
  task: null,
  resuming: false,
  hadWork: false,
  emptiedInApp: false,
  refusals: 0,
  unsubscribe: [],
});

let state: State = fresh();

const readCounts = (): ReadyCounts => {
  try {
    return getReadyCounts();
  } catch (e) {
    AppLogger.warn('ForegroundIndexing', 'Could not read the counts', e);
    return { photos: 0, papers: 0 };
  }
};

/** Counts every photo Pinpointer can see (a failed count keeps the last one). One count at a time. */
const recountPhotos = (): Promise<void> => {
  if (!state.counting) {
    state.counting = (async () => {
      try {
        const total = await getGalleryTotalCount();
        if (total >= 0) state.photoTotal = total;
      } catch (e) {
        AppLogger.warn('ForegroundIndexing', 'Could not count photos', e);
      }
    })().finally(() => {
      state.counting = null;
    });
  }
  return state.counting;
};

const clearTimer = (key: 'startTimer' | 'updateTimer' | 'idleTimer') => {
  const timer = state[key];
  if (timer) clearTimeout(timer);
  state[key] = null;
};

/** Ends the keep-alive task, if one runs. */
const finishTask = () => {
  const finish = state.task;
  state.task = null;
  finish?.();
};

const canStart = (): boolean =>
  native() !== undefined && !state.on && !state.starting && !state.pausedByPerson && Date.now() >= state.quietUntil;

/**
 * Tells native whether the queue has work: if the app is closed before it
 * runs out, that work was cut short and comes back by itself (CarryOn.kt).
 */
const tellWorkLeft = (left: boolean) => {
  try {
    native()?.setWorkLeft(left);
  } catch (e) {
    AppLogger.warn('ForegroundIndexing', 'Could not note the work left', e);
  }
};

/** Gives native the words in the app's language (it keeps them for restarts and the note). */
const saveTexts = () => {
  try {
    native()?.setTexts(carryOnTexts());
  } catch (e) {
    AppLogger.warn('ForegroundIndexing', 'Could not save the notification words', e);
  }
};

// ─── The notification ───────────────────────────────────────────────────────

const sendNote = () => {
  state.updateTimer = null;
  if (!state.on) return;
  const snapshot = IndexingService.getSnapshot();
  const waiting = devicePauseReason();
  const stage = stageOf(snapshot, waiting);
  const note = noteFor(snapshot, readCounts(), state.photoTotal, waiting);
  const now = Date.now();
  // Unchanged: nothing to send, and the next look is a full UPDATE_EVERY_MS away.
  if (!state.lastNote || state.lastNote.stage !== stage || state.lastNote.text !== note.text) {
    native()?.update(note);
  }
  state.lastNote = { stage, text: note.text, at: now };
};

/** Shows the latest note when it's due: within URGENT_UPDATE_MS for a new stage, else UPDATE_EVERY_MS. */
const scheduleNote = () => {
  if (!state.on) return;
  const stage = stageOf(IndexingService.getSnapshot(), devicePauseReason());
  const last = state.lastNote;
  const urgent = !last || last.stage !== stage;
  const due = last ? last.at + (urgent ? URGENT_UPDATE_MS : UPDATE_EVERY_MS) : 0;
  if (state.updateTimer) {
    // Already coming; only a new stage may bring it forward.
    if (!urgent || state.updateDue <= due) return;
    clearTimer('updateTimer');
  }
  const delay = Math.max(0, due - Date.now());
  state.updateDue = Date.now() + delay;
  state.updateTimer = setTimeout(sendNote, delay);
};

// ─── Starting and stopping ──────────────────────────────────────────────────

/** Keeps the CPU on while indexing works; lets the phone sleep while it waits. */
const keepAwake = () => {
  if (state.on) native()?.setAwake(devicePauseReason() === null);
};

const tryStart = async () => {
  clearTimer('startTimer');
  const module = native();
  if (!module || !canStart() || !isBusy(IndexingService.getSnapshot())) return;
  state.starting = true;
  const refusals = state.refusals;
  let started = false;
  try {
    // Start with what is known; the photo count follows (Android allows only a few seconds after the person leaves).
    const snapshot = IndexingService.getSnapshot();
    const waiting = devicePauseReason();
    const note = noteFor(snapshot, readCounts(), state.photoTotal, waiting);
    // Android said yes, then no meanwhile (Android 12+ refusing startForeground): not started.
    started = Boolean(await module.start(note)) && state.refusals === refusals;
    if (started) {
      state.on = true;
      state.lastNote = { stage: stageOf(snapshot, waiting), text: note.text, at: Date.now() };
    }
  } catch (e) {
    AppLogger.warn('ForegroundIndexing', 'Could not start the indexing service', e);
  } finally {
    state.starting = false;
  }
  if (!started) {
    state.quietUntil = Date.now() + RETRY_AFTER_MS;
    AppLogger.info('ForegroundIndexing', 'Android did not let indexing go on in the background now');
    return;
  }
  AppLogger.info('ForegroundIndexing', 'Indexing goes on in the background, with a quiet notification');
  await serviceOn();
};

/** The service runs (started here, or by Android for a resume): wake lock, counts, notes, the end. */
const serviceOn = async () => {
  keepAwake();
  if (state.awakeTimer) clearInterval(state.awakeTimer);
  state.awakeTimer = setInterval(keepAwake, AWAKE_EVERY_MS);
  if (state.photoTotal === null) {
    await recountPhotos();
    // Counted now: "1,240 of 7,800" replaces "1,240 ready" at once, not in 30 s.
    if (state.photoTotal !== null && state.lastNote) state.lastNote.at = 0;
  }
  scheduleNote();
  // The queue may have emptied while Android started it.
  if (!isBusy(IndexingService.getSnapshot())) scheduleIdleCheck();
};

/** With the app on screen: start once the queue has been busy for START_AFTER_MS. */
const planStart = () => {
  if (state.startTimer || !canStart() || AppState.currentState !== 'active') return;
  const busyFor = state.busySince === null ? 0 : Date.now() - state.busySince;
  state.startTimer = setTimeout(() => {
    state.startTimer = null;
    tryStart().catch(e => AppLogger.warn('ForegroundIndexing', 'Start failed', e));
  }, Math.max(0, START_AFTER_MS - busyFor));
};

/** The queue stayed empty for IDLE_GRACE_MS: the work is done, so the task ends and the notification goes. */
const scheduleIdleCheck = () => {
  if (state.idleTimer) return;
  state.idleTimer = setTimeout(() => {
    state.idleTimer = null;
    // A resume still queueing its work checks again when it has (resumeWork).
    if (isBusy(IndexingService.getSnapshot()) || state.resuming) return;
    const hadWork = state.hadWork;
    state.hadWork = false;
    finishTask();
    // Done, or paused: nothing to come back to (stop() says so too).
    if (state.on) {
      native()?.stop();
      // No database key this start (encryption.ts): nothing could be read, so the work is
      // still left for a start with the key. stop() cleared it; this call reaches native after it.
      if (isDatabaseTemporary()) tellWorkLeft(true);
    } else if (hadWork && state.emptiedInApp) tellWorkLeft(false);
  }, IDLE_GRACE_MS);
};

/** The service is gone (done, paused, refused, Android's limit): back to watching. */
const serviceStopped = () => {
  state.on = false;
  state.lastNote = null;
  clearTimer('updateTimer');
  clearTimer('idleTimer');
  if (state.awakeTimer) clearInterval(state.awakeTimer);
  state.awakeTimer = null;
  finishTask();
};

// ─── What it watches ────────────────────────────────────────────────────────

const onQueue = (snapshot: IndexingSnapshot) => {
  const job = snapshot.running;
  // A photo check ended: the total may have changed (the progress card recounts then too).
  if (state.lastJob !== job && state.lastJob !== null && GALLERY_JOBS.has(state.lastJob)) {
    if (state.on) recountPhotos().catch(() => undefined);
    else state.photoTotal = null;
  }
  state.lastJob = job;
  if (isBusy(snapshot)) {
    clearTimer('idleTimer');
    if (state.busySince === null) state.busySince = Date.now();
    if (!state.hadWork) {
      state.hadWork = true;
      tellWorkLeft(true);
    }
    // Photos are being read: counted while the start timer runs, so the first note can say "of 7,800".
    const photosJob = jobOf(snapshot);
    if (state.photoTotal === null && photosJob !== null && GALLERY_JOBS.has(photosJob) && state.countedFor !== state.busySince) {
      state.countedFor = state.busySince;
      recountPhotos().catch(() => undefined);
    }
    if (state.on) scheduleNote();
    else planStart();
  } else {
    state.busySince = null;
    state.emptiedInApp = AppState.currentState === 'active';
    clearTimer('startTimer');
    if (state.on || state.task || state.hadWork) scheduleIdleCheck();
  }
};

const onDevicePause = () => {
  keepAwake();
  scheduleNote();
};

const onAppState = (next: AppStateStatus) => {
  // The battery rule for a closed app starts and ends with it (DeviceGate).
  refreshDeviceState().catch(() => undefined);
  if (next === 'active') {
    // The person is back: a Pause from the notification, a refusal or the day's limit no longer hold.
    state.pausedByPerson = false;
    state.quietUntil = 0;
    saveTexts(); // the language may have changed
    if (isBusy(IndexingService.getSnapshot())) planStart();
  } else if (next === 'background') {
    clearTimer('startTimer');
    // Leaving with work going: Android allows a start for a few seconds more.
    if (isBusy(IndexingService.getSnapshot())) {
      tryStart().catch(e => AppLogger.warn('ForegroundIndexing', 'Start failed', e));
    }
  }
};

const onEvent = (event?: { type?: string }) => {
  const type = event?.type as ForegroundEvent | undefined;
  switch (type) {
    case 'pause':
      // The Pause button: everything stops, places saved, until the person opens the app.
      AppLogger.info('ForegroundIndexing', 'Paused from the notification');
      state.pausedByPerson = true;
      IndexingService.pauseAll();
      serviceStopped();
      break;
    case 'timeout':
      AppLogger.info('ForegroundIndexing', "Android's daily time in the background is used up");
      noteTimeout(); // the run log says why the work stopped there
      state.quietUntil = Number.POSITIVE_INFINITY;
      serviceStopped();
      break;
    case 'refused':
      state.refusals++;
      state.quietUntil = Date.now() + RETRY_AFTER_MS;
      serviceStopped();
      break;
    case 'stopped':
      serviceStopped();
      break;
    default:
      break;
  }
};

/**
 * Starts watching the queue, the app's state and the phone (once; later
 * calls do nothing). Android only; elsewhere it does nothing.
 */
export const watchForegroundIndexing = (): void => {
  if (state.watching || !native()) return;
  state.watching = true;
  const app = AppState.addEventListener('change', onAppState);
  const events = DeviceEventEmitter.addListener(FOREGROUND_EVENT, onEvent);
  state.unsubscribe = [
    IndexingService.subscribe(onQueue),
    subscribeDevicePause(onDevicePause),
    () => app.remove(),
    () => events.remove(),
  ];
  saveTexts();
  onQueue(IndexingService.getSnapshot());
};

/**
 * Android started the service by itself (CarryOn.kt): it's this side's now,
 * with its notes, wake lock and end.
 */
const adoptService = () => {
  clearTimer('startTimer');
  if (state.on) return;
  state.on = true;
  state.lastNote = null; // native shows the saved words without counts: the first note goes at once
  AppLogger.info('ForegroundIndexing', 'Android started indexing again by itself');
  serviceOn().catch(e => AppLogger.warn('ForegroundIndexing', 'Could not take over the service', e));
};

/**
 * Queues the work again, as the charging job does (photos from their saved
 * place, deleted files, search keys, photo-search vectors), without its time
 * limit. Until that is queued, an empty queue isn't the end.
 */
const resumeWork = () => {
  if (state.resuming) return;
  state.resuming = true;
  resumeIndexingWork()
    .then(outcome => AppLogger.info('ForegroundIndexing', `Picked-up work: ${outcome}`))
    .catch(e => AppLogger.warn('ForegroundIndexing', 'Could not pick the work up again', e))
    .finally(() => {
      state.resuming = false;
      if ((state.on || state.task) && !isBusy(IndexingService.getSnapshot())) scheduleIdleCheck();
    });
};

/**
 * The headless task IndexingForegroundService runs: while it runs, JS
 * timers fire with the app in the background. Ends when the queue has been
 * empty for IDLE_GRACE_MS, or when the service stops. With `resume` (started
 * from Android's side), it first picks the work up again.
 */
export const runKeepAliveTask = (data?: KeepAliveData): Promise<void> =>
  new Promise<void>(resolve => {
    finishTask();
    if (data?.resume && native()) {
      // Maybe no app screen ran in this process: the database, watching, the service, the work.
      try {
        prepareForWork();
      } catch (e) {
        AppLogger.warn('ForegroundIndexing', 'Could not open the database', e);
      }
      watchForegroundIndexing();
      adoptService();
      resumeWork();
    }
    if (!state.watching) {
      // Nothing watches the queue (the app never opened in this process): nothing to keep alive.
      resolve();
      return;
    }
    state.task = resolve;
    if (!isBusy(IndexingService.getSnapshot())) scheduleIdleCheck();
  });

/** True while the notification shows and the service keeps indexing going. */
export const isForegroundIndexingOn = (): boolean => state.on;

/** @internal Test helper. */
export const __resetForegroundIndexing = (): void => {
  state.unsubscribe.forEach(off => off());
  clearTimer('startTimer');
  clearTimer('updateTimer');
  clearTimer('idleTimer');
  if (state.awakeTimer) clearInterval(state.awakeTimer);
  state = fresh();
};

/**
 * Tests for ForegroundIndexing — the app side of the indexing notification.
 *
 * IndexingService is a small fake whose snapshot each test sets; DeviceGate
 * is the real one, fed through the mocked IndexingScheduler.getDeviceState;
 * the native module (IndexingForeground) comes from jest.setup.js.
 */
import { AppState, DeviceEventEmitter, NativeModules, Platform } from 'react-native';
import {
  AWAKE_EVERY_MS,
  FOREGROUND_EVENT,
  IDLE_GRACE_MS,
  RETRY_AFTER_MS,
  START_AFTER_MS,
  UPDATE_EVERY_MS,
  __resetForegroundIndexing,
  isForegroundIndexingOn,
  noteFor,
  runKeepAliveTask,
  stageOf,
  watchForegroundIndexing,
} from '../ForegroundIndexing';
import { IndexingService, type IndexingSnapshot } from '../IndexingService';
import { __resetDeviceGate, refreshDeviceState, type DeviceState } from '../DeviceGate';
import { en, hi } from '../../i18n/strings';
import { setCurrentLanguage } from '../../i18n/current';
import { getGalleryTotalCount } from '../../utils/GallerySync';
import { noteTimeout } from '../RunLog';

jest.mock('../IndexingService', () => {
  const empty = { running: null, queued: [], galleryProcessed: 0, docsProcessed: 0, docsTotal: 0 };
  let snapshot = { ...empty };
  const listeners = new Set<Function>();
  return {
    IndexingService: {
      getSnapshot: () => snapshot,
      subscribe: (listener: Function) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      pauseAll: jest.fn(),
      __set: (next: object) => {
        snapshot = { ...snapshot, ...next };
        listeners.forEach(l => l(snapshot));
      },
      __reset: () => {
        listeners.clear();
        snapshot = { ...empty };
      },
    },
  };
});
jest.mock('../../database', () => ({ getReadyCounts: jest.fn(() => ({ photos: 1240, papers: 3 })) }));
jest.mock('../RunLog', () => ({ noteTimeout: jest.fn() }));
jest.mock('../../utils/GallerySync', () => ({ getGalleryTotalCount: jest.fn(async () => 7800) }));
jest.mock('../../utils/AppLogger', () => ({
  AppLogger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

const queue = IndexingService as unknown as typeof IndexingService & {
  __set: (next: Partial<IndexingSnapshot>) => void;
  __reset: () => void;
  pauseAll: jest.Mock;
};
const fg = NativeModules.IndexingForeground as {
  start: jest.Mock;
  update: jest.Mock;
  setAwake: jest.Mock;
  stop: jest.Mock;
};
const scheduler = NativeModules.IndexingScheduler as { getDeviceState: jest.Mock };
const app = AppState as unknown as { currentState: unknown; addEventListener: jest.Mock };
const total = getGalleryTotalCount as jest.Mock;

const snap = (over: Partial<IndexingSnapshot> = {}): IndexingSnapshot => ({
  running: null,
  queued: [],
  galleryProcessed: 0,
  docsProcessed: 0,
  docsTotal: 0,
  ...over,
});
const device = (over: Partial<DeviceState> = {}): DeviceState => ({
  batteryPct: 80,
  charging: true,
  temperatureC: 33,
  thermalStatus: 0,
  ...over,
});

const setPlatform = (os: string) => Object.defineProperty(Platform, 'OS', { value: os, configurable: true, writable: true });

/** Lets promise callbacks run (fake timers don't). */
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
const advance = async (ms: number) => {
  await jest.advanceTimersByTimeAsync(ms);
  await settle();
};

/** The app's AppState listener, as watchForegroundIndexing registered it. */
const appStateListener = (): ((s: string) => void) => {
  const call = app.addEventListener.mock.calls.find(([type]) => type === 'change');
  if (!call) throw new Error('no AppState listener');
  return call[1];
};
const goTo = async (next: 'active' | 'background') => {
  app.currentState = next;
  appStateListener()(next);
  await settle();
};
const fromService = async (type: string) => {
  DeviceEventEmitter.emit(FOREGROUND_EVENT, { type });
  await settle();
};
const lastNote = () => {
  const calls = fg.update.mock.calls;
  return calls.length ? calls[calls.length - 1][0] : fg.start.mock.calls[fg.start.mock.calls.length - 1][0];
};

let originalState: unknown;

beforeAll(() => {
  originalState = app.currentState;
});

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  setPlatform('android');
  setCurrentLanguage('en');
  __resetForegroundIndexing();
  __resetDeviceGate();
  queue.__reset();
  app.currentState = 'active';
  fg.start.mockResolvedValue(true);
  total.mockResolvedValue(7800);
  scheduler.getDeviceState.mockResolvedValue(device());
});

afterEach(() => {
  __resetForegroundIndexing();
  jest.useRealTimers();
});

afterAll(() => {
  app.currentState = originalState;
  setPlatform('ios');
});

describe('noteFor (what the notification says)', () => {
  it('counts photos like the progress card: 1,240 of 7,800', () => {
    const note = noteFor(snap({ running: 'gallery-deep' }), { photos: 1240, papers: 0 }, 7800, null);
    expect(note).toEqual({
      channel: en['notify.channel'],
      title: en['progress.photosTitle'],
      text: '1,240 of 7,800',
      pause: en['progress.pause'],
      max: 7800,
      done: 1240,
    });
  });

  it('says how many are ready while the total is unknown, with a bar that has no end', () => {
    const note = noteFor(snap({ running: 'gallery-quick' }), { photos: 120, papers: 0 }, null, null);
    expect(note.text).toBe(en['progress.countSoFar'].replace('{done}', '120'));
    expect([note.max, note.done]).toEqual([0, 0]);
  });

  it('counts papers in this pass', () => {
    const note = noteFor(snap({ running: 'documents', docsProcessed: 3, docsTotal: 9 }), { photos: 0, papers: 0 }, 50, null);
    expect(note.title).toBe(en['progress.papersTitle']);
    expect(note.text).toBe('3 of 9');
    expect([note.max, note.done]).toEqual([9, 3]);
  });

  it('says "Almost done" for the tidying after the photos', () => {
    for (const job of ['backfill', 'prune', 'rekey'] as const) {
      const note = noteFor(snap({ running: job }), { photos: 7800, papers: 0 }, 7800, null);
      expect(note.text).toBe(en['notify.finishing']);
      expect(stageOf(snap({ running: job }), null)).toBe('finishing');
    }
  });

  it('says why it waits, without a bar', () => {
    const note = noteFor(snap({ running: 'gallery-deep' }), { photos: 10, papers: 0 }, 50, 'charger');
    expect(note.text).toBe(en['progress.waitCharger']);
    expect(note.max).toBe(-1);
    expect(stageOf(snap({ running: 'gallery-deep' }), 'heat')).toBe('wait-heat');
  });

  it("speaks the app's language", () => {
    setCurrentLanguage('hi');
    const note = noteFor(snap({ running: 'gallery-deep' }), { photos: 1240, papers: 0 }, 7800, null);
    expect(note.title).toBe(hi['progress.photosTitle']);
    expect(note.pause).toBe(hi['progress.pause']);
    expect(note.text).toBe('7,800 में से 1,240');
  });
});

describe('starting the service', () => {
  it('never shows a notification for a short check', async () => {
    watchForegroundIndexing();
    queue.__set({ running: 'gallery-quick' });
    await advance(START_AFTER_MS / 2);
    queue.__set({ running: null });
    await advance(START_AFTER_MS * 2);
    expect(fg.start).not.toHaveBeenCalled();
  });

  it('starts after a while of work with the app open, already counted', async () => {
    watchForegroundIndexing();
    queue.__set({ running: 'gallery-deep' });
    await advance(START_AFTER_MS - 1);
    expect(fg.start).not.toHaveBeenCalled();
    await advance(1);
    expect(fg.start).toHaveBeenCalledTimes(1);
    expect(fg.start.mock.calls[0][0]).toMatchObject({ title: en['progress.photosTitle'], text: '1,240 of 7,800', max: 7800 });
    expect(isForegroundIndexingOn()).toBe(true);
    expect(fg.setAwake).toHaveBeenLastCalledWith(true);
  });

  it('starts the moment the person leaves the app with work going', async () => {
    watchForegroundIndexing();
    queue.__set({ running: 'gallery-deep' });
    await advance(2_000);
    await goTo('background');
    expect(fg.start).toHaveBeenCalledTimes(1);
  });

  it('does not start for work that began with the app already in the background (the charging job)', async () => {
    app.currentState = 'background';
    watchForegroundIndexing();
    queue.__set({ running: 'gallery-deep' });
    await advance(START_AFTER_MS * 3);
    expect(fg.start).not.toHaveBeenCalled();
  });

  it('waits RETRY_AFTER_MS after Android refused, or until the app opens again', async () => {
    fg.start.mockResolvedValueOnce(false);
    watchForegroundIndexing();
    queue.__set({ running: 'gallery-deep' });
    await goTo('background');
    expect(fg.start).toHaveBeenCalledTimes(1);
    expect(isForegroundIndexingOn()).toBe(false);

    await goTo('active');
    await goTo('background'); // the app opened: a new try at once
    expect(fg.start).toHaveBeenCalledTimes(2);
  });

  it('a refusal after the start (Android 12+ refusing startForeground) counts as not started', async () => {
    fg.start.mockImplementationOnce(async () => {
      DeviceEventEmitter.emit(FOREGROUND_EVENT, { type: 'refused' });
      return true;
    });
    watchForegroundIndexing();
    queue.__set({ running: 'gallery-deep' });
    await advance(START_AFTER_MS);
    expect(isForegroundIndexingOn()).toBe(false);
    queue.__set({ galleryProcessed: 1 }); // photos go on ticking: no new try yet
    await advance(RETRY_AFTER_MS - 1);
    expect(fg.start).toHaveBeenCalledTimes(1);
    await advance(1);
    queue.__set({ galleryProcessed: 2 }); // the first tick after the quiet time: busy long enough, at once
    await advance(0);
    expect(fg.start).toHaveBeenCalledTimes(2);
    expect(isForegroundIndexingOn()).toBe(true);
  });

  it("an old service's stop arriving during a new start doesn't cancel it", async () => {
    fg.start.mockImplementationOnce(async () => {
      DeviceEventEmitter.emit(FOREGROUND_EVENT, { type: 'stopped' });
      return true;
    });
    watchForegroundIndexing();
    queue.__set({ running: 'gallery-deep' });
    await advance(START_AFTER_MS);
    expect(isForegroundIndexingOn()).toBe(true);
  });

  it('does nothing off Android', async () => {
    setPlatform('ios');
    watchForegroundIndexing();
    queue.__set({ running: 'gallery-deep' });
    await advance(START_AFTER_MS * 2);
    expect(fg.start).not.toHaveBeenCalled();
    await expect(runKeepAliveTask()).resolves.toBeUndefined();
  });
});

describe('while it runs', () => {
  const startRunning = async () => {
    watchForegroundIndexing();
    queue.__set({ running: 'gallery-deep' });
    await advance(START_AFTER_MS);
    expect(isForegroundIndexingOn()).toBe(true);
    fg.update.mockClear();
    fg.setAwake.mockClear();
  };

  it('updates the counts at most every UPDATE_EVERY_MS', async () => {
    const counts = jest.requireMock('../../database').getReadyCounts as jest.Mock;
    await startRunning();
    counts.mockReturnValue({ photos: 1300, papers: 0 });
    for (let i = 0; i < 10; i++) {
      queue.__set({ galleryProcessed: i }); // a tick per photo
      await advance(1_000);
    }
    expect(fg.update).not.toHaveBeenCalled();
    await advance(UPDATE_EVERY_MS);
    expect(fg.update).toHaveBeenCalledTimes(1);
    expect(lastNote().text).toBe('1,300 of 7,800');
    counts.mockReturnValue({ photos: 1240, papers: 3 });
  });

  it('shows a new stage within a second: papers after photos', async () => {
    await startRunning();
    queue.__set({ running: 'documents', docsProcessed: 0, docsTotal: 9 });
    await advance(1_000);
    expect(fg.update).toHaveBeenCalledTimes(1);
    expect(lastNote()).toMatchObject({ title: en['progress.papersTitle'], text: '0 of 9' });
  });

  it('lets the phone sleep while DeviceGate makes it wait, and says why', async () => {
    await startRunning();
    scheduler.getDeviceState.mockResolvedValue(device({ temperatureC: 44 }));
    await refreshDeviceState();
    await advance(1_000);
    expect(fg.setAwake).toHaveBeenLastCalledWith(false);
    expect(lastNote()).toMatchObject({ text: en['progress.waitHeat'], max: -1 });

    scheduler.getDeviceState.mockResolvedValue(device({ temperatureC: 34 }));
    await refreshDeviceState();
    await advance(1_000);
    expect(fg.setAwake).toHaveBeenLastCalledWith(true);
    expect(lastNote().text).toBe('1,240 of 7,800');
  });

  it('waits for the charger below half a battery once the person has left', async () => {
    await startRunning();
    scheduler.getDeviceState.mockResolvedValue(device({ batteryPct: 45, charging: false }));
    await goTo('background');
    await advance(1_000);
    expect(lastNote().text).toBe(en['progress.waitCharger']);
    expect(fg.setAwake).toHaveBeenLastCalledWith(false);

    await goTo('active'); // back in the app: no charger rule
    await advance(1_000);
    expect(lastNote().text).toBe('1,240 of 7,800');
  });

  it('renews the wake lock every minute while it works', async () => {
    await startRunning();
    await advance(AWAKE_EVERY_MS * 3);
    expect(fg.setAwake.mock.calls.filter(([awake]) => awake === true).length).toBeGreaterThanOrEqual(3);
  });
});

describe('ending', () => {
  it('ends the task and the notification once the queue stays empty', async () => {
    watchForegroundIndexing();
    queue.__set({ running: 'gallery-deep' });
    await advance(START_AFTER_MS);
    let ended = false;
    runKeepAliveTask().then(() => {
      ended = true;
    });
    await settle();

    // A moment between two jobs is not the end.
    queue.__set({ running: null });
    await advance(IDLE_GRACE_MS / 2);
    queue.__set({ running: 'documents', docsTotal: 4 });
    await advance(IDLE_GRACE_MS * 2);
    expect(ended).toBe(false);
    expect(fg.stop).not.toHaveBeenCalled();

    queue.__set({ running: null, docsTotal: 0 });
    await advance(IDLE_GRACE_MS);
    expect(ended).toBe(true);
    expect(fg.stop).toHaveBeenCalledTimes(1);
    await fromService('stopped');
    expect(isForegroundIndexingOn()).toBe(false);
  });

  it('a task that starts with nothing to do ends after the grace', async () => {
    watchForegroundIndexing();
    let ended = false;
    runKeepAliveTask().then(() => {
      ended = true;
    });
    await advance(IDLE_GRACE_MS);
    expect(ended).toBe(true);
  });

  it('Pause in the notification pauses everything, and nothing restarts until the app opens', async () => {
    watchForegroundIndexing();
    queue.__set({ running: 'gallery-deep' });
    await advance(START_AFTER_MS);
    let ended = false;
    runKeepAliveTask().then(() => {
      ended = true;
    });
    await fromService('pause');
    expect(queue.pauseAll).toHaveBeenCalledTimes(1);
    expect(ended).toBe(true);
    expect(isForegroundIndexingOn()).toBe(false);

    await goTo('background');
    await advance(START_AFTER_MS * 2);
    expect(fg.start).toHaveBeenCalledTimes(1);

    await goTo('active');
    await advance(START_AFTER_MS);
    expect(fg.start).toHaveBeenCalledTimes(2);
  });

  it("Android's daily limit: no restart in the background; the app opening starts it again", async () => {
    watchForegroundIndexing();
    queue.__set({ running: 'gallery-deep' });
    await advance(START_AFTER_MS);
    await goTo('background');
    await fromService('timeout');
    expect(queue.pauseAll).not.toHaveBeenCalled(); // the work just waits
    expect(noteTimeout).toHaveBeenCalledTimes(1); // and the run log says why
    await advance(RETRY_AFTER_MS * 2);
    queue.__set({ galleryProcessed: 5 });
    await advance(START_AFTER_MS);
    expect(fg.start).toHaveBeenCalledTimes(1);

    await goTo('active');
    await advance(0);
    expect(fg.start).toHaveBeenCalledTimes(2); // busy all along: at once
  });
});

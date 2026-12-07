/**
 * Tests for the background indexing headless task and its scheduler wrapper.
 * IndexingService is mocked; the task's job is to check permission, open the
 * database, run deep sync, drop deleted files, backfill, and stop on time or on request.
 * Then it tells native what is left (IndexingForeground from jest.setup.js).
 */
import { AppState, DeviceEventEmitter, NativeModules, PermissionsAndroid, Platform } from 'react-native';
import {
  STOP_EVENT,
  prepareForWork,
  resumeIndexingWork,
  runBackgroundIndexing,
  scheduleBackgroundIndexing,
} from '../BackgroundIndexingTask';
import { IndexingService } from '../IndexingService';
import { setupDatabase } from '../../database';
import * as connection from '../../database/connection';
import { loadSavedCursor } from '../../utils/GallerySync';

jest.mock('../IndexingService', () => ({
  IndexingService: { deepGallerySync: jest.fn(), pruneMissing: jest.fn(), rekey: jest.fn(), backfill: jest.fn(), pause: jest.fn(), pauseBackgroundWork: jest.fn(), isRunning: jest.fn(() => false), getSnapshot: jest.fn(() => ({ running: null, queued: [] })) },
}));
jest.mock('../../database', () => ({ setupDatabase: jest.fn() }));
jest.mock('../../utils/GallerySync', () => ({ loadSavedCursor: jest.fn() }));
jest.mock('../../utils/AppLogger', () => ({
  AppLogger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const deep = IndexingService.deepGallerySync as jest.Mock;
const prune = IndexingService.pruneMissing as jest.Mock;
const backfill = IndexingService.backfill as jest.Mock;
const rekey = IndexingService.rekey as jest.Mock;
const pause = IndexingService.pause as jest.Mock;

const setPlatform = (os: string, version = 34) => {
  Object.defineProperty(Platform, 'OS', { value: os, configurable: true, writable: true });
  Object.defineProperty(Platform, 'Version', { value: version, configurable: true, writable: true });
};

let checkSpy: jest.SpyInstance;

beforeEach(() => {
  jest.clearAllMocks();
  setPlatform('android');
  checkSpy = jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(true);
  (loadSavedCursor as jest.Mock).mockResolvedValue('cursor_40');
  deep.mockResolvedValue({ processed: 12, wasCancelled: false });
  prune.mockResolvedValue(2);
  rekey.mockResolvedValue(5);
  backfill.mockResolvedValue(3);
});

afterEach(() => {
  jest.useRealTimers();
  checkSpy.mockRestore();
  setPlatform('ios');
});

describe('runBackgroundIndexing', () => {
  test('opens the database, resumes deep sync from the saved cursor, drops deleted files, updates search keys, then backfills', async () => {
    await expect(runBackgroundIndexing({ budgetMs: 1000 })).resolves.toBe('finished');

    expect(setupDatabase).toHaveBeenCalled();
    expect(deep).toHaveBeenCalledWith(undefined, 'cursor_40');
    expect(prune).toHaveBeenCalledTimes(1);
    expect(backfill).toHaveBeenCalledTimes(1);
    expect(rekey).toHaveBeenCalledTimes(1);
    expect(prune.mock.invocationCallOrder[0]).toBeLessThan(rekey.mock.invocationCallOrder[0]);
    expect(rekey.mock.invocationCallOrder[0]).toBeLessThan(backfill.mock.invocationCallOrder[0]);
    expect(pause).not.toHaveBeenCalled();
  });

  test('does nothing without gallery permission, and never asks for it', async () => {
    checkSpy.mockResolvedValue(false);
    const request = jest.spyOn(PermissionsAndroid, 'request');

    await expect(runBackgroundIndexing()).resolves.toBe('no-permission');

    expect(checkSpy).toHaveBeenCalledWith(PermissionsAndroid.PERMISSIONS.READ_MEDIA_IMAGES);
    expect(request).not.toHaveBeenCalled();
    expect(deep).not.toHaveBeenCalled();
  });

  test('runs with only "Select photos" (limited) access on Android 14+', async () => {
    setPlatform('android', 34);
    checkSpy.mockImplementation(async (perm: string) =>
      perm === PermissionsAndroid.PERMISSIONS.READ_MEDIA_VISUAL_USER_SELECTED);

    await expect(runBackgroundIndexing()).resolves.toBe('finished');

    expect(checkSpy).toHaveBeenCalledWith(PermissionsAndroid.PERMISSIONS.READ_MEDIA_VISUAL_USER_SELECTED);
    expect(deep).toHaveBeenCalled();
  });

  test('uses the old storage permission before Android 13', async () => {
    setPlatform('android', 30);
    await runBackgroundIndexing();
    expect(checkSpy).toHaveBeenCalledWith(PermissionsAndroid.PERMISSIONS.READ_EXTERNAL_STORAGE);
  });

  test('pauses when the time budget runs out, and skips the backfill', async () => {
    jest.useFakeTimers();
    let finish!: (v: unknown) => void;
    deep.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));

    const run = runBackgroundIndexing({ budgetMs: 5000 });
    await jest.advanceTimersByTimeAsync(5000);
    expect(pause).toHaveBeenCalledTimes(1);

    finish({ processed: 4, wasCancelled: true });
    await expect(run).resolves.toBe('stopped');
    expect(prune).not.toHaveBeenCalled();
    expect(backfill).not.toHaveBeenCalled();
  });

  test('a stop during the clean-up skips the backfill', async () => {
    prune.mockImplementation(async () => {
      DeviceEventEmitter.emit(STOP_EVENT);
      return 0;
    });

    await expect(runBackgroundIndexing({ budgetMs: 60_000 })).resolves.toBe('stopped');
    expect(pause).toHaveBeenCalledTimes(1);
    expect(backfill).not.toHaveBeenCalled();
  });

  test('pauses when Android says the conditions stopped holding', async () => {
    let finish!: (v: unknown) => void;
    deep.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));

    const run = runBackgroundIndexing({ budgetMs: 60_000 });
    for (let i = 0; i < 50 && deep.mock.calls.length === 0; i++) await Promise.resolve();
    DeviceEventEmitter.emit(STOP_EVENT);
    expect(pause).toHaveBeenCalledTimes(1);

    finish({ processed: 1, wasCancelled: true });
    await expect(run).resolves.toBe('stopped');
    // the listener is removed afterwards
    DeviceEventEmitter.emit(STOP_EVENT);
    expect(pause).toHaveBeenCalledTimes(1);
  });

  test("a stop never pauses a photo check someone else started (phone: the person's check was cut at 9,410)", async () => {
    (IndexingService.getSnapshot as jest.Mock).mockReturnValue({ running: 'gallery-deep', queued: [] });
    const pauseBackground = IndexingService.pauseBackgroundWork as jest.Mock;
    let finish!: (v: unknown) => void;
    deep.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));

    const run = runBackgroundIndexing({ budgetMs: 60_000 });
    for (let i = 0; i < 50 && deep.mock.calls.length === 0; i++) await Promise.resolve();
    DeviceEventEmitter.emit(STOP_EVENT);
    expect(pause).not.toHaveBeenCalled();
    expect(pauseBackground).toHaveBeenCalledTimes(1);

    finish({ processed: 9410, wasCancelled: false });
    await expect(run).resolves.toBe('stopped');
    (IndexingService.getSnapshot as jest.Mock).mockReturnValue({ running: null, queued: [] });
  });

  test('a failing sync is reported, not thrown', async () => {
    deep.mockRejectedValue(new Error('camera roll gone'));
    await expect(runBackgroundIndexing()).resolves.toBe('failed');
  });

  test('does nothing off Android', async () => {
    setPlatform('ios');
    await expect(runBackgroundIndexing()).resolves.toBe('not-android');
    expect(deep).not.toHaveBeenCalled();
  });
});

describe('what is left after a charging run (the ways back into indexing)', () => {
  const carryOn = NativeModules.IndexingForeground as { setWorkLeft: jest.Mock; offerKeepReading: jest.Mock };
  const app = AppState as unknown as { currentState: unknown };
  let originalState: unknown;

  beforeEach(() => {
    originalState = app.currentState;
    app.currentState = 'background';
  });
  afterEach(() => {
    app.currentState = originalState;
  });

  /** A run whose photo pass the time limit cuts short. */
  const cutShort = async () => {
    jest.useFakeTimers();
    let finish!: (v: unknown) => void;
    deep.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const run = runBackgroundIndexing({ budgetMs: 5000 });
    await jest.advanceTimersByTimeAsync(5000);
    finish({ processed: 4, wasCancelled: true });
    return run;
  };

  test('everything done: nothing is left to carry on', async () => {
    await expect(runBackgroundIndexing({ budgetMs: 1000 })).resolves.toBe('finished');
    expect(carryOn.setWorkLeft).toHaveBeenCalledTimes(1);
    expect(carryOn.setWorkLeft).toHaveBeenCalledWith(false);
    expect(carryOn.offerKeepReading).not.toHaveBeenCalled();
  });

  test('photos still unread when the minutes run out: the "Tap to keep reading" note', async () => {
    await expect(cutShort()).resolves.toBe('stopped');
    expect(carryOn.offerKeepReading).toHaveBeenCalledTimes(1);
    expect(carryOn.setWorkLeft).not.toHaveBeenCalled();
  });

  test('no note while the app is open: the work carries on there', async () => {
    app.currentState = 'active';
    await expect(cutShort()).resolves.toBe('stopped');
    expect(carryOn.offerKeepReading).not.toHaveBeenCalled();
  });

  test('only the tidying cut short (every photo read): no note', async () => {
    prune.mockImplementation(async () => {
      DeviceEventEmitter.emit(STOP_EVENT);
      return 0;
    });
    await expect(runBackgroundIndexing({ budgetMs: 60_000 })).resolves.toBe('stopped');
    expect(carryOn.offerKeepReading).not.toHaveBeenCalled();
    expect(carryOn.setWorkLeft).not.toHaveBeenCalled();
  });

  test('no photos allowed any more: nothing to carry on', async () => {
    checkSpy.mockResolvedValue(false);
    await expect(runBackgroundIndexing()).resolves.toBe('no-permission');
    expect(carryOn.setWorkLeft).toHaveBeenCalledWith(false);
  });

  test('a failed run leaves things as they were', async () => {
    deep.mockRejectedValue(new Error('camera roll gone'));
    await expect(runBackgroundIndexing()).resolves.toBe('failed');
    expect(carryOn.setWorkLeft).not.toHaveBeenCalled();
    expect(carryOn.offerKeepReading).not.toHaveBeenCalled();
  });

  test('a start without the database key reads nothing and offers no note (nothing could be kept)', async () => {
    // encryption.ts: Keystore gave no key for the encrypted file, so this start works in memory.
    const temporary = jest.spyOn(connection, 'isDatabaseTemporary').mockReturnValue(true);
    try {
      await expect(runBackgroundIndexing({ budgetMs: 1000 })).resolves.toBe('failed');
      await expect(resumeIndexingWork()).resolves.toBe('failed');
      expect(setupDatabase).toHaveBeenCalled();
      expect(deep).not.toHaveBeenCalled();
      expect(carryOn.offerKeepReading).not.toHaveBeenCalled();
      expect(carryOn.setWorkLeft).not.toHaveBeenCalled();
    } finally {
      temporary.mockRestore();
    }
  });
});

describe('resumeIndexingWork (the indexing service, started by Android)', () => {
  test('runs the same list with no time limit, and the charging job\'s stop is not its own', async () => {
    jest.useFakeTimers();
    let finish!: (v: unknown) => void;
    deep.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));

    const run = resumeIndexingWork();
    await jest.advanceTimersByTimeAsync(60 * 60_000);
    DeviceEventEmitter.emit(STOP_EVENT);
    expect(pause).not.toHaveBeenCalled();

    finish({ processed: 4000, wasCancelled: false });
    await expect(run).resolves.toBe('finished');
    expect(setupDatabase).toHaveBeenCalled();
    expect(deep).toHaveBeenCalledWith(undefined, 'cursor_40');
    expect(prune).toHaveBeenCalledTimes(1);
    expect(rekey).toHaveBeenCalledTimes(1);
    expect(backfill).toHaveBeenCalledTimes(1);
    // The service says when its queue runs dry; this doesn't.
    expect((NativeModules.IndexingForeground as { setWorkLeft: jest.Mock }).setWorkLeft).not.toHaveBeenCalled();
  });

  test('a pause ends it', async () => {
    deep.mockResolvedValue({ processed: 10, wasCancelled: true });
    await expect(resumeIndexingWork()).resolves.toBe('stopped');
    expect(prune).not.toHaveBeenCalled();
  });
});

describe('prepareForWork', () => {
  test("opens the database, as the app's mount effect would", () => {
    prepareForWork();
    expect(setupDatabase).toHaveBeenCalledTimes(1);
  });
});

describe('scheduleBackgroundIndexing', () => {
  afterEach(() => {
    delete (NativeModules as Record<string, unknown>).IndexingScheduler;
  });

  test('asks the native scheduler on Android', async () => {
    const schedule = jest.fn().mockResolvedValue(true);
    (NativeModules as Record<string, unknown>).IndexingScheduler = { schedule };

    await expect(scheduleBackgroundIndexing()).resolves.toBe(true);
    expect(schedule).toHaveBeenCalledTimes(1);
  });

  test('returns false when the native module is missing or fails', async () => {
    await expect(scheduleBackgroundIndexing()).resolves.toBe(false);
    (NativeModules as Record<string, unknown>).IndexingScheduler = {
      schedule: jest.fn().mockRejectedValue(new Error('no JobScheduler')),
    };
    await expect(scheduleBackgroundIndexing()).resolves.toBe(false);
  });
});

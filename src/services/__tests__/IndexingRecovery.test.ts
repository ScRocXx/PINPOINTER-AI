/**
 * IndexingRecovery: a file that takes the app down is counted against, so it
 * can't crash every start; a run cut short is closed with how it ended.
 * Real database modules on the in-memory op-sqlite mock; Android's record of
 * how a process ended comes from the IndexingScheduler mock.
 */
import { NativeModules } from 'react-native';
import { getDb, setupDatabase } from '../../database/connection';
import { getFileState, markOcrDone, noteFileSeen, pendingWork } from '../../database/fileState';
import * as IndexingState from '../../database/indexingState';
import { readIndexingJson, readIndexingState, writeIndexingJson } from '../../database/indexingState';
import {
  __resetIndexingRecovery,
  describeRun,
  doneWorking,
  recoverFromLastRun,
  verdictFor,
  workingOn,
  type WorkingOn,
} from '../IndexingRecovery';
import { __resetRunLog, beginRun, lastRuns, type OpenRun } from '../RunLog';
import { __resetProcessExit, type ProcessEnd } from '../ProcessExit';
import { AppLogger } from '../../utils/AppLogger';

const scheduler = NativeModules.IndexingScheduler as { processId: jest.Mock; howProcessEnded: jest.Mock };
const T0 = new Date('2026-12-06T10:00:00Z').getTime();
const PHOTO = 'content://media/external/images/media/101';
const DEAD_PID = 77;

const end = (over: Partial<ProcessEnd> = {}): ProcessEnd => ({
  bootedAt: T0 - 86_400_000, reason: null, at: null, importance: null, description: null, ...over,
});

/** What a process that died while reading PHOTO left behind. */
const leaveNote = (over: Partial<WorkingOn> = {}) =>
  writeIndexingJson('working_on', { uri: PHOTO, kind: 'IMAGE', stage: 'ocr', at: T0 - 10_000, pid: DEAD_PID, ...over });

const androidSays = (over: Partial<ProcessEnd>) =>
  scheduler.howProcessEnded.mockResolvedValueOnce({ status: 0, ...end(over) });

const recover = async () => {
  const pending = recoverFromLastRun();
  if (pending) await pending;
};

beforeEach(() => {
  jest.useFakeTimers({ now: T0 });
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(AppLogger, 'info').mockImplementation(() => {});
  jest.spyOn(AppLogger, 'warn').mockImplementation(() => {});
  (getDb() as unknown as { __reset: () => void }).__reset();
  setupDatabase();
  __resetIndexingRecovery();
  __resetRunLog();
  __resetProcessExit();
  scheduler.howProcessEnded.mockClear();
  noteFileSeen(PHOTO, 'IMAGE', 1);
});

afterEach(() => {
  __resetRunLog();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('verdictFor', () => {
  const since = T0 - 10_000;
  const after = T0 - 5_000;

  test.each([
    ['crash', 'crashed', 2],
    ['crash-native', 'crashed', 2],
    ['low-memory', 'killed', 1],
    ['excessive-resource-usage', 'killed', 1],
    ['anr', 'crashed', 1],
    ['unknown', 'killed', 1],
    ['user-requested', 'killed', 0],
    ['user-stopped', 'killed', 0],
    ['package-updated', 'killed', 0],
    ['permission-change', 'killed', 0],
    ['signaled', 'killed', 0],
    ['other', 'killed', 0],
    ['freezer', 'killed', 0],
  ] as const)('Android says %s: %s, counts %i', (reason, how, weight) => {
    expect(verdictFor(end({ reason, at: after }), DEAD_PID, since, 4242)).toEqual({ how, weight, reason, at: after });
  });

  test('a record from before the note is an older process with the same id', () => {
    expect(verdictFor(end({ reason: 'crash', at: since - 60_000 }), DEAD_PID, since, 4242))
      .toMatchObject({ how: 'unknown', weight: 1 });
  });

  test('the same process: only the JS started again, nobody died', () => {
    expect(verdictFor(end(), 4242, since, 4242)).toEqual({ how: 'restarted', weight: 0, reason: null, at: null });
  });

  test('the phone started after the note: a restart took the process', () => {
    expect(verdictFor(end({ bootedAt: since + 1_000 }), DEAD_PID, since, 4242))
      .toEqual({ how: 'phone-restarted', weight: 0, reason: null, at: null });
  });

  test('no record at all (Android 10 and older): counts once', () => {
    expect(verdictFor(null, DEAD_PID, since, 4242)).toEqual({ how: 'unknown', weight: 1, reason: null, at: null });
    expect(verdictFor(null, null, since, null)).toMatchObject({ how: 'unknown', weight: 1 });
  });
});

describe('the note around a native call', () => {
  test('names the file, the stage, the time and the process, and is cleared after', () => {
    workingOn(PHOTO, 'IMAGE', 'embed');
    expect(readIndexingJson('working_on')).toEqual({ uri: PHOTO, kind: 'IMAGE', stage: 'embed', at: T0, pid: 4242 });
    doneWorking();
    expect(readIndexingState('working_on')).toBeNull();
  });

  test('never throws: indexing goes on without it', () => {
    jest.spyOn(IndexingState, 'writeIndexingJson').mockImplementation(() => {
      throw new Error('no');
    });
    jest.spyOn(IndexingState, 'writeIndexingState').mockImplementation(() => {
      throw new Error('no');
    });
    expect(() => workingOn(PHOTO, 'IMAGE', 'ocr')).not.toThrow();
    expect(() => doneWorking()).not.toThrow();
  });
});

describe('recoverFromLastRun', () => {
  test('nothing left behind: decided at once, no wait and no question to Android', () => {
    expect(recoverFromLastRun()).toBeNull();
    expect(scheduler.howProcessEnded).not.toHaveBeenCalled();
  });

  test('a photo that crashed the app twice is left alone; the note is cleared each time', async () => {
    leaveNote();
    androidSays({ reason: 'crash-native', at: T0 - 5_000 });
    await recover();

    expect(scheduler.howProcessEnded).toHaveBeenCalledWith(DEAD_PID);
    expect(readIndexingState('working_on')).toBeNull();
    expect(getFileState(PHOTO)).toMatchObject({ ocr_status: 'failed', attempts: 2 });
    expect(pendingWork(getFileState(PHOTO)!).ocr).toBe(true); // once: read again

    // The next start reads it first, and it crashes the app again.
    __resetIndexingRecovery();
    leaveNote({ at: T0 - 1_000, pid: 78 });
    androidSays({ reason: 'crash-native', at: T0 - 500 });
    await recover();

    expect(pendingWork(getFileState(PHOTO)!).ocr).toBe(false);
    expect(AppLogger.warn).toHaveBeenCalledWith('IndexingRecovery', expect.stringContaining(PHOTO));
  });

  test('memory running out counts once', async () => {
    leaveNote();
    androidSays({ reason: 'low-memory', at: T0 - 5_000 });
    await recover();
    expect(getFileState(PHOTO)).toMatchObject({ ocr_status: 'failed', attempts: 1 });
  });

  test('the person closing the app (or an update, or the cleaner) does not count against the photo', async () => {
    leaveNote();
    androidSays({ reason: 'user-requested', at: T0 - 5_000 });
    await recover();
    expect(getFileState(PHOTO)).toMatchObject({ ocr_status: 'pending', attempts: 0 });
    expect(readIndexingState('working_on')).toBeNull();
  });

  test('a note from this same process (only the JS started again) does not count', async () => {
    leaveNote({ pid: 4242 });
    await recover();
    expect(getFileState(PHOTO)).toMatchObject({ ocr_status: 'pending', attempts: 0 });
  });

  test('a stop during the vector counts against the vector, not the words', async () => {
    markOcrDone(PHOTO);
    leaveNote({ stage: 'embed' });
    androidSays({ reason: 'crash', at: T0 - 5_000 });
    await recover();
    expect(getFileState(PHOTO)).toMatchObject({ ocr_status: 'done', embed_status: 'failed', attempts: 2 });
  });

  test('closes the run the process left open with how it ended, and logs it', async () => {
    const run: OpenRun = {
      started: T0 - 3_600_000, at: T0 - 60_000, job: 'gallery-deep', photosAtStart: 0, papersAtStart: 0,
      photos: 412, papers: 3, pid: DEAD_PID, appOpen: false,
    };
    writeIndexingJson('run', run);
    androidSays({ reason: 'low-memory', at: T0 - 30_000 });

    await recover();

    expect(lastRuns()).toEqual([expect.objectContaining({
      how: 'killed', reason: 'low-memory', ended: T0 - 30_000, lastBeat: T0 - 60_000, photos: 412, papers: 3,
    })]);
    expect(readIndexingJson('run')).toBeNull();
    expect(AppLogger.info).toHaveBeenCalledWith('IndexingRecovery', expect.stringContaining('killed (low-memory)'));
  });

  test("keeps what Android said about a stop from outside (the kill check reads it), only from that process's record", async () => {
    const run: OpenRun = {
      started: T0 - 3_600_000, at: T0 - 60_000, job: 'gallery-deep', photosAtStart: 0, papersAtStart: 0,
      photos: 40, papers: 0, pid: DEAD_PID, appOpen: false,
    };
    writeIndexingJson('run', run);
    androidSays({ reason: 'other', at: T0 - 30_000, importance: 125, description: 'OneKeyClean' });
    await recover();
    expect(lastRuns()[0]).toMatchObject({ how: 'killed', reason: 'other', importance: 125, description: 'OneKeyClean' });
    expect(AppLogger.info).toHaveBeenCalledWith('IndexingRecovery', expect.stringContaining('; importance 125; Android: "OneKeyClean"'));

    // A record from before the run is about another process (pids are reused): nothing of it is kept.
    __resetIndexingRecovery();
    writeIndexingJson('run', run);
    androidSays({ reason: 'other', at: T0 - 7_200_000, importance: 400, description: 'too many cached' });
    await recover();
    expect(lastRuns()[1]).toMatchObject({ how: 'unknown' });
    expect(lastRuns()[1]).not.toHaveProperty('importance');
    expect(lastRuns()[1]).not.toHaveProperty('description');
  });

  test('looks once per start: later calls have nothing to do', async () => {
    leaveNote();
    const first = recoverFromLastRun();
    expect(recoverFromLastRun()).toBe(first); // while it runs: the same wait
    await first;
    leaveNote();
    expect(recoverFromLastRun()).toBeNull();
    expect(scheduler.howProcessEnded).toHaveBeenCalledTimes(1);
  });

  test("this process's own run is never closed as left open", async () => {
    beginRun('gallery-deep');
    leaveNote({ pid: 4242 });
    await recover();
    expect(readIndexingJson<OpenRun>('run')).toMatchObject({ job: 'gallery-deep' });
    expect(lastRuns()).toEqual([]);
  });

  test('a failure is logged and the queue goes on', async () => {
    leaveNote();
    scheduler.howProcessEnded.mockImplementationOnce(() => {
      throw new Error('boom');
    });
    await expect(recover()).resolves.toBeUndefined();
    expect(recoverFromLastRun()).toBeNull();
  });
});

test('describeRun says it in one line', () => {
  expect(describeRun({
    started: T0, lastBeat: T0 + 60_000, ended: T0 + 90_000, how: 'crashed', reason: 'crash-native',
    job: 'gallery-deep', photos: 12, papers: 0, appOpen: false, timedOut: true,
  })).toBe(
    'Indexing run 2026-12-06T10:00:00.000Z to 2026-12-06T10:01:30.000Z ended: crashed (crash-native); ' +
    "12 photos and 0 papers read; last job gallery-deep, last beat 2026-12-06T10:01:00.000Z, app closed, Android's daily limit reached",
  );
});

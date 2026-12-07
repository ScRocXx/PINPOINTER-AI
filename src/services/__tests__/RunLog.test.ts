/**
 * RunLog: the "still working" record of each indexing run, against the real
 * database modules on the in-memory op-sqlite mock.
 */
import { AppState } from 'react-native';
import { getDb, setupDatabase } from '../../database/connection';
import { markOcrDone, noteFileSeen } from '../../database/fileState';
import * as FileState from '../../database/fileState';
import { readIndexingJson, writeIndexingJson } from '../../database/indexingState';
import {
  BEAT_EVERY_MS,
  RUNS_KEPT,
  __resetRunLog,
  beginRun,
  closeLeftOpenRun,
  endRun,
  isRunOpen,
  lastRuns,
  leftOpenRun,
  noteJob,
  noteTimeout,
  onRunClosed,
  type OpenRun,
} from '../RunLog';
import { AppLogger } from '../../utils/AppLogger';

const app = AppState as unknown as { currentState: unknown };
const T0 = new Date('2026-12-06T10:00:00Z').getTime();

/** A photo whose text step is done (counts as read). */
const readPhoto = (n: number) => {
  noteFileSeen(`file:///p/${n}.jpg`, 'IMAGE', 1);
  markOcrDone(`file:///p/${n}.jpg`);
};

beforeEach(() => {
  jest.useFakeTimers({ now: T0 });
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  (getDb() as unknown as { __reset: () => void }).__reset();
  setupDatabase();
  __resetRunLog();
  app.currentState = 'active';
});

afterEach(() => {
  __resetRunLog();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('a run', () => {
  test('begins with what is done so far, the job, the process and whether the app is open', () => {
    readPhoto(1);
    beginRun('gallery-deep');

    expect(isRunOpen()).toBe(true);
    expect(readIndexingJson<OpenRun>('run')).toEqual({
      started: T0, at: T0, job: 'gallery-deep', photosAtStart: 1, papersAtStart: 0,
      photos: 1, papers: 0, pid: 4242, appOpen: true,
    });
  });

  test('beats every minute with the time and how many are done', () => {
    beginRun('gallery-deep');
    readPhoto(1);
    readPhoto(2);
    app.currentState = 'background';

    jest.advanceTimersByTime(BEAT_EVERY_MS);

    expect(readIndexingJson<OpenRun>('run')).toMatchObject({ at: T0 + BEAT_EVERY_MS, photos: 2, appOpen: false });
  });

  test('notes each job', () => {
    beginRun('gallery-deep');
    noteJob('documents');
    expect(readIndexingJson<OpenRun>('run')).toMatchObject({ job: 'documents' });
    beginRun('backfill'); // already open: just the job
    expect(readIndexingJson<OpenRun>('run')).toMatchObject({ started: T0, job: 'backfill' });
  });

  test('ends with how it ended and what it read, kept among the last runs', () => {
    beginRun('gallery-deep');
    readPhoto(1);
    jest.advanceTimersByTime(5_000);

    const record = endRun('paused');

    expect(record).toEqual({
      started: T0, lastBeat: T0 + 5_000, ended: T0 + 5_000, how: 'paused', job: 'gallery-deep',
      photos: 1, papers: 0, appOpen: true,
    });
    expect(lastRuns()).toEqual([record]);
    expect(readIndexingJson('run')).toBeNull();
    expect(isRunOpen()).toBe(false);
    // No more beats once it ended.
    jest.advanceTimersByTime(BEAT_EVERY_MS * 3);
    expect(readIndexingJson('run')).toBeNull();
  });

  test('a run that read nothing and simply finished is not kept', () => {
    beginRun('rekey');
    endRun('finished');
    expect(lastRuns()).toEqual([]);
  });

  test("Android's daily limit is noted on the run", () => {
    beginRun('gallery-deep');
    noteTimeout();
    expect(readIndexingJson<OpenRun>('run')).toMatchObject({ timedOut: true });
    expect(endRun('finished')).toMatchObject({ timedOut: true });
    expect(lastRuns()).toHaveLength(1); // kept although nothing was read
  });

  test('without a run, a timeout or an end does nothing', () => {
    noteTimeout();
    expect(endRun('finished')).toBeNull();
    expect(readIndexingJson('run')).toBeNull();
  });

  test(`keeps the last ${RUNS_KEPT} runs, oldest first`, () => {
    for (let i = 0; i < RUNS_KEPT + 5; i++) {
      beginRun(`job-${i}`);
      endRun('paused');
    }
    const runs = lastRuns();
    expect(runs).toHaveLength(RUNS_KEPT);
    expect(runs[0].job).toBe('job-5');
    expect(runs[RUNS_KEPT - 1].job).toBe(`job-${RUNS_KEPT + 4}`);
  });
});

describe('a run an earlier process left open', () => {
  const left: OpenRun = {
    started: T0 - 3_600_000, at: T0 - 60_000, job: 'gallery-deep', photosAtStart: 10, papersAtStart: 1,
    photos: 412, papers: 3, pid: 77, appOpen: false,
  };

  test('is found until this process begins its own', () => {
    writeIndexingJson('run', left);
    expect(leftOpenRun()).toEqual(left);
    beginRun('gallery-deep');
    expect(leftOpenRun()).toBeNull();
  });

  test("is closed with how the process ended and Android's time", () => {
    writeIndexingJson('run', left);

    const record = closeLeftOpenRun('killed', 'low-memory', T0 - 30_000);

    expect(record).toEqual({
      started: left.started, lastBeat: left.at, ended: T0 - 30_000, how: 'killed', reason: 'low-memory',
      job: 'gallery-deep', photos: 402, papers: 2, appOpen: false,
    });
    expect(lastRuns()).toEqual([record]);
    expect(readIndexingJson('run')).toBeNull();
    expect(closeLeftOpenRun('killed', null, null)).toBeNull(); // only once
  });

  test('without a time from Android it ended at its last beat', () => {
    writeIndexingJson('run', left);
    expect(closeLeftOpenRun('unknown', null, null)).toMatchObject({ ended: left.at, how: 'unknown' });
    expect(lastRuns()[0]).not.toHaveProperty('reason');
  });

  test('keeps what Android said about the process: how visible it was, and its words (short)', () => {
    writeIndexingJson('run', left);
    const record = closeLeftOpenRun('killed', 'other', T0 - 30_000, { importance: 125, description: `OneKeyClean ${'x'.repeat(300)}` });
    expect(record).toMatchObject({ how: 'killed', reason: 'other', importance: 125 });
    expect(record?.description).toHaveLength(160);
    expect(lastRuns()[0]).toEqual(record);

    writeIndexingJson('run', left);
    expect(closeLeftOpenRun('killed', 'other', T0, { importance: null, description: null })).not.toHaveProperty('importance');
    expect(lastRuns()[1]).not.toHaveProperty('description');
  });

  test('tells whoever listens about each run it closes (the kill check looks again)', () => {
    const heard: unknown[] = [];
    const stop = onRunClosed(record => heard.push(record));
    const broken = onRunClosed(() => {
      throw new Error('listener broke');
    });
    jest.spyOn(AppLogger, 'warn').mockImplementation(() => {});

    writeIndexingJson('run', left);
    const record = closeLeftOpenRun('killed', 'signaled', T0, { importance: 125, description: null });
    expect(heard).toEqual([record]);
    expect(AppLogger.warn).toHaveBeenCalledWith('RunLog', 'Could not tell about the closed run', expect.any(Error));

    expect(closeLeftOpenRun('killed', null, null)).toBeNull(); // nothing left open: nobody hears
    stop();
    broken();
    writeIndexingJson('run', left);
    closeLeftOpenRun('killed', 'other', T0, null);
    expect(heard).toHaveLength(1);
  });
});

test('the run log never gets in the way of indexing', () => {
  const warn = jest.spyOn(AppLogger, 'warn').mockImplementation(() => {});
  jest.spyOn(FileState, 'getReadyCounts').mockImplementation(() => {
    throw new Error('disk I/O error');
  });

  expect(() => beginRun('gallery-deep')).not.toThrow();
  expect(() => endRun('finished')).not.toThrow();
  expect(warn).toHaveBeenCalled();
});

/**
 * PhoneStops: which ends of an indexing run were the phone stopping
 * Pinpointer while it worked, and when Home offers the keep-working card.
 * The run log is read from the real database modules on the in-memory
 * op-sqlite mock; the answer is kept in the in-memory AsyncStorage mock.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { getDb, setupDatabase } from '../../database/connection';
import { writeIndexingJson } from '../../database/indexingState';
import {
  KEEP_WORKING_KEY,
  STOPS_FOR_CARD,
  WORKING_IMPORTANCE,
  answerKeepWorking,
  checkKeepWorking,
  isPhoneStop,
  phoneStopsSince,
  shouldOfferKeepWorking,
  type KeepWorkingAnswer,
} from '../PhoneStops';
import type { RunRecord } from '../RunLog';
import { AppLogger } from '../../utils/AppLogger';

const T0 = new Date('2026-12-06T10:00:00Z').getTime();
const HOUR = 3_600_000;
const BUILD = 'Redmi/spes_global/spes:13/TKQ1.221114.001/V816.0.5.0.TGCMIXM:user/release-keys';
const NEW_BUILD = 'Redmi/spes_global/spes:14/UKQ1.231003.002/OS1.0.3.0.UGCMIXM:user/release-keys';

/** A run that ended at `ended`; killed from outside by default, with a foreground service going. */
const run = (over: Partial<RunRecord> = {}): RunRecord => ({
  started: T0 - 2 * HOUR, lastBeat: T0 - HOUR, ended: T0 - HOUR, how: 'killed', reason: 'other',
  job: 'gallery-deep', photos: 120, papers: 0, appOpen: false, importance: 125, ...over,
});

const setPlatform = (os: string, version: number, fingerprint: string | null = BUILD) => {
  Object.defineProperty(Platform, 'OS', { value: os, configurable: true, writable: true });
  Object.defineProperty(Platform, 'Version', { value: version, configurable: true, writable: true });
  Object.defineProperty(Platform, 'constants', {
    value: { ...(fingerprint ? { Fingerprint: fingerprint } : {}), Brand: 'Redmi', Manufacturer: 'Xiaomi' },
    configurable: true,
    writable: true,
  });
};

const storage = AsyncStorage as unknown as { __reset: () => void; getItem: jest.Mock; setItem: jest.Mock };
const kept = async (): Promise<KeepWorkingAnswer | null> => {
  const raw = await AsyncStorage.getItem(KEEP_WORKING_KEY);
  return raw ? JSON.parse(raw) : null;
};

describe('a phone stop', () => {
  test.each([
    ['other: a cleaner or the phone maker, with the notification up (Xiaomi "OneKeyClean")', run({ description: 'OneKeyClean' }), true],
    ['other while on screen', run({ importance: 100 }), true],
    ['other while perceptible', run({ importance: WORKING_IMPORTANCE }), true],
    ['signaled: killed by a signal', run({ reason: 'signaled' }), true],
    ['unknown, from Android 11 on', run({ reason: 'unknown' }), true],
    ['excessive resource use', run({ reason: 'excessive-resource-usage' }), true],
    ['frozen and stopped', run({ reason: 'freezer' }), true],
    ['a clean-up recorded as a force stop (Xiaomi)', run({ reason: 'user-requested', description: '[FORCE STOP] stop com.pinpointer.app due to SwipeUpClean' }), true],
    ['an automatic kill recorded as a force stop', run({ reason: 'user-requested', description: 'stop com.pinpointer.app due to AutoPowerKill' }), true],
  ])('counts: %s', (_what, record, expected) => {
    expect(isPhoneStop(record, 33)).toBe(expected);
  });

  test.each([
    ["Android trimming apps in the background ('other' while cached)", run({ importance: 400 })],
    ['a stop without how visible the app was', run({ importance: undefined })],
    ['memory running out', run({ reason: 'low-memory' })],
    ['Force stop in app info', run({ reason: 'user-requested', description: '[FORCE STOP] stop com.pinpointer.app due to from pid 2215' })],
    ['a force stop with no words', run({ reason: 'user-requested', description: undefined })],
    ['the person stopping the user', run({ reason: 'user-stopped' })],
    ['an update', run({ reason: 'package-updated' })],
    ['an update before Android 14', run({ reason: 'package-state-change' })],
    ['a permission change', run({ reason: 'permission-change' })],
    ['a crash', run({ how: 'crashed', reason: 'crash' })],
    ['a native crash', run({ how: 'crashed', reason: 'crash-native' })],
    ['not responding', run({ how: 'crashed', reason: 'anr' })],
    ["after Android's daily limit", run({ timedOut: true })],
    ['a phone restart', run({ how: 'phone-restarted', reason: undefined })],
    ['only the JS starting again', run({ how: 'restarted', reason: undefined })],
    ['a run that finished', run({ how: 'finished', reason: undefined })],
    ['a run the person paused', run({ how: 'paused', reason: undefined })],
  ])('does not count: %s', (_what, record) => {
    expect(isPhoneStop(record, 33)).toBe(false);
  });

  test('Android 10 and older keep no record: a stop with the app closed counts, one with it open does not', () => {
    const noRecord = run({ how: 'unknown', reason: undefined, importance: undefined });
    expect(isPhoneStop(noRecord, 29)).toBe(true);
    expect(isPhoneStop({ ...noRecord, appOpen: true }, 29)).toBe(false);
    expect(isPhoneStop({ ...noRecord, timedOut: true }, 29)).toBe(false);
    // Android 11+ keeps one: no record there is not the phone's doing.
    expect(isPhoneStop(noRecord, 30)).toBe(false);
  });

  test('counts only stops after a time', () => {
    const runs = [run({ ended: T0 - 3 * HOUR }), run({ ended: T0 - HOUR, reason: 'low-memory' }), run({ ended: T0 })];
    expect(phoneStopsSince(runs, 33, 0)).toHaveLength(2);
    expect(phoneStopsSince(runs, 33, T0 - 2 * HOUR)).toEqual([runs[2]]);
  });
});

describe('when Home offers the card', () => {
  const twice = [run({ ended: T0 - 3 * HOUR }), run({ ended: T0 - HOUR })];

  test(`after ${STOPS_FOR_CARD} phone stops, not one`, () => {
    expect(STOPS_FOR_CARD).toBe(2);
    expect(shouldOfferKeepWorking(twice.slice(0, 1), 33, null, BUILD)).toBe(false);
    expect(shouldOfferKeepWorking(twice, 33, null, BUILD)).toBe(true);
    expect(shouldOfferKeepWorking([run({ reason: 'low-memory' }), run({ reason: 'low-memory' })], 33, null, BUILD)).toBe(false);
  });

  test('once answered, never again on the same software, however often the phone stops it', () => {
    const answer = { at: T0 - 10 * HOUR, build: BUILD };
    const many = [...twice, run({ ended: T0 }), run({ ended: T0 + HOUR })];
    expect(shouldOfferKeepWorking(many, 33, answer, BUILD)).toBe(false);
  });

  test("once more after the phone's software changed, counting only stops since the answer", () => {
    const answer = { at: T0 - 2 * HOUR, build: BUILD };
    expect(shouldOfferKeepWorking(twice, 33, answer, NEW_BUILD)).toBe(false); // only one since
    expect(shouldOfferKeepWorking([...twice, run({ ended: T0 })], 33, answer, NEW_BUILD)).toBe(true);
    // Answered again: never more.
    expect(shouldOfferKeepWorking([...twice, run({ ended: T0 })], 33, { ...answer, cameBack: true }, NEW_BUILD)).toBe(false);
  });

  test('without knowing the software, an answer holds', () => {
    const many = [...twice, run({ ended: T0 }), run({ ended: T0 + HOUR })];
    expect(shouldOfferKeepWorking(many, 33, { at: T0 - 10 * HOUR, build: BUILD }, null)).toBe(false);
    expect(shouldOfferKeepWorking(many, 33, { at: T0 - 10 * HOUR, build: null }, NEW_BUILD)).toBe(false);
  });
});

describe('the card on this phone', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: T0 });
    jest.spyOn(AppLogger, 'info').mockImplementation(() => {});
    jest.spyOn(AppLogger, 'warn').mockImplementation(() => {});
    (getDb() as unknown as { __reset: () => void }).__reset();
    setupDatabase();
    storage.__reset();
    setPlatform('android', 33);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  const phoneStopped = (...ended: number[]) =>
    writeIndexingJson('runs', ended.map(at => run({ ended: at, description: 'OneKeyClean' })));

  test('is offered after two stops, logged with what Android said, and stays away once answered', async () => {
    phoneStopped(T0 - 3 * HOUR);
    expect(await checkKeepWorking()).toBe(false);

    phoneStopped(T0 - 3 * HOUR, T0 - HOUR);
    expect(await checkKeepWorking()).toBe(true);
    expect(AppLogger.info).toHaveBeenCalledWith('PhoneStops', expect.stringContaining('other "OneKeyClean", other "OneKeyClean"'));

    await answerKeepWorking();
    expect(await kept()).toEqual({ at: T0, build: BUILD });
    phoneStopped(T0 - 3 * HOUR, T0 - HOUR, T0 + HOUR, T0 + 2 * HOUR);
    expect(await checkKeepWorking()).toBe(false);
  });

  test('comes back once after a system update, then never more', async () => {
    await answerKeepWorking();
    jest.setSystemTime(T0 + 24 * HOUR);
    setPlatform('android', 34, NEW_BUILD);
    phoneStopped(T0 + 2 * HOUR);
    expect(await checkKeepWorking()).toBe(false);
    phoneStopped(T0 + 2 * HOUR, T0 + 3 * HOUR);
    expect(await checkKeepWorking()).toBe(true);

    await answerKeepWorking();
    expect(await kept()).toEqual({ at: T0 + 24 * HOUR, build: NEW_BUILD, cameBack: true });
    setPlatform('android', 35, `${NEW_BUILD}.2`);
    phoneStopped(T0 + 30 * HOUR, T0 + 31 * HOUR);
    expect(await checkKeepWorking()).toBe(false);
  });

  test('answering twice on the same software is not its one more time', async () => {
    await answerKeepWorking();
    await answerKeepWorking();
    expect(await kept()).toEqual({ at: T0, build: BUILD });
  });

  test('only on Android', async () => {
    phoneStopped(T0 - 3 * HOUR, T0 - HOUR);
    setPlatform('ios', 17);
    expect(await checkKeepWorking()).toBe(false);
  });

  test('a stored answer it cannot read counts as none; failures are logged, never thrown', async () => {
    phoneStopped(T0 - 3 * HOUR, T0 - HOUR);
    await AsyncStorage.setItem(KEEP_WORKING_KEY, '{not json');
    expect(await checkKeepWorking()).toBe(true);

    storage.getItem.mockRejectedValueOnce(new Error('storage gone'));
    expect(await checkKeepWorking()).toBe(true);
    storage.setItem.mockRejectedValueOnce(new Error('storage full'));
    await expect(answerKeepWorking()).resolves.toBeUndefined();
    expect(AppLogger.warn).toHaveBeenCalledWith('PhoneStops', expect.any(String), expect.any(Error));
  });
});

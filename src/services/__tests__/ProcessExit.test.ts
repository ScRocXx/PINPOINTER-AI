import { NativeModules } from 'react-native';
import { EXIT_REASONS, __resetProcessExit, currentPid, howProcessEnded } from '../ProcessExit';
import { AppLogger } from '../../utils/AppLogger';

const scheduler = NativeModules.IndexingScheduler as { processId: jest.Mock; howProcessEnded: jest.Mock };

beforeEach(() => {
  jest.clearAllMocks();
  __resetProcessExit();
  jest.spyOn(AppLogger, 'warn').mockImplementation(() => {});
});

afterEach(() => jest.restoreAllMocks());

describe('currentPid', () => {
  test('asks Android once: a process keeps its id', () => {
    expect(currentPid()).toBe(4242);
    expect(currentPid()).toBe(4242);
    expect(scheduler.processId).toHaveBeenCalledTimes(1);
  });

  test('null without the native method, or when it fails', () => {
    const saved = scheduler.processId;
    (scheduler as { processId?: unknown }).processId = undefined;
    expect(currentPid()).toBeNull();
    scheduler.processId = saved;

    __resetProcessExit();
    scheduler.processId.mockImplementationOnce(() => {
      throw new Error('no');
    });
    expect(currentPid()).toBeNull();
  });
});

describe('howProcessEnded', () => {
  test("passes on Android's record for that process", async () => {
    scheduler.howProcessEnded.mockResolvedValueOnce({
      bootedAt: 1000, reason: 'crash-native', at: 5000, status: 11, importance: 125, description: 'SIGSEGV',
    });

    await expect(howProcessEnded(77)).resolves.toEqual({
      bootedAt: 1000, reason: 'crash-native', at: 5000, importance: 125, description: 'SIGSEGV',
    });
    expect(scheduler.howProcessEnded).toHaveBeenCalledWith(77);
  });

  test('no record: the reason and time stay null', async () => {
    await expect(howProcessEnded(77)).resolves.toEqual({
      bootedAt: 0, reason: null, at: null, importance: null, description: null,
    });
  });

  test('a reason from a newer Android reads as unknown', async () => {
    scheduler.howProcessEnded.mockResolvedValueOnce({ bootedAt: 1, reason: 'something-new', at: 2 });
    await expect(howProcessEnded(77)).resolves.toMatchObject({ reason: 'unknown', at: 2 });
  });

  test('a failing native call is logged and reads as no record at all', async () => {
    scheduler.howProcessEnded.mockRejectedValueOnce(new Error('binder died'));
    await expect(howProcessEnded(77)).resolves.toBeNull();
    expect(AppLogger.warn).toHaveBeenCalled();
  });

  test('every name is known once', () => {
    expect(new Set(EXIT_REASONS).size).toBe(EXIT_REASONS.length);
  });
});

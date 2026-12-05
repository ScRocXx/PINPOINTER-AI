/**
 * ModelMemory: the photo readers and CLIP's image model take turns in memory,
 * indexing lets go of both while the voice model is loaded, and Android's
 * low-memory warnings free them and make indexing wait a little.
 */
import { DeviceEventEmitter, NativeModules } from 'react-native';

jest.mock('../../utils/AppLogger', () => ({
    AppLogger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import {
    LOW_MEMORY_PAUSE_MS,
    MEMORY_LOW_EVENT,
    RELEASE_WAIT_MS,
    __resetModelMemory,
    claimModels,
    freeIndexingModels,
    holdForSpeech,
    isIndexingWaiting,
    isMemoryFree,
    noteMemoryLow,
    onIndexingWaiting,
    onMemoryLow,
    waitForMemory,
    watchMemoryWarnings,
} from '../ModelMemory';
import { AppLogger } from '../../utils/AppLogger';

const modules = NativeModules as Record<string, unknown>;
const unloadVision = NativeModules.MobileCLIPModule.unloadVision as jest.Mock;
const release = jest.fn();

beforeEach(() => {
    jest.useFakeTimers();
    __resetModelMemory();
    release.mockReset().mockResolvedValue(true);
    unloadVision.mockReset().mockResolvedValue(true);
    modules.PhotoReader = { release };
    (AppLogger.warn as jest.Mock).mockClear();
});

afterEach(() => {
    __resetModelMemory();
    delete modules.PhotoReader;
    jest.useRealTimers();
});

/** A promise this test resolves by hand. */
const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(r => {
        resolve = r;
    });
    return { promise, resolve };
};

describe('claimModels: the readers and the image model take turns', () => {
    it('the first claim frees nothing', async () => {
        await claimModels('reader');
        expect(release).not.toHaveBeenCalled();
        expect(unloadVision).not.toHaveBeenCalled();
    });

    it('claiming the other group frees the first, once a swap', async () => {
        await claimModels('reader');
        await claimModels('clip');
        expect(release).toHaveBeenCalledTimes(1);
        expect(unloadVision).not.toHaveBeenCalled();

        await claimModels('clip'); // already claimed: nothing to free
        expect(release).toHaveBeenCalledTimes(1);

        await claimModels('reader');
        expect(unloadVision).toHaveBeenCalledTimes(1);
    });

    it('a claim returns only once the other group is freed', async () => {
        const freeing = deferred<boolean>();
        release.mockReturnValueOnce(freeing.promise);
        await claimModels('reader');
        let claimed = false;
        const claim = claimModels('clip').then(() => {
            claimed = true;
        });
        await Promise.resolve();
        await Promise.resolve();
        expect(claimed).toBe(false);

        freeing.resolve(true);
        await claim;
        expect(claimed).toBe(true);
    });

    it('a claim of the same group waits for a free still running, so nothing loads beside it', async () => {
        const freeing = deferred<boolean>();
        release.mockReturnValueOnce(freeing.promise);
        await claimModels('reader');
        const first = claimModels('clip');
        let second = false;
        claimModels('clip').then(() => {
            second = true;
        });
        await Promise.resolve();
        await Promise.resolve();
        expect(second).toBe(false);

        freeing.resolve(true);
        await first;
        await Promise.resolve();
        expect(second).toBe(true);
    });

    it('a free that fails, or a native module that is missing, never blocks the next claim', async () => {
        release.mockRejectedValueOnce(new Error('busy'));
        await claimModels('reader');
        await expect(claimModels('clip')).resolves.toBeUndefined();
        expect(AppLogger.warn).toHaveBeenCalledWith('ModelMemory', 'Could not free the reader models', expect.any(Error));

        delete modules.PhotoReader; // an older app build
        await claimModels('reader');
        await expect(claimModels('clip')).resolves.toBeUndefined();
    });
});

describe('freeIndexingModels', () => {
    it('frees both groups; the next claim loads its group without freeing anything more', async () => {
        await claimModels('reader');
        await freeIndexingModels();
        expect(release).toHaveBeenCalledTimes(1);
        expect(unloadVision).toHaveBeenCalledTimes(1);

        await claimModels('clip');
        expect(release).toHaveBeenCalledTimes(1);
        expect(unloadVision).toHaveBeenCalledTimes(1);
    });
});

describe('holdForSpeech: indexing lets go while the voice model is loaded', () => {
    it('frees both groups and makes indexing wait until the voice model is freed', async () => {
        await claimModels('reader');
        expect(isMemoryFree()).toBe(true);

        await holdForSpeech(true);
        expect(release).toHaveBeenCalledTimes(1);
        expect(unloadVision).toHaveBeenCalledTimes(1);
        expect(isMemoryFree()).toBe(false);

        await holdForSpeech(true); // already held: nothing happens again
        expect(release).toHaveBeenCalledTimes(1);

        await holdForSpeech(false);
        expect(isMemoryFree()).toBe(true);
    });

    it(`voice search waits at most ${RELEASE_WAIT_MS} ms for indexing to let go`, async () => {
        release.mockReturnValue(new Promise(() => undefined)); // a reader that never finishes
        let held = false;
        holdForSpeech(true).then(() => {
            held = true;
        });
        await jest.advanceTimersByTimeAsync(RELEASE_WAIT_MS - 100);
        expect(held).toBe(false);
        await jest.advanceTimersByTimeAsync(100);
        expect(held).toBe(true);
    });
});

describe('noteMemoryLow: Android says memory is low', () => {
    it('frees the models, tells the other services, and indexing waits LOW_MEMORY_PAUSE_MS', async () => {
        const low = jest.fn();
        onMemoryLow(low);
        await claimModels('clip');

        noteMemoryLow('test');
        await Promise.resolve();
        await Promise.resolve();

        expect(unloadVision).toHaveBeenCalledTimes(1);
        expect(release).toHaveBeenCalledTimes(1);
        expect(low).toHaveBeenCalledTimes(1);
        expect(isMemoryFree()).toBe(false);

        jest.advanceTimersByTime(LOW_MEMORY_PAUSE_MS - 1);
        expect(isMemoryFree()).toBe(false);
        jest.advanceTimersByTime(1);
        expect(isMemoryFree()).toBe(true);
    });

    it('another warning during the wait only makes it longer', async () => {
        const low = jest.fn();
        onMemoryLow(low);
        noteMemoryLow('first');
        jest.advanceTimersByTime(LOW_MEMORY_PAUSE_MS / 2);
        noteMemoryLow('second');

        expect(low).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(LOW_MEMORY_PAUSE_MS / 2);
        expect(isMemoryFree()).toBe(false);
        jest.advanceTimersByTime(LOW_MEMORY_PAUSE_MS / 2);
        expect(isMemoryFree()).toBe(true);
    });

    it('a listener that throws does not stop the others, and one that unsubscribed is not called', () => {
        const bad = jest.fn(() => {
            throw new Error('oops');
        });
        const good = jest.fn();
        const gone = jest.fn();
        onMemoryLow(bad);
        onMemoryLow(good);
        onMemoryLow(gone)();

        noteMemoryLow('test');

        expect(good).toHaveBeenCalledTimes(1);
        expect(gone).not.toHaveBeenCalled();
        expect(AppLogger.warn).toHaveBeenCalledWith('ModelMemory', 'Memory-low listener failed', expect.any(Error));
    });
});

describe('waitForMemory', () => {
    it('returns at once when the memory is free', async () => {
        await expect(waitForMemory()).resolves.toBe(0);
        expect(isIndexingWaiting()).toBe(false);
    });

    it('waits while the voice model is loaded, and tells SpeechModel indexing is waiting', async () => {
        const waiting = jest.fn();
        onIndexingWaiting(waiting);
        await holdForSpeech(true);

        let waited = -1;
        waitForMemory().then(ms => {
            waited = ms;
        });
        await jest.advanceTimersByTimeAsync(5_000);
        expect(waited).toBe(-1);
        expect(isIndexingWaiting()).toBe(true);
        expect(waiting).toHaveBeenCalledTimes(1);

        await holdForSpeech(false);
        await jest.advanceTimersByTimeAsync(1_000);
        expect(waited).toBeGreaterThanOrEqual(5_000);
        expect(isIndexingWaiting()).toBe(false);
    });

    it('waits out a low-memory pause', async () => {
        noteMemoryLow('test');
        let done = false;
        waitForMemory().then(() => {
            done = true;
        });
        await jest.advanceTimersByTimeAsync(LOW_MEMORY_PAUSE_MS - 1_000);
        expect(done).toBe(false);
        await jest.advanceTimersByTimeAsync(1_000);
        expect(done).toBe(true);
    });

    it('stops waiting when the job is stopped', async () => {
        await holdForSpeech(true);
        let stopped = false;
        let done = false;
        waitForMemory(() => stopped).then(() => {
            done = true;
        });
        await jest.advanceTimersByTimeAsync(2_000);
        expect(done).toBe(false);
        stopped = true;
        await jest.advanceTimersByTimeAsync(1_000);
        expect(done).toBe(true);
        expect(isMemoryFree()).toBe(false); // the voice model is still loaded
    });

    it('a stopped job does not wait at all', async () => {
        await holdForSpeech(true);
        await expect(waitForMemory(() => true)).resolves.toBe(0);
    });
});

describe('watchMemoryWarnings', () => {
    it("turns Android's onTrimMemory warning into a pause, and listens only once", () => {
        watchMemoryWarnings();
        watchMemoryWarnings(); // the app's start and the charging-time job both call it
        expect(DeviceEventEmitter.listenerCount(MEMORY_LOW_EVENT)).toBe(1);

        DeviceEventEmitter.emit(MEMORY_LOW_EVENT, { level: 15 });

        expect(isMemoryFree()).toBe(false);
        expect(AppLogger.warn).toHaveBeenCalledWith('ModelMemory', expect.stringContaining('Android trim level 15'));
    });

    it('stops listening on reset', () => {
        watchMemoryWarnings();
        __resetModelMemory();
        expect(DeviceEventEmitter.listenerCount(MEMORY_LOW_EVENT)).toBe(0);
    });
});

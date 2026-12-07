/**
 * ModelMemory: the photo readers (Latin, Devanagari, labels) and CLIP's image
 * model take turns in memory, one at a time, indexing lets go of them while
 * the voice model is loaded, and Android's low-memory warnings free them and
 * make indexing wait a little.
 */
import { DeviceEventEmitter, NativeModules } from 'react-native';

jest.mock('../../utils/AppLogger', () => ({
    AppLogger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import {
    LOW_MEMORY_PAUSE_MS,
    MEMORY_LOW_EVENT,
    READERS,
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

describe('claimModels: one model at a time', () => {
    it('the first claim frees nothing', async () => {
        await claimModels('latin');
        expect(release).not.toHaveBeenCalled();
        expect(unloadVision).not.toHaveBeenCalled();
    });

    it('each claim frees the model before it, once a swap', async () => {
        await claimModels('latin');
        await claimModels('devanagari');
        expect(release).toHaveBeenLastCalledWith(['latin']);

        await claimModels('devanagari'); // already claimed: nothing to free
        expect(release).toHaveBeenCalledTimes(1);

        await claimModels('labels');
        expect(release).toHaveBeenLastCalledWith(['devanagari']);
        await claimModels('clip');
        expect(release).toHaveBeenLastCalledWith(['labels']);
        expect(unloadVision).not.toHaveBeenCalled();

        await claimModels('latin');
        expect(unloadVision).toHaveBeenCalledTimes(1);
        expect(release).toHaveBeenCalledTimes(3);
    });

    it('several models claimed together (a photo read every way) free only the rest', async () => {
        await claimModels('clip');
        await claimModels(READERS);
        expect(unloadVision).toHaveBeenCalledTimes(1);
        expect(release).not.toHaveBeenCalled();

        await claimModels(['devanagari', 'labels', 'latin']); // the same models in another order
        expect(release).not.toHaveBeenCalled();

        await claimModels('latin'); // a round's Latin pass after Scan read a photo every way
        expect(release).toHaveBeenCalledWith(['devanagari', 'labels']);
        expect(unloadVision).toHaveBeenCalledTimes(1);
    });

    it('a claim returns only once the model before it is freed', async () => {
        const freeing = deferred<boolean>();
        release.mockReturnValueOnce(freeing.promise);
        await claimModels('latin');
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

    it('a claim of the same model waits for a free still running, so nothing loads beside it', async () => {
        const freeing = deferred<boolean>();
        release.mockReturnValueOnce(freeing.promise);
        await claimModels('latin');
        const first = claimModels('devanagari');
        let second = false;
        claimModels('devanagari').then(() => {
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
        await claimModels('latin');
        await expect(claimModels('clip')).resolves.toBeUndefined();
        expect(AppLogger.warn).toHaveBeenCalledWith('ModelMemory', 'Could not free the latin reader', expect.any(Error));

        unloadVision.mockRejectedValueOnce(new Error('busy'));
        await expect(claimModels('labels')).resolves.toBeUndefined();
        expect(AppLogger.warn).toHaveBeenCalledWith('ModelMemory', 'Could not free the image model', expect.any(Error));

        delete modules.PhotoReader; // an older app build
        await expect(claimModels('clip')).resolves.toBeUndefined();
    });
});

describe('freeIndexingModels', () => {
    it('frees every reader and the image model; the next claim loads its model without freeing anything more', async () => {
        await claimModels('latin');
        await freeIndexingModels();
        expect(release).toHaveBeenCalledTimes(1);
        expect(release).toHaveBeenCalledWith(READERS);
        expect(unloadVision).toHaveBeenCalledTimes(1);

        await claimModels('clip');
        expect(release).toHaveBeenCalledTimes(1);
        expect(unloadVision).toHaveBeenCalledTimes(1);
    });
});

describe('holdForSpeech: indexing lets go while the voice model is loaded', () => {
    it('frees every model and makes indexing wait until the voice model is freed', async () => {
        await claimModels('latin');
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

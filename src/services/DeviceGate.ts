/**
 * DeviceGate — indexing takes a break on a hot or nearly flat phone.
 *
 * The phone bench ran a 7,800-photo gallery on a laptop's USB port: after
 * about two hours of OCR and CLIP the battery reached 43.5 °C (and 44.4 °C
 * after), and overnight the battery went from 88% to 2% because the slow
 * charger couldn't keep up. Elderly users' phones are smaller and older.
 *
 * Indexing loops call `if (!isDeviceOk()) await waitForDeviceOk(...)` before
 * each file, next to InteractionGate. The state is read from native
 * (IndexingScheduler.getDeviceState) at most every REFRESH_MS, in the
 * background, so the usual case adds no await. Unknown readings never block.
 * The same reading carries Android's low-memory flag, passed on to
 * ModelMemory (which frees the models and makes indexing wait a little).
 */
import { NativeModules } from 'react-native';
import { AppLogger } from '../utils/AppLogger';
import { noteMemoryLow } from './ModelMemory';

export interface DeviceState {
    /** 0–100, or -1 when unknown. */
    batteryPct: number;
    charging: boolean;
    /** Battery temperature in °C, or -1 when unknown. */
    temperatureC: number;
    /** PowerManager thermal status (0 none … 6 shutdown), -1 before Android 10. */
    thermalStatus: number;
    /**
     * Android's own "memory is low" flag (ActivityManager.MemoryInfo.lowMemory):
     * it is about to close apps. Indexing then frees its models and waits a
     * little (ModelMemory). Missing from older native builds.
     */
    lowMemory?: boolean;
    /** Memory the phone has free, in MB (-1 when unknown). For logs and the bench. */
    availMemMb?: number;
}

export type PauseReason = 'heat' | 'battery';

/** Pause at this battery temperature… */
export const HOT_C = 40;
/** …and go on below this one. */
export const COOL_C = 37;
/** PowerManager.THERMAL_STATUS_MODERATE. */
const THERMAL_MODERATE = 2;
/** Not charging and below this: pause. */
export const LOW_BATTERY_PCT = 20;
/** Read the state at most this often. */
export const REFRESH_MS = 30_000;

/** Why indexing should wait now, or null. `paused` is the reason it is already waiting for (hysteresis). */
export const deviceVerdict = (s: DeviceState, paused: PauseReason | null): PauseReason | null => {
    const hotLimit = paused === 'heat' ? COOL_C : HOT_C;
    if ((s.temperatureC > 0 && s.temperatureC >= hotLimit) || s.thermalStatus >= THERMAL_MODERATE) return 'heat';
    if (!s.charging && s.batteryPct >= 0 && s.batteryPct < LOW_BATTERY_PCT) return 'battery';
    return null;
};

let reason: PauseReason | null = null;
let readAt = Number.NEGATIVE_INFINITY;
let reading: Promise<void> | null = null;
const listeners = new Set<(reason: PauseReason | null) => void>();

/** Called when indexing starts or stops waiting for the phone (for the progress card). Returns unsubscribe. */
export const subscribeDevicePause = (listener: (reason: PauseReason | null) => void): (() => void) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};

/** Reads the state now and updates the verdict. A failed read keeps the last verdict (none at first). */
export const refreshDeviceState = (): Promise<void> => {
    if (reading) return reading;
    readAt = Date.now();
    reading = (async () => {
        try {
            const s = (await NativeModules.IndexingScheduler?.getDeviceState?.()) as DeviceState | undefined;
            if (!s) return;
            // Android is about to close apps: free the models and let indexing wait (ModelMemory).
            if (s.lowMemory) noteMemoryLow(`${s.availMemMb ?? '?'} MB free`);
            const next = deviceVerdict(s, reason);
            if (next !== reason) {
                AppLogger.info('DeviceGate', next ? `Indexing waits: ${next} (${s.temperatureC} °C, ${s.batteryPct}%)` : 'Indexing goes on');
                reason = next;
                listeners.forEach(l => l(next));
            }
        } catch (e) {
            AppLogger.warn('DeviceGate', 'Could not read the battery state', e);
        } finally {
            reading = null;
        }
    })();
    return reading;
};

/** True unless the phone is hot or nearly flat. Never awaits; refreshes in the background when stale. */
export const isDeviceOk = (): boolean => {
    if (Date.now() - readAt >= REFRESH_MS) refreshDeviceState().catch(() => undefined);
    return reason === null;
};

/** Why indexing is waiting right now (for the progress card), or null. */
export const devicePauseReason = (): PauseReason | null => reason;

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/**
 * Waits until the phone is cool and charged enough, re-reading every
 * `everyMs`, or until `isCancelled` says the job was stopped.
 */
export const waitForDeviceOk = async (
    isCancelled?: () => boolean,
    everyMs: number = REFRESH_MS,
): Promise<{ reason: PauseReason | null; waitedMs: number }> => {
    const started = Date.now();
    const why = reason;
    while (reason !== null && !isCancelled?.()) {
        await sleep(everyMs);
        await refreshDeviceState();
    }
    return { reason: why, waitedMs: Date.now() - started };
};

/** @internal Test helper. */
export const __resetDeviceGate = (): void => {
    listeners.clear();
    reason = null;
    readAt = Number.NEGATIVE_INFINITY;
    reading = null;
};

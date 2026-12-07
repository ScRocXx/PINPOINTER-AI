import { AppState, NativeModules } from 'react-native';
import {
    CLOSED_APP_MIN_BATTERY_PCT,
    COOL_C,
    HOT_C,
    LOW_BATTERY_PCT,
    WAIT_TEXT,
    __resetDeviceGate,
    deviceVerdict,
    devicePauseReason,
    isDeviceOk,
    refreshDeviceState,
    subscribeDevicePause,
    waitForDeviceOk,
    type DeviceState,
} from '../DeviceGate';
import { en } from '../../i18n/strings';
import { __resetModelMemory, isMemoryFree } from '../ModelMemory';

const state = (over: Partial<DeviceState> = {}): DeviceState => ({
    batteryPct: 80, charging: true, temperatureC: 33, thermalStatus: 0, ...over,
});

describe('deviceVerdict (phone bench: 43.5 °C after 2 h; 88% → 2% on a slow charger)', () => {
    it('lets indexing run on a cool, charged phone', () => {
        expect(deviceVerdict(state(), null)).toBeNull();
    });

    it('pauses at HOT_C and stays paused until COOL_C', () => {
        expect(deviceVerdict(state({ temperatureC: HOT_C }), null)).toBe('heat');
        expect(deviceVerdict(state({ temperatureC: HOT_C - 1 }), 'heat')).toBe('heat');
        expect(deviceVerdict(state({ temperatureC: COOL_C - 0.5 }), 'heat')).toBeNull();
    });

    it("pauses when Android says the phone is getting hot (moderate or worse)", () => {
        expect(deviceVerdict(state({ thermalStatus: 2 }), null)).toBe('heat');
        expect(deviceVerdict(state({ thermalStatus: 1 }), null)).toBeNull();
    });

    it('pauses on a low battery that is not charging, not on one that is', () => {
        expect(deviceVerdict(state({ batteryPct: LOW_BATTERY_PCT - 1, charging: false }), null)).toBe('battery');
        expect(deviceVerdict(state({ batteryPct: LOW_BATTERY_PCT - 1, charging: true }), null)).toBeNull();
    });

    it('unknown readings never block', () => {
        expect(deviceVerdict(state({ temperatureC: -1, thermalStatus: -1, batteryPct: -1 }), null)).toBeNull();
        expect(deviceVerdict(state({ batteryPct: -1, charging: false }), null, false)).toBeNull();
    });

    it('with the app closed, waits for the charger below half a battery', () => {
        const unplugged = (pct: number) => state({ batteryPct: pct, charging: false });
        expect(deviceVerdict(unplugged(CLOSED_APP_MIN_BATTERY_PCT - 1), null, false)).toBe('charger');
        expect(deviceVerdict(unplugged(CLOSED_APP_MIN_BATTERY_PCT), null, false)).toBeNull();
        // open, the 20% rule alone; plugged in, no rule
        expect(deviceVerdict(unplugged(CLOSED_APP_MIN_BATTERY_PCT - 1), null, true)).toBeNull();
        expect(deviceVerdict(state({ batteryPct: 30, charging: true }), 'charger', false)).toBeNull();
        // heat and a nearly flat battery come first
        expect(deviceVerdict(unplugged(LOW_BATTERY_PCT - 1), null, false)).toBe('battery');
        expect(deviceVerdict(state({ batteryPct: 30, charging: false, temperatureC: HOT_C }), null, false)).toBe('heat');
    });

    it('has words for every reason, in plain English', () => {
        expect(en[WAIT_TEXT.heat]).toMatch(/cool/);
        expect(en[WAIT_TEXT.battery]).toMatch(/charger/);
        expect(en[WAIT_TEXT.charger]).toMatch(/charger/);
    });
});

describe('isDeviceOk / waitForDeviceOk', () => {
    const native = NativeModules.IndexingScheduler as { getDeviceState: jest.Mock };

    beforeEach(() => {
        __resetDeviceGate();
        native.getDeviceState.mockReset();
    });

    it('is ok before anything was read, and when the native module is missing', async () => {
        expect(isDeviceOk()).toBe(true);
        native.getDeviceState.mockRejectedValue(new Error('no module'));
        await refreshDeviceState();
        expect(isDeviceOk()).toBe(true);
    });

    it('waits while hot and returns once cool', async () => {
        native.getDeviceState
            .mockResolvedValueOnce(state({ temperatureC: 44 }))
            .mockResolvedValueOnce(state({ temperatureC: 39 }))
            .mockResolvedValue(state({ temperatureC: 35 }));
        await refreshDeviceState();
        expect(isDeviceOk()).toBe(false);
        const waited = await waitForDeviceOk(undefined, 1);
        expect(waited.reason).toBe('heat');
        expect(isDeviceOk()).toBe(true);
        expect(native.getDeviceState).toHaveBeenCalledTimes(3);
    });

    it("passes Android's low-memory flag on, so indexing frees its models and waits (ModelMemory)", async () => {
        __resetModelMemory();
        native.getDeviceState.mockResolvedValue(state({ lowMemory: true, availMemMb: 180 }));
        await refreshDeviceState();
        expect(isMemoryFree()).toBe(false);
        expect(isDeviceOk()).toBe(true); // not a heat or battery pause: the progress card says nothing new

        __resetModelMemory();
        native.getDeviceState.mockResolvedValue(state({ lowMemory: false, availMemMb: 900 }));
        await refreshDeviceState();
        expect(isMemoryFree()).toBe(true);
        // an older native build without the flag changes nothing
        native.getDeviceState.mockResolvedValue(state());
        await refreshDeviceState();
        expect(isMemoryFree()).toBe(true);
    });

    it("reads whether the app is open: closed and at 45%, it waits; open again, it goes on at once", async () => {
        const app = AppState as unknown as { currentState: unknown };
        const before = app.currentState;
        try {
            native.getDeviceState.mockResolvedValue(state({ batteryPct: 45, charging: false }));
            app.currentState = 'background';
            await refreshDeviceState();
            expect(devicePauseReason()).toBe('charger');

            const waiting = waitForDeviceOk(undefined, 60_000);
            app.currentState = 'active';
            await refreshDeviceState(); // ForegroundIndexing re-reads when the app opens
            const waited = await waiting; // without waiting the minute out
            expect(waited.reason).toBe('charger');
            expect(isDeviceOk()).toBe(true);
        } finally {
            app.currentState = before;
        }
    });

    it('tells listeners when it starts and stops waiting', async () => {
        const heard: Array<string | null> = [];
        const off = subscribeDevicePause(r => heard.push(r));
        native.getDeviceState.mockResolvedValueOnce(state({ temperatureC: 44 })).mockResolvedValue(state());
        await refreshDeviceState();
        await refreshDeviceState();
        off();
        expect(heard).toEqual(['heat', null]);
    });

    it('stops waiting when the job is cancelled', async () => {
        native.getDeviceState.mockResolvedValue(state({ temperatureC: 45 }));
        await refreshDeviceState();
        const waited = await waitForDeviceOk(() => true, 1);
        expect(waited.reason).toBe('heat');
        expect(isDeviceOk()).toBe(false);
    });
});

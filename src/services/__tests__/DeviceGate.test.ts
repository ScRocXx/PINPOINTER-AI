import { NativeModules } from 'react-native';
import {
    COOL_C,
    HOT_C,
    LOW_BATTERY_PCT,
    __resetDeviceGate,
    deviceVerdict,
    isDeviceOk,
    refreshDeviceState,
    waitForDeviceOk,
    type DeviceState,
} from '../DeviceGate';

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

    it('stops waiting when the job is cancelled', async () => {
        native.getDeviceState.mockResolvedValue(state({ temperatureC: 45 }));
        await refreshDeviceState();
        const waited = await waitForDeviceOk(() => true, 1);
        expect(waited.reason).toBe('heat');
        expect(isDeviceOk()).toBe(false);
    });
});

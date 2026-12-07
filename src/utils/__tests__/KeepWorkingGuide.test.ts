/**
 * KeepWorkingGuide: which phone maker this is, the steps in its settings,
 * and the ways into Android's settings (IndexingForeground mock, Linking).
 */
import { Linking, NativeModules, Platform } from 'react-native';
import { en, hi } from '../../i18n';
import {
  batteryUnrestricted,
  keepWorkingSteps,
  openAppInfo,
  openBatteryList,
  phoneMaker,
  phoneMakerOf,
  type PhoneMaker,
} from '../KeepWorkingGuide';
import { AppLogger } from '../AppLogger';

const native = NativeModules.IndexingForeground as { batteryUnrestricted: jest.Mock; openBatteryList: jest.Mock };

const setPlatform = (os: string, constants: Record<string, unknown> = {}) => {
  Object.defineProperty(Platform, 'OS', { value: os, configurable: true, writable: true });
  Object.defineProperty(Platform, 'constants', { value: constants, configurable: true, writable: true });
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(AppLogger, 'warn').mockImplementation(() => {});
  jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
  setPlatform('android');
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('the phone maker', () => {
  test.each<[string, string, PhoneMaker]>([
    ['Redmi', 'Xiaomi', 'xiaomi'],
    ['POCO', 'Xiaomi', 'xiaomi'],
    ['Xiaomi', 'Xiaomi', 'xiaomi'],
    ['samsung', 'samsung', 'samsung'],
    ['OPPO', 'OPPO', 'oppo'],
    ['realme', 'realme', 'oppo'],
    ['OnePlus', 'OnePlus', 'oppo'],
    ['vivo', 'vivo', 'vivo'],
    ['iQOO', 'vivo', 'vivo'],
    ['HUAWEI', 'HUAWEI', 'huawei'],
    ['HONOR', 'HONOR', 'huawei'],
    ['TECNO', 'TECNO MOBILE LIMITED', 'transsion'],
    ['Infinix', 'INFINIX MOBILITY LIMITED', 'transsion'],
    ['Itel', 'ITEL MOBILE LIMITED', 'transsion'],
    ['google', 'Google', 'other'],
    ['motorola', 'motorola', 'other'],
    ['Lava', 'LAVA', 'other'],
  ])('%s (%s) → %s', (brand, manufacturer, maker) => {
    expect(phoneMakerOf(brand, manufacturer)).toBe(maker);
  });

  test("a brand alone, a maker alone, or neither; never a match inside another word", () => {
    expect(phoneMakerOf('Redmi', null)).toBe('xiaomi');
    expect(phoneMakerOf(null, 'Xiaomi')).toBe('xiaomi');
    expect(phoneMakerOf(undefined, undefined)).toBe('other');
    expect(phoneMakerOf('Satellite', 'Vivobook Ltd')).toBe('other');
  });

  test("reads Android's Build.BRAND and Build.MANUFACTURER", () => {
    setPlatform('android', { Brand: 'Redmi', Manufacturer: 'Xiaomi' });
    expect(phoneMaker()).toBe('xiaomi');
    setPlatform('android', {});
    expect(phoneMaker()).toBe('other');
  });
});

describe('the steps', () => {
  const makers: PhoneMaker[] = ['xiaomi', 'samsung', 'oppo', 'vivo', 'huawei', 'transsion', 'other'];

  test('start on Pinpointer’s own page, then two or three steps for that maker, in English and Hindi', () => {
    for (const maker of makers) {
      const steps = keepWorkingSteps(maker);
      expect(steps[0]).toBe('keep.step1');
      expect(steps.length).toBeGreaterThanOrEqual(3);
      expect(steps.length).toBeLessThanOrEqual(4);
      for (const key of steps) {
        expect(en[key]).toBeTruthy();
        expect(hi[key]).toBeTruthy();
      }
    }
  });

  test('Xiaomi: Autostart, no battery restrictions, and locked in the recent apps so clean-ups leave it', () => {
    expect(keepWorkingSteps('xiaomi').map(key => en[key])).toEqual([
      en['keep.step1'],
      'Turn on Autostart.',
      'Tap Battery saver and choose No restrictions.',
      'Then open your recent apps, hold Pinpointer and tap the lock.',
    ]);
  });

  test('the first step names the button the sheet shows', () => {
    expect(en['keep.step1']).toContain(en['keep.openSettings']);
    expect(hi['keep.step1']).toContain(hi['keep.openSettings']);
    expect(en['keep.batteryStep']).toContain(en['keep.batteryList']);
    expect(hi['keep.batteryStep']).toContain(hi['keep.batteryList']);
  });
});

describe('battery saving', () => {
  test("is Android's answer, or null when unknown", async () => {
    native.batteryUnrestricted.mockResolvedValueOnce(true);
    expect(await batteryUnrestricted()).toBe(true);
    native.batteryUnrestricted.mockResolvedValueOnce(false);
    expect(await batteryUnrestricted()).toBe(false);
    native.batteryUnrestricted.mockRejectedValueOnce(new Error('no power service'));
    expect(await batteryUnrestricted()).toBeNull();
    expect(AppLogger.warn).toHaveBeenCalled();
    setPlatform('ios');
    expect(await batteryUnrestricted()).toBeNull();
  });
});

describe('the ways into settings', () => {
  test("Open settings is Pinpointer's app info page", async () => {
    await openAppInfo();
    expect(Linking.openSettings).toHaveBeenCalledTimes(1);
  });

  test("the battery list is Android's; the app info page where a phone has none", async () => {
    await openBatteryList();
    expect(native.openBatteryList).toHaveBeenCalledTimes(1);
    expect(Linking.openSettings).not.toHaveBeenCalled();

    native.openBatteryList.mockResolvedValueOnce(false);
    await openBatteryList();
    expect(Linking.openSettings).toHaveBeenCalledTimes(1);

    native.openBatteryList.mockRejectedValueOnce(new Error('SecurityException'));
    await openBatteryList();
    expect(Linking.openSettings).toHaveBeenCalledTimes(2);
  });

  test('never throws', async () => {
    (Linking.openSettings as jest.Mock).mockRejectedValueOnce(new Error('no settings app'));
    await expect(openAppInfo()).resolves.toBeUndefined();
  });
});

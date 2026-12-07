/**
 * KeepWorkingGuide: which phone this is, the steps in its own settings that
 * let Pinpointer keep working after the person leaves the app, and the ways
 * into those settings (P25 plan step 5: Home's card, when the phone keeps
 * stopping Pinpointer (PhoneStops), and Settings → When you leave the app).
 *
 * "Open settings" opens Pinpointer's app info page: Android's own, on every
 * phone, and each phone maker's switches are on it or one tap away (Xiaomi's
 * Autostart and Battery saver, Samsung's and Vivo's Battery, Oppo's Battery
 * usage, Huawei's App launch). Links into a phone maker's own screens break
 * with their updates, so there are none. Every phone also gets Android's
 * battery list ("Don't optimize"): with battery saving on, Android 12+ won't
 * let indexing start again by itself (CarryOn.mayStartFromBackground).
 * Pinpointer never asks for REQUEST_IGNORE_BATTERY_OPTIMIZATIONS: the person
 * changes it in Android's own settings.
 *
 * The steps follow each maker's current settings (checked December 2026):
 * MIUI and HyperOS, One UI, ColorOS / realme UI / OxygenOS, Funtouch OS and
 * OriginOS, EMUI and MagicOS, HiOS / XOS / itel OS.
 */
import { Linking, NativeModules, Platform } from 'react-native';
import type { StringKey } from '../i18n';
import { AppLogger } from './AppLogger';

/** Phone makers with their own settings for apps in the background ('transsion': Tecno, Infinix, itel). */
export type PhoneMaker = 'xiaomi' | 'samsung' | 'oppo' | 'vivo' | 'huawei' | 'transsion' | 'other';

const MAKERS: ReadonlyArray<readonly [PhoneMaker, RegExp]> = [
    ['xiaomi', /\b(xiaomi|redmi|poco)\b/],
    ['samsung', /\bsamsung\b/],
    ['oppo', /\b(oppo|realme|oneplus)\b/],
    ['vivo', /\b(vivo|iqoo)\b/],
    ['huawei', /\b(huawei|honor)\b/],
    ['transsion', /\b(tecno|infinix|itel)\b/],
];

/** The phone maker from Android's brand and manufacturer names. Pure. */
export const phoneMakerOf = (brand?: string | null, manufacturer?: string | null): PhoneMaker => {
    const names = `${brand ?? ''} ${manufacturer ?? ''}`.toLowerCase();
    return MAKERS.find(([, pattern]) => pattern.test(names))?.[0] ?? 'other';
};

/** This phone's maker (Android's Build.BRAND and Build.MANUFACTURER). */
export const phoneMaker = (): PhoneMaker => {
    const constants = Platform.constants as { Brand?: unknown; Manufacturer?: unknown } | undefined;
    const name = (value: unknown) => (typeof value === 'string' ? value : null);
    return phoneMakerOf(name(constants?.Brand), name(constants?.Manufacturer));
};

/** What to do on Pinpointer's app info page, by phone maker. */
const MAKER_STEPS: Record<PhoneMaker, StringKey[]> = {
    // Locked in the recent apps, "clean up" leaves it alone (Xiaomi records those stops as OneKeyClean, SwipeUpClean).
    xiaomi: ['keep.xiaomi1', 'keep.xiaomi2', 'keep.xiaomi3'],
    samsung: ['keep.samsung1', 'keep.samsung2'],
    oppo: ['keep.oppo1', 'keep.oppo2'],
    vivo: ['keep.vivo1', 'keep.vivo2'],
    huawei: ['keep.huawei1', 'keep.huawei2'],
    transsion: ['keep.transsion1', 'keep.transsion2'],
    other: ['keep.other1', 'keep.other2'],
};

/** The numbered steps for a phone maker: open Pinpointer's page, then that maker's switches. Pure. */
export const keepWorkingSteps = (maker: PhoneMaker): StringKey[] => ['keep.step1', ...MAKER_STEPS[maker]];

interface ForegroundModule {
    batteryUnrestricted?: () => Promise<boolean>;
    openBatteryList?: () => Promise<boolean>;
}

const native = (): ForegroundModule | undefined => NativeModules.IndexingForeground as ForegroundModule | undefined;

/**
 * Whether Android's battery saving leaves Pinpointer alone ("Don't
 * optimize", or Unrestricted on Android 12+), or null when unknown. Never throws.
 */
export const batteryUnrestricted = async (): Promise<boolean | null> => {
    if (Platform.OS !== 'android') return null;
    try {
        const free = await native()?.batteryUnrestricted?.();
        return typeof free === 'boolean' ? free : null;
    } catch (e) {
        AppLogger.warn('KeepWorkingGuide', 'Could not check battery saving', e);
        return null;
    }
};

/** Pinpointer's app info page in Android's settings. Never throws. */
export const openAppInfo = async (): Promise<void> => {
    try {
        await Linking.openSettings();
    } catch (e) {
        AppLogger.warn('KeepWorkingGuide', 'Could not open the app info page', e);
    }
};

/** Android's battery saving list, or Pinpointer's app info page where a phone hides it. Never throws. */
export const openBatteryList = async (): Promise<void> => {
    try {
        if (await native()?.openBatteryList?.()) return;
    } catch (e) {
        AppLogger.warn('KeepWorkingGuide', 'Could not open the battery list', e);
    }
    await openAppInfo();
};

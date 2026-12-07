/**
 * Phones that keep stopping Pinpointer (P25 plan step 5): when Home offers
 * the card that shows the phone's own settings (KeepWorkingGuide).
 *
 * Some phone makers stop apps that work in the background, the foreground
 * service and its notification too (Xiaomi, Oppo, Vivo, Huawei, Samsung...),
 * and their "clean up" buttons do the same, where plain Android leaves a
 * foreground service alone. Indexing then waits for the next charge or app
 * open, and a big gallery may never finish. The run log (RunLog) says how
 * each run ended; this file picks out the phone's stops:
 *
 * - Android 11+: Android's record says the app was stopped from outside for a
 *   reason a phone maker's cleaner leaves ('other', 'signaled', 'unknown',
 *   'excessive-resource-usage', 'freezer'; Xiaomi's words are like
 *   "OneKeyClean", "SwipeUpClean", "AutoPowerKill"), or a force stop a
 *   clean-up made ('user-requested' with "Clean" or "Kill" in Android's words,
 *   like "[FORCE STOP] stop com.pinpointer.app due to SwipeUpClean"), while
 *   Pinpointer was working where Android keeps apps alive: importance
 *   WORKING_IMPORTANCE or less (on screen, a foreground service,
 *   perceptible). Android trims apps in the background with 'other' too
 *   ("too many cached"), but those are cached (400).
 * - Never: memory running out ('low-memory': Android's own), a deliberate
 *   stop (Force stop in app info, Stop in the task manager: 'user-requested'
 *   without a clean-up's words; 'user-stopped'), an update, a permission
 *   change, a crash, Android's daily limit, a phone restart.
 * - Android 10 and older keep no record: a run that ended 'unknown' with the
 *   app closed counts.
 *
 * After STOPS_FOR_CARD such stops Home shows the card; Fix it or Not now
 * answers it for good. It may come back once more, only after the phone's
 * software changed (a new build fingerprint: updates often reset these
 * settings) and the phone stopped Pinpointer STOPS_FOR_CARD times since the
 * answer. The answer is kept in AsyncStorage, not in the index, so clearing
 * the index doesn't bring the card back.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import type { ExitReason } from './ProcessExit';
import { lastRuns, type RunRecord } from './RunLog';
import { AppLogger } from '../utils/AppLogger';

export const KEEP_WORKING_KEY = 'pinpointer.keepWorking';
/** Phone stops before Home offers the card. */
export const STOPS_FOR_CARD = 2;
/**
 * ActivityManager importance at or under which Android keeps an app alive:
 * 100 on screen, 125 a foreground service, 200 visible, 230 perceptible.
 */
export const WORKING_IMPORTANCE = 230;
/** Android 11: the first with a record of how the app ended. */
const FIRST_SDK_WITH_RECORDS = 30;

/** Reasons a phone maker's stop is recorded with. */
const PHONE_STOP_REASONS: ReadonlySet<ExitReason> = new Set<ExitReason>([
    'other', 'signaled', 'unknown', 'excessive-resource-usage', 'freezer',
]);
/** A clean-up's words, where it is recorded as a force stop (Xiaomi). */
const CLEAN_UP = /clean|kill/i;

/** True when the phone (not memory, the person, an update or a crash) stopped this run while it worked. Pure. */
export const isPhoneStop = (run: RunRecord, sdk: number): boolean => {
    if (run.timedOut) return false;
    if (run.how === 'killed' && run.reason) {
        if (run.importance === undefined || run.importance > WORKING_IMPORTANCE) return false;
        if (PHONE_STOP_REASONS.has(run.reason)) return true;
        return run.reason === 'user-requested' && CLEAN_UP.test(run.description ?? '');
    }
    return run.how === 'unknown' && sdk < FIRST_SDK_WITH_RECORDS && !run.appOpen;
};

/** The phone's stops among `runs` that ended after `since` (ms). Pure. */
export const phoneStopsSince = (runs: RunRecord[], sdk: number, since: number): RunRecord[] =>
    runs.filter(run => run.ended > since && isPhoneStop(run, sdk));

/** The person's answer to the card. */
export interface KeepWorkingAnswer {
    /** When they answered (Fix it or Not now). */
    at: number;
    /** The phone's software then (Android's build fingerprint), or null when unknown. */
    build: string | null;
    /** The card came back after an update and was answered again: never more. */
    cameBack?: boolean;
}

/**
 * Whether Home offers the card now: STOPS_FOR_CARD phone stops and no answer
 * yet, or once more after the phone's software changed, counting only stops
 * since the answer. Pure.
 */
export const shouldOfferKeepWorking = (
    runs: RunRecord[],
    sdk: number,
    answer: KeepWorkingAnswer | null,
    build: string | null,
): boolean => {
    if (!answer) return phoneStopsSince(runs, sdk, 0).length >= STOPS_FOR_CARD;
    if (answer.cameBack || !build || !answer.build || build === answer.build) return false;
    return phoneStopsSince(runs, sdk, answer.at).length >= STOPS_FOR_CARD;
};

/** The answer as kept, or null; anything unreadable counts as none. Never throws. */
const readAnswer = async (): Promise<KeepWorkingAnswer | null> => {
    try {
        const raw = await AsyncStorage.getItem(KEEP_WORKING_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Partial<KeepWorkingAnswer> | null;
        if (!parsed || typeof parsed.at !== 'number') return null;
        return {
            at: parsed.at,
            build: typeof parsed.build === 'string' ? parsed.build : null,
            ...(parsed.cameBack ? { cameBack: true } : {}),
        };
    } catch (e) {
        AppLogger.warn('PhoneStops', 'Could not read the answer to the keep-working card', e);
        return null;
    }
};

const sdkNow = (): number => (Platform.OS === 'android' ? Number(Platform.Version) || 0 : 0);

/** The phone's software: Android's build fingerprint (changes with every system update). */
const buildNow = (): string | null => {
    const fingerprint = (Platform.constants as { Fingerprint?: unknown } | undefined)?.Fingerprint;
    return typeof fingerprint === 'string' && fingerprint ? fingerprint : null;
};

/** Whether Home should show the card now (Android only). Never throws. */
export const checkKeepWorking = async (): Promise<boolean> => {
    if (Platform.OS !== 'android') return false;
    try {
        const sdk = sdkNow();
        const runs = lastRuns();
        const offer = shouldOfferKeepWorking(runs, sdk, await readAnswer(), buildNow());
        if (offer) {
            const stops = phoneStopsSince(runs, sdk, 0)
                .map(run => `${run.reason ?? run.how}${run.description ? ` "${run.description}"` : ''}`);
            AppLogger.info('PhoneStops', `The phone stopped Pinpointer while it worked: ${stops.join(', ')}. Offering the keep-working card.`);
        }
        return offer;
    } catch (e) {
        AppLogger.warn('PhoneStops', 'Could not check how indexing runs ended', e);
        return false;
    }
};

/** The person answered the card (Fix it or Not now): it stays away, unless an update brings it back once. Never throws. */
export const answerKeepWorking = async (): Promise<void> => {
    try {
        const before = await readAnswer();
        const build = buildNow();
        // Answered again after an update brought it back (shouldOfferKeepWorking): that was its one more time.
        const cameBack = Boolean(before && (before.cameBack || (before.build && build && before.build !== build)));
        const answer: KeepWorkingAnswer = { at: Date.now(), build, ...(cameBack ? { cameBack: true } : {}) };
        await AsyncStorage.setItem(KEEP_WORKING_KEY, JSON.stringify(answer));
    } catch (e) {
        AppLogger.warn('PhoneStops', 'Could not save the answer to the keep-working card', e);
    }
};

/**
 * How an earlier process of the app ended, from Android's own record
 * (ApplicationExitInfo, Android 11+), through IndexingSchedulerModule. At the
 * next start, IndexingRecovery and RunLog use it to tell a crash from memory
 * running out, the person closing the app, an update, or the phone
 * restarting.
 */
import { NativeModules } from 'react-native';
import { AppLogger } from '../utils/AppLogger';

/** Android's reasons, by the names ExitReasons.kt gives them (`__tests__/processExit.test.js` keeps the two in step). */
export const EXIT_REASONS = [
    'exit-self',
    'signaled',
    'low-memory',
    'crash',
    'crash-native',
    'anr',
    'initialization-failure',
    'permission-change',
    'excessive-resource-usage',
    'user-requested',
    'user-stopped',
    'dependency-died',
    'other',
    'freezer',
    'package-state-change',
    'package-updated',
    'unknown',
] as const;

export type ExitReason = typeof EXIT_REASONS[number];

export interface ProcessEnd {
    /** When the phone last started (ms). */
    bootedAt: number;
    /** Android's reason, or null without a record (Android 10 or older, still running, taken by a restart). */
    reason: ExitReason | null;
    /** When the process ended (ms), with the reason. */
    at: number | null;
    /** How visible the app was (ActivityManager importance: 100 on screen, 125 foreground service, 400 cached...). */
    importance: number | null;
    description: string | null;
}

interface SchedulerModule {
    processId?: () => number;
    howProcessEnded?: (pid: number) => Promise<Record<string, unknown> | null>;
}

const scheduler = (): SchedulerModule | undefined => NativeModules.IndexingScheduler as SchedulerModule | undefined;

/** Cached: a process keeps its id. */
let pid: number | null | undefined;

/** This process's id, or null without the native module (tests, the browser preview). */
export const currentPid = (): number | null => {
    if (pid === undefined) {
        try {
            const value = scheduler()?.processId?.();
            pid = typeof value === 'number' && value > 0 ? value : null;
        } catch (e) {
            AppLogger.warn('ProcessExit', 'Could not read the process id', e);
            pid = null;
        }
    }
    return pid;
};

const numberOr = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/** How process `deadPid` of this app ended, or null without the native module. Never throws. */
export const howProcessEnded = async (deadPid: number): Promise<ProcessEnd | null> => {
    const native = scheduler()?.howProcessEnded;
    if (!native) return null;
    try {
        const raw = await native(deadPid);
        if (!raw) return null;
        const reason = typeof raw.reason === 'string'
            ? ((EXIT_REASONS as readonly string[]).includes(raw.reason) ? (raw.reason as ExitReason) : 'unknown')
            : null;
        return {
            bootedAt: numberOr(raw.bootedAt) ?? 0,
            reason,
            at: numberOr(raw.at),
            importance: numberOr(raw.importance),
            description: typeof raw.description === 'string' ? raw.description : null,
        };
    } catch (e) {
        AppLogger.warn('ProcessExit', 'Could not read how the app last ended', e);
        return null;
    }
};

/** @internal Test helper: read the process id again. */
export const __resetProcessExit = () => {
    pid = undefined;
};

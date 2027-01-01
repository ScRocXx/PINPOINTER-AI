/**
 * useVoiceRecording.test.ts
 *
 * Thorough tests for the useVoiceRecording hook — mic recording + on-device
 * STT via NativeModules.SherpaOnnxModule.
 *
 * Testing strategy:
 * - The hook module builds a module-level `NativeEventEmitter`. We capture the
 *   listeners it registers by spying on `NativeEventEmitter.prototype.addListener`
 *   (installed in beforeEach, before renderHook runs the effect) and drive the
 *   native event flow manually with emit().
 * - SherpaOnnxModule is mocked in jest.setup.js as jest.fn methods; controlled
 *   per-test via mockResolvedValue / mockRejectedValue.
 * - PermissionsAndroid / Alert / Vibration are spied per-test.
 * - The live mic level ("onSpeechVolume") goes to the same spy: the hook
 *   subscribes on speech start and the tests feed levels with emit(), with
 *   the clock set by jest.setSystemTime, to drive the auto-stop on silence.
 *
 * NOTE: @testing-library/react-native v14 is fully async — renderHook,
 * rerender, unmount and act all return promises and must be awaited.
 */

import {
    Alert,
    Linking,
    NativeEventEmitter,
    NativeModules,
    PermissionsAndroid,
    Platform,
    Vibration,
} from 'react-native';
import { act, renderHook } from '@testing-library/react-native';

jest.mock('../../utils/AppLogger', () => ({
    AppLogger: {
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
        getRecent: jest.fn(() => []),
        getErrors: jest.fn(() => []),
    },
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppLogger } from '../../utils/AppLogger';
import { VOICE_USED_KEY, __resetSpeechModel, ensureSpeechModel } from '../../services/SpeechModel';
import { useVoiceRecording } from '../useVoiceRecording';
import { setCurrentLanguage } from '../../i18n/current';
import { LanguageProvider, useStrings } from '../../i18n/LanguageContext';
import React from 'react';

const { SherpaOnnxModule } = NativeModules;
const startRecognition = SherpaOnnxModule.startRecognition as jest.Mock;
const stopRecognition = SherpaOnnxModule.stopRecognition as jest.Mock;
const cancelRecognition = SherpaOnnxModule.cancelRecognition as jest.Mock;
const initSTT = SherpaOnnxModule.initSTT as jest.Mock;
const logError = AppLogger.error as jest.Mock;

// ---------------------------------------------------------------------------
// Native event plumbing: capture listeners registered on the module-level
// emitter so tests can drive onSpeechStart/onSpeechEnd/onSpeechResults/
// onSpeechError deterministically.
// ---------------------------------------------------------------------------

type Listener = (...args: any[]) => void;

const listeners: Record<string, Listener[]> = {};
const removals: jest.Mock[] = [];
let addListenerSpy: jest.SpyInstance;

async function emit(event: string, ...args: any[]): Promise<void> {
    await act(() => {
        for (const listener of [...(listeners[event] ?? [])]) {
            listener(...args);
        }
    });
}

function listenerCount(event: string): number {
    return listeners[event]?.length ?? 0;
}

/** Feed one mic level reading at time `at`. */
async function level(value: number, at: number): Promise<void> {
    jest.setSystemTime(at);
    await emit('onSpeechVolume', { level: value });
}

// ---------------------------------------------------------------------------
// Platform.OS helper — the jest env defaults to 'ios'
// ---------------------------------------------------------------------------

const realOS = Platform.OS;

function setOS(os: typeof Platform.OS): void {
    (Platform as { OS: string }).OS = os;
}

beforeEach(() => {
    for (const key of Object.keys(listeners)) {
        delete listeners[key];
    }
    removals.length = 0;
    jest.clearAllMocks();
    __resetSpeechModel();
    (AsyncStorage as unknown as { __reset: () => void }).__reset();
    jest.useFakeTimers();
    addListenerSpy = jest
        .spyOn(NativeEventEmitter.prototype, 'addListener')
        .mockImplementation(((eventType: string, listener: Listener) => {
            (listeners[eventType] ??= []).push(listener);
            const remove = jest.fn(() => {
                const arr = listeners[eventType];
                if (arr) {
                    const i = arr.indexOf(listener);
                    if (i >= 0) {
                        arr.splice(i, 1);
                    }
                }
            });
            removals.push(remove);
            return { remove };
        }) as unknown as typeof NativeEventEmitter.prototype.addListener);
});

afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
    setOS(realOS);
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type PermissionResult = 'granted' | 'denied' | 'never_ask_again';

function mockPermission(result: PermissionResult): jest.SpyInstance {
    return jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue(result);
}

function mockAlert(): jest.SpyInstance {
    return jest.spyOn(Alert, 'alert').mockImplementation(() => {});
}

function mockVibrate(): jest.SpyInstance {
    return jest.spyOn(Vibration, 'vibrate').mockImplementation(() => {});
}

// ---------------------------------------------------------------------------
// Initial state & listener wiring
// ---------------------------------------------------------------------------

describe('useVoiceRecording — initial state and event wiring', () => {
    test('returns idle defaults and handler functions', async () => {
        const onTranscription = jest.fn();
        const { result } = await renderHook(() => useVoiceRecording(onTranscription));

        expect(result.current.isRecording).toBe(false);
        expect(result.current.isTranscribing).toBe(false);
        expect(result.current.isModelLoading).toBe(false);
        expect(typeof result.current.startListening).toBe('function');
        expect(typeof result.current.stopListening).toBe('function');
        expect(typeof result.current.cancelListening).toBe('function');
        expect(typeof result.current.cleanupRecording).toBe('function');
    });

    test('subscribes to the four sherpa events on mount', async () => {
        await renderHook(() => useVoiceRecording(jest.fn()));

        expect(addListenerSpy).toHaveBeenCalledTimes(4);
        const eventTypes = addListenerSpy.mock.calls.map((c) => c[0]).sort();
        expect(eventTypes).toEqual([
            'onSpeechEnd',
            'onSpeechError',
            'onSpeechResults',
            'onSpeechStart',
        ]);
        expect(listenerCount('onSpeechStart')).toBe(1);
        expect(listenerCount('onSpeechEnd')).toBe(1);
        expect(listenerCount('onSpeechResults')).toBe(1);
        expect(listenerCount('onSpeechError')).toBe(1);
    });

    test('removes all four listeners on unmount', async () => {
        const { unmount } = await renderHook(() => useVoiceRecording(jest.fn()));

        expect(removals).toHaveLength(4);
        await unmount();

        for (const remove of removals) {
            expect(remove).toHaveBeenCalledTimes(1);
        }
        expect(listenerCount('onSpeechStart')).toBe(0);
        expect(listenerCount('onSpeechEnd')).toBe(0);
        expect(listenerCount('onSpeechResults')).toBe(0);
        expect(listenerCount('onSpeechError')).toBe(0);
    });

    test('re-subscribes when the onTranscription callback identity changes', async () => {
        const cb1 = jest.fn();
        const cb2 = jest.fn();
        const { rerender } = await renderHook(
            (props: { cb: (text: string) => void }) => useVoiceRecording(props.cb),
            { initialProps: { cb: cb1 } },
        );

        expect(addListenerSpy).toHaveBeenCalledTimes(4);
        const oldRemovals = [...removals];

        await rerender({ cb: cb2 });

        // Old listeners torn down, fresh ones registered (effect dep = [onTranscription])
        expect(addListenerSpy).toHaveBeenCalledTimes(8);
        for (const remove of oldRemovals) {
            expect(remove).toHaveBeenCalledTimes(1);
        }
        expect(listenerCount('onSpeechResults')).toBe(1);

        // The live listener now closes over cb2, not cb1
        await emit('onSpeechResults', { value: ['  hello world  '] });
        expect(cb2).toHaveBeenCalledWith('hello world');
        expect(cb1).not.toHaveBeenCalled();
    });
});

// ---------------------------------------------------------------------------
// onSpeechStart — recording begins, interval ticks duration + audio level
// ---------------------------------------------------------------------------

describe('useVoiceRecording — onSpeechStart', () => {
    test('sets isRecording=true and isTranscribing=false', async () => {
        const { result } = await renderHook(() => useVoiceRecording(jest.fn()));

        await emit('onSpeechStart');

        expect(result.current.isRecording).toBe(true);
        expect(result.current.isTranscribing).toBe(false);
    });

    test('listens to the live mic level only while recording', async () => {
        await renderHook(() => useVoiceRecording(jest.fn()));
        expect(listenerCount('onSpeechVolume')).toBe(0);

        await emit('onSpeechStart');
        expect(listenerCount('onSpeechVolume')).toBe(1);

        await emit('onSpeechEnd');
        expect(listenerCount('onSpeechVolume')).toBe(0);
    });

    test('repeated speech-start events keep one level listener', async () => {
        await renderHook(() => useVoiceRecording(jest.fn()));
        await emit('onSpeechStart');
        await emit('onSpeechStart');
        expect(listenerCount('onSpeechVolume')).toBe(1);
    });
});

// ---------------------------------------------------------------------------
// Ending by itself: a pause after speech stops, silence cancels
// ---------------------------------------------------------------------------

describe('useVoiceRecording — ends by itself', () => {
    test('a pause after speaking stops and reads the words', async () => {
        await renderHook(() => useVoiceRecording(jest.fn()));
        jest.setSystemTime(1_000);
        await emit('onSpeechStart');

        await level(0.7, 1_500); // speaking
        await level(0.1, 2_500); // pause, not long enough yet
        expect(stopRecognition).not.toHaveBeenCalled();

        await level(0.1, 3_200); // 1.7 s after the last loud reading
        expect(stopRecognition).toHaveBeenCalledTimes(1);
        expect(cancelRecognition).not.toHaveBeenCalled();
    });

    test('stops only once, even if more quiet readings arrive', async () => {
        await renderHook(() => useVoiceRecording(jest.fn()));
        jest.setSystemTime(0);
        await emit('onSpeechStart');
        await level(0.8, 100);
        await level(0.0, 2_000);
        await level(0.0, 2_100);
        expect(stopRecognition).toHaveBeenCalledTimes(1);
    });

    test('when nothing is said, it cancels instead of guessing words', async () => {
        const { result } = await renderHook(() => useVoiceRecording(jest.fn()));
        jest.setSystemTime(0);
        await emit('onSpeechStart');

        await level(0.05, 3_000);
        expect(cancelRecognition).not.toHaveBeenCalled();
        await level(0.05, 6_100);
        expect(cancelRecognition).toHaveBeenCalledTimes(1);
        expect(stopRecognition).not.toHaveBeenCalled();

        // The native "end" that follows a cancel must not show "Understanding…".
        await emit('onSpeechEnd');
        expect(result.current.isRecording).toBe(false);
        expect(result.current.isTranscribing).toBe(false);
    });

    test('a tap on stop wins over the silence check', async () => {
        const { result } = await renderHook(() => useVoiceRecording(jest.fn()));
        jest.setSystemTime(0);
        await emit('onSpeechStart');
        await level(0.9, 200);
        await act(async () => {
            await result.current.stopListening();
        });
        await level(0.0, 5_000);
        expect(stopRecognition).toHaveBeenCalledTimes(1);
    });
});

// ---------------------------------------------------------------------------
// cancelListening — the person backs out
// ---------------------------------------------------------------------------

describe('useVoiceRecording — cancelListening', () => {
    test('cancels the native session and resets both flags', async () => {
        const { result } = await renderHook(() => useVoiceRecording(jest.fn()));
        await emit('onSpeechStart');

        await act(async () => {
            await result.current.cancelListening();
        });
        await emit('onSpeechEnd');

        expect(cancelRecognition).toHaveBeenCalledTimes(1);
        expect(result.current.isRecording).toBe(false);
        expect(result.current.isTranscribing).toBe(false);
        expect(listenerCount('onSpeechVolume')).toBe(0);
    });

    test('a failed cancel is logged and still resets the screen', async () => {
        cancelRecognition.mockRejectedValueOnce(new Error('gone'));
        const { result } = await renderHook(() => useVoiceRecording(jest.fn()));
        await emit('onSpeechStart');
        await act(async () => {
            await result.current.cancelListening();
        });
        expect(result.current.isRecording).toBe(false);
        expect(AppLogger.warn).toHaveBeenCalledWith('VoiceRecording', 'Cancel failed', expect.any(Error));
    });

    test('the next recording can stop again after a cancel', async () => {
        const { result } = await renderHook(() => useVoiceRecording(jest.fn()));
        await emit('onSpeechStart');
        await act(async () => {
            await result.current.cancelListening();
        });
        await emit('onSpeechEnd');

        await emit('onSpeechStart');
        await act(async () => {
            await result.current.stopListening();
        });
        expect(stopRecognition).toHaveBeenCalledTimes(1);
        await emit('onSpeechEnd');
        expect(result.current.isTranscribing).toBe(true);
    });

    test('cancelling while the words are read drops them, and the next search still works', async () => {
        const onTranscription = jest.fn();
        const { result } = await renderHook(() => useVoiceRecording(onTranscription));
        await emit('onSpeechStart');
        await act(async () => {
            await result.current.stopListening();
        });
        await emit('onSpeechEnd');
        expect(result.current.isTranscribing).toBe(true);

        await act(async () => {
            await result.current.cancelListening();
        });
        expect(result.current.isTranscribing).toBe(false);
        expect(cancelRecognition).not.toHaveBeenCalled();
        await emit('onSpeechResults', { value: ['bijli bill'] });
        expect(onTranscription).not.toHaveBeenCalled();

        await emit('onSpeechStart');
        await act(async () => {
            await result.current.stopListening();
        });
        await emit('onSpeechEnd');
        await emit('onSpeechResults', { value: ['aadhaar'] });
        expect(onTranscription).toHaveBeenCalledWith('aadhaar');
    });
});

// ---------------------------------------------------------------------------
// onSpeechEnd — recording stops, transcription begins
// ---------------------------------------------------------------------------

describe('useVoiceRecording — onSpeechEnd', () => {
    test('flips to transcribing state', async () => {
        const { result } = await renderHook(() => useVoiceRecording(jest.fn()));

        await emit('onSpeechStart');
        expect(result.current.isRecording).toBe(true);

        await emit('onSpeechEnd');

        expect(result.current.isRecording).toBe(false);
        expect(result.current.isTranscribing).toBe(true);
    });
});

// ---------------------------------------------------------------------------
// onSpeechResults — transcription delivery
// ---------------------------------------------------------------------------

describe('useVoiceRecording — onSpeechResults', () => {
    test('ends transcribing state and delivers trimmed text', async () => {
        const onTranscription = jest.fn();
        const { result } = await renderHook(() => useVoiceRecording(onTranscription));

        await emit('onSpeechEnd');
        expect(result.current.isTranscribing).toBe(true);

        await emit('onSpeechResults', { value: ['  namaste duniya  '] });

        expect(result.current.isTranscribing).toBe(false);
        expect(onTranscription).toHaveBeenCalledTimes(1);
        expect(onTranscription).toHaveBeenCalledWith('namaste duniya');
    });

    test('ignores empty-string results', async () => {
        const onTranscription = jest.fn();
        const { result } = await renderHook(() => useVoiceRecording(onTranscription));

        await emit('onSpeechResults', { value: [''] });

        expect(onTranscription).not.toHaveBeenCalled();
        expect(result.current.isTranscribing).toBe(false);
    });

    test('ignores whitespace-only results', async () => {
        const onTranscription = jest.fn();
        await renderHook(() => useVoiceRecording(onTranscription));

        await emit('onSpeechResults', { value: ['   \n\t  '] });

        expect(onTranscription).not.toHaveBeenCalled();
    });

    test.each([
        ['undefined event', undefined],
        ['null event', null],
        ['empty object', {}],
        ['missing value', { value: undefined }],
        ['empty value array', { value: [] }],
        ['null first entry', { value: [null] }],
    ])('handles malformed payload without throwing: %s', async (_label, payload) => {
        const onTranscription = jest.fn();
        const { result } = await renderHook(() => useVoiceRecording(onTranscription));

        await emit('onSpeechResults', payload);
        expect(onTranscription).not.toHaveBeenCalled();
        expect(result.current.isTranscribing).toBe(false);
    });

    test('delivers only the first value entry', async () => {
        const onTranscription = jest.fn();
        await renderHook(() => useVoiceRecording(onTranscription));

        await emit('onSpeechResults', { value: ['first', 'second'] });

        expect(onTranscription).toHaveBeenCalledTimes(1);
        expect(onTranscription).toHaveBeenCalledWith('first');
    });
});

// ---------------------------------------------------------------------------
// onSpeechError — failure resets state and logs
// ---------------------------------------------------------------------------

describe('useVoiceRecording — onSpeechError', () => {
    test('resets recording state, stops the level listener, and logs the error', async () => {
        const { result } = await renderHook(() => useVoiceRecording(jest.fn()));

        await emit('onSpeechStart');

        const err = new Error('mic failed');
        await emit('onSpeechError', err);

        expect(result.current.isRecording).toBe(false);
        expect(result.current.isTranscribing).toBe(false);
        expect(listenerCount('onSpeechVolume')).toBe(0);
        expect(logError).toHaveBeenCalledWith(
            'VoiceRecording',
            'Speech recognition error',
            err,
        );
    });

    test('error before any start is a safe no-op state-wise', async () => {
        const { result } = await renderHook(() => useVoiceRecording(jest.fn()));

        await emit('onSpeechError', { message: 'early' });
        expect(result.current.isRecording).toBe(false);
        expect(result.current.isTranscribing).toBe(false);
        expect(logError).toHaveBeenCalledTimes(1);
    });
});

// ---------------------------------------------------------------------------
// startListening
// ---------------------------------------------------------------------------

describe('useVoiceRecording — startListening', () => {
    test('android + granted permission: vibrates, then starts recognition', async () => {
        setOS('android');
        const requestSpy = mockPermission(PermissionsAndroid.RESULTS.GRANTED);
        const vibrateSpy = mockVibrate();
        const { result } = await renderHook(() => useVoiceRecording(jest.fn()));

        await act(async () => {
            await result.current.startListening();
        });

        expect(requestSpy).toHaveBeenCalledWith(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
        expect(startRecognition).toHaveBeenCalledTimes(1);
        // Haptic feedback fires before the permission prompt
        expect(vibrateSpy.mock.invocationCallOrder[0]).toBeLessThan(
            requestSpy.mock.invocationCallOrder[0],
        );
        expect(requestSpy.mock.invocationCallOrder[0]).toBeLessThan(
            startRecognition.mock.invocationCallOrder[0],
        );
        expect(vibrateSpy).toHaveBeenCalledWith(40);
    });

    test('the first tap loads the speech model, then starts recording', async () => {
        setOS('android');
        mockPermission(PermissionsAndroid.RESULTS.GRANTED);
        mockVibrate();
        let finishLoading!: (v: boolean) => void;
        initSTT.mockReturnValueOnce(new Promise<boolean>((resolve) => { finishLoading = resolve; }));
        const { result } = await renderHook(() => useVoiceRecording(jest.fn()));
        expect(initSTT).not.toHaveBeenCalled(); // nothing is loaded before the mic is used

        let started!: Promise<void>;
        await act(async () => {
            started = result.current.startListening();
            await Promise.resolve();
        });
        await act(async () => { await Promise.resolve(); });
        expect(result.current.isModelLoading).toBe(true);
        expect(startRecognition).not.toHaveBeenCalled();

        await act(async () => {
            finishLoading(true);
            await started;
        });
        expect(result.current.isModelLoading).toBe(false);
        expect(initSTT).toHaveBeenCalledTimes(1);
        expect(startRecognition).toHaveBeenCalledTimes(1);
        expect(initSTT.mock.invocationCallOrder[0]).toBeLessThan(startRecognition.mock.invocationCallOrder[0]);
    });

    test('a loaded model is not loaded again', async () => {
        setOS('android');
        mockPermission(PermissionsAndroid.RESULTS.GRANTED);
        mockVibrate();
        await ensureSpeechModel();
        initSTT.mockClear();
        const { result } = await renderHook(() => useVoiceRecording(jest.fn()));

        await act(async () => {
            await result.current.startListening();
        });

        expect(initSTT).not.toHaveBeenCalled();
        expect(result.current.isModelLoading).toBe(false);
        expect(startRecognition).toHaveBeenCalledTimes(1);
    });

    test('in a Hindi app the mic loads the Hindi model; back in English, the English one', async () => {
        setOS('android');
        mockPermission(PermissionsAndroid.RESULTS.GRANTED);
        mockVibrate();
        const wrapper = ({ children }: { children: React.ReactNode }) => (
            <LanguageProvider initialLanguage="hi">{children}</LanguageProvider>
        );
        const { result } = await renderHook(() => ({ voice: useVoiceRecording(jest.fn()), strings: useStrings() }), { wrapper });

        await act(async () => {
            await result.current.voice.startListening();
        });
        expect(initSTT).toHaveBeenLastCalledWith('hi');

        await act(async () => {
            result.current.strings.setLang('en');
        });
        await act(async () => {
            await result.current.voice.startListening();
        });
        expect(initSTT).toHaveBeenLastCalledWith('en');
        expect(initSTT).toHaveBeenCalledTimes(2);
    });

    test('remembers that voice search was used, for the next app start', async () => {
        setOS('android');
        mockPermission(PermissionsAndroid.RESULTS.GRANTED);
        mockVibrate();
        const { result } = await renderHook(() => useVoiceRecording(jest.fn()));
        expect(await AsyncStorage.getItem(VOICE_USED_KEY)).toBeNull();

        await act(async () => {
            await result.current.startListening();
        });

        expect(await AsyncStorage.getItem(VOICE_USED_KEY)).toBe('1');
    });

    test('a model that cannot be loaded: says so and never starts recording', async () => {
        setOS('android');
        mockPermission(PermissionsAndroid.RESULTS.GRANTED);
        mockVibrate();
        const alertSpy = mockAlert();
        initSTT.mockRejectedValueOnce(new Error('out of memory'));
        const { result } = await renderHook(() => useVoiceRecording(jest.fn()));

        await act(async () => {
            await result.current.startListening();
        });

        expect(startRecognition).not.toHaveBeenCalled();
        expect(result.current.isModelLoading).toBe(false);
        expect(alertSpy).toHaveBeenCalledWith('Voice search did not start', expect.any(String));
        expect(await AsyncStorage.getItem(VOICE_USED_KEY)).toBeNull();
    });

    test('a denied microphone does not load the model', async () => {
        setOS('android');
        mockPermission(PermissionsAndroid.RESULTS.DENIED);
        mockAlert();
        const { result } = await renderHook(() => useVoiceRecording(jest.fn()));

        await act(async () => {
            await result.current.startListening();
        });

        expect(initSTT).not.toHaveBeenCalled();
    });

    test('android + denied permission: alerts and never starts recognition', async () => {
        setOS('android');
        mockPermission(PermissionsAndroid.RESULTS.DENIED);
        const alertSpy = mockAlert();
        const { result } = await renderHook(() => useVoiceRecording(jest.fn()));

        await act(async () => {
            await result.current.startListening();
        });

        expect(alertSpy).toHaveBeenCalledWith(
            'The microphone is off',
            'To search by voice, allow the microphone.',
        );
        expect(startRecognition).not.toHaveBeenCalled();
        expect(result.current.isRecording).toBe(false);
    });

    test('android + never-ask-again: offers Settings, since Android will not ask again', async () => {
        setOS('android');
        mockPermission(PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN);
        const alertSpy = mockAlert();
        const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
        const { result } = await renderHook(() => useVoiceRecording(jest.fn()));

        await act(async () => {
            await result.current.startListening();
        });

        const [title, body, buttons] = alertSpy.mock.calls[0] as [string, string, Array<{ text: string; onPress?: () => void }>];
        expect(title).toBe('The microphone is off');
        expect(body).toContain('Settings');
        expect(buttons.map(b => b.text)).toEqual(['Not now', 'Open Settings']);
        buttons[1].onPress?.();
        expect(openSettings).toHaveBeenCalledTimes(1);
        expect(startRecognition).not.toHaveBeenCalled();
    });

    test('the pop-ups are in Hindi when the app is', async () => {
        setCurrentLanguage('hi');
        setOS('android');
        mockPermission(PermissionsAndroid.RESULTS.DENIED);
        const alertSpy = mockAlert();
        const { result } = await renderHook(() => useVoiceRecording(jest.fn()));

        await act(async () => {
            await result.current.startListening();
        });
        setCurrentLanguage('en');

        expect(alertSpy).toHaveBeenCalledWith('माइक्रोफ़ोन बंद है', 'बोलकर खोजने के लिए माइक्रोफ़ोन की अनुमति दें।');
    });

    test('ios skips the permission request entirely', async () => {
        setOS('ios');
        const requestSpy = mockPermission(PermissionsAndroid.RESULTS.GRANTED);
        const { result } = await renderHook(() => useVoiceRecording(jest.fn()));

        await act(async () => {
            await result.current.startListening();
        });

        expect(requestSpy).not.toHaveBeenCalled();
        expect(startRecognition).toHaveBeenCalledTimes(1);
    });

    test('startRecognition rejection: logs, error vibration pattern, and alert', async () => {
        setOS('android');
        mockPermission(PermissionsAndroid.RESULTS.GRANTED);
        const failure = new Error('native crash');
        startRecognition.mockRejectedValueOnce(failure);
        const vibrateSpy = mockVibrate();
        const alertSpy = mockAlert();
        const { result } = await renderHook(() => useVoiceRecording(jest.fn()));

        await act(async () => {
            await result.current.startListening();
        });

        expect(logError).toHaveBeenCalledWith('VoiceRecording', 'Start failed', failure);
        expect(vibrateSpy).toHaveBeenCalledWith([0, 30, 50, 30]);
        expect(alertSpy).toHaveBeenCalledWith(
            'Voice search did not start',
            'Please try again, or type what you need.',
        );
        expect(result.current.isRecording).toBe(false);
    });

    test('permission request rejection follows the same error path', async () => {
        setOS('android');
        const requestFailure = new Error('permission bridge down');
        jest.spyOn(PermissionsAndroid, 'request').mockRejectedValueOnce(requestFailure);
        const alertSpy = mockAlert();
        const { result } = await renderHook(() => useVoiceRecording(jest.fn()));

        await act(async () => {
            await result.current.startListening();
        });

        expect(logError).toHaveBeenCalledWith('VoiceRecording', 'Start failed', requestFailure);
        expect(alertSpy).toHaveBeenCalledWith('Voice search did not start', expect.any(String));
        expect(startRecognition).not.toHaveBeenCalled();
    });

    test('double start calls startRecognition twice (no guard in source)', async () => {
        setOS('android');
        mockPermission(PermissionsAndroid.RESULTS.GRANTED);
        const { result } = await renderHook(() => useVoiceRecording(jest.fn()));

        await act(async () => {
            await result.current.startListening();
        });
        await act(async () => {
            await result.current.startListening();
        });

        // Documents actual behavior: the hook does not debounce concurrent starts.
        expect(startRecognition).toHaveBeenCalledTimes(2);
    });
});

// ---------------------------------------------------------------------------
// stopListening
// ---------------------------------------------------------------------------

describe('useVoiceRecording — stopListening', () => {
    test('stops recognition and resets recording UI state', async () => {
        const { result } = await renderHook(() => useVoiceRecording(jest.fn()));

        await emit('onSpeechStart');
        expect(result.current.isRecording).toBe(true);

        await act(async () => {
            await result.current.stopListening();
        });

        expect(stopRecognition).toHaveBeenCalledTimes(1);
        expect(result.current.isRecording).toBe(false);
        expect(listenerCount('onSpeechVolume')).toBe(0);
    });

    test('stop without a prior start still calls the native module without throwing', async () => {
        const { result } = await renderHook(() => useVoiceRecording(jest.fn()));

        await act(async () => {
            await result.current.stopListening();
        });

        expect(stopRecognition).toHaveBeenCalledTimes(1);
        expect(result.current.isRecording).toBe(false);
    });

    test('stopRecognition rejection is logged, not thrown', async () => {
        const failure = new Error('stop failed');
        stopRecognition.mockRejectedValueOnce(failure);
        const { result } = await renderHook(() => useVoiceRecording(jest.fn()));

        await act(async () => {
            await result.current.stopListening();
        });

        expect(logError).toHaveBeenCalledWith('VoiceRecording', 'Stop failed', failure);
    });
});

// ---------------------------------------------------------------------------
// cleanupRecording
// ---------------------------------------------------------------------------

describe('useVoiceRecording — cleanupRecording', () => {
    test('cancels the native recognition session', async () => {
        const { result } = await renderHook(() => useVoiceRecording(jest.fn()));

        await act(() => {
            result.current.cleanupRecording();
        });

        expect(cancelRecognition).toHaveBeenCalledTimes(1);
    });

    test('a rejected cancel is swallowed (no unhandled rejection)', async () => {
        cancelRecognition.mockRejectedValueOnce(new Error('already gone'));
        const { result } = await renderHook(() => useVoiceRecording(jest.fn()));

        await act(() => {
            result.current.cleanupRecording();
        });

        // Flush microtasks — the .catch(() => {}) attached in source handles it.
        await act(async () => {});
        expect(cancelRecognition).toHaveBeenCalledTimes(1);
    });
});

// ---------------------------------------------------------------------------
// Unmount safety
// ---------------------------------------------------------------------------

describe('useVoiceRecording — unmount safety', () => {
    test('unmount during recording stops the level listener', async () => {
        const { unmount } = await renderHook(() => useVoiceRecording(jest.fn()));

        await emit('onSpeechStart');
        expect(listenerCount('onSpeechVolume')).toBe(1);

        await unmount();

        expect(listenerCount('onSpeechVolume')).toBe(0);
    });

    test('unmount while idle leaves every listener removed', async () => {
        const { unmount } = await renderHook(() => useVoiceRecording(jest.fn()));

        await unmount();

        expect(removals).toHaveLength(4);
        for (const remove of removals) {
            expect(remove).toHaveBeenCalledTimes(1);
        }
    });
});

// The speech model's idle-unload timer would keep Jest alive for 5 minutes.
afterAll(() => jest.requireActual('../../services/SpeechModel').__resetSpeechModel?.());

/**
 * SpeechModel: the speech model loads on first use, once, and only people
 * who have used voice search get it loaded ahead of time.
 */
import { NativeModules } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

jest.mock('../../utils/AppLogger', () => ({
  AppLogger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import {
  SPEECH_IDLE_UNLOAD_MS,
  SPEECH_IDLE_UNLOAD_WHILE_INDEXING_MS,
  VOICE_USED_KEY,
  __resetSpeechModel,
  ensureSpeechModel,
  getSpeechModelState,
  isSpeechModelReady,
  noteVoiceSearchUsed,
  releaseSpeechModel,
  subscribeSpeechModel,
  warmUpForVoiceUsers,
} from '../SpeechModel';
import { LOW_MEMORY_PAUSE_MS, __resetModelMemory, isMemoryFree, noteMemoryLow, waitForMemory } from '../ModelMemory';
import { voiceStatusOf } from '../ModelService';
import { __resetVoiceHotwords } from '../VoiceHotwords';

const initSTT = NativeModules.SherpaOnnxModule.initSTT as jest.Mock;

const setHotwords = NativeModules.SherpaOnnxModule.setHotwords as jest.Mock;

beforeEach(() => {
  __resetSpeechModel();
  __resetModelMemory();
  __resetVoiceHotwords();
  setHotwords.mockClear();
  initSTT.mockReset();
  initSTT.mockResolvedValue(true);
  (AsyncStorage as unknown as { __reset: () => void }).__reset();
});

describe('ensureSpeechModel', () => {
  it('does not load anything until asked', () => {
    expect(getSpeechModelState()).toBe('idle');
    expect(initSTT).not.toHaveBeenCalled();
  });

  it('loads the model once and reports each step', async () => {
    const seen: string[] = [];
    subscribeSpeechModel((s) => seen.push(s));
    expect(await ensureSpeechModel()).toBe(true);
    expect(seen).toEqual(['loading', 'ready']);
    expect(await ensureSpeechModel()).toBe(true);
    expect(initSTT).toHaveBeenCalledTimes(1);
  });

  it('shares one load between callers that ask at the same time', async () => {
    let finish!: (v: boolean) => void;
    initSTT.mockReturnValue(new Promise<boolean>((resolve) => { finish = resolve; }));
    const first = ensureSpeechModel();
    const second = ensureSpeechModel();
    expect(getSpeechModelState()).toBe('loading');
    finish(true);
    expect(await Promise.all([first, second])).toEqual([true, true]);
    expect(initSTT).toHaveBeenCalledTimes(1);
  });

  it('reports a failed load and tries again next time', async () => {
    initSTT.mockRejectedValueOnce(new Error('out of memory'));
    expect(await ensureSpeechModel()).toBe(false);
    expect(getSpeechModelState()).toBe('failed');
    expect(await ensureSpeechModel()).toBe(true);
    expect(getSpeechModelState()).toBe('ready');
    expect(initSTT).toHaveBeenCalledTimes(2);
  });

  it('stops telling a listener that unsubscribed', async () => {
    const listener = jest.fn();
    subscribeSpeechModel(listener)();
    await ensureSpeechModel();
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('idle unload (a loaded model must not hold its memory for good)', () => {
  const releaseSTT = NativeModules.SherpaOnnxModule.releaseSTT as jest.Mock;

  beforeEach(() => {
    jest.useFakeTimers();
    releaseSTT.mockClear();
  });
  afterEach(() => jest.useRealTimers());

  it('frees the model after SPEECH_IDLE_UNLOAD_MS without voice search, and loads it again on the next tap', async () => {
    await ensureSpeechModel('en');
    jest.advanceTimersByTime(SPEECH_IDLE_UNLOAD_MS - 1000);
    expect(releaseSTT).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1000);
    await Promise.resolve();
    await Promise.resolve();
    expect(releaseSTT).toHaveBeenCalledTimes(1);
    expect(getSpeechModelState()).toBe('idle');
    expect(isSpeechModelReady('en')).toBe(false);

    await ensureSpeechModel('en');
    expect(initSTT).toHaveBeenCalledTimes(2);
  });

  it('each use restarts the countdown', async () => {
    await ensureSpeechModel('en');
    jest.advanceTimersByTime(SPEECH_IDLE_UNLOAD_MS - 1000);
    await ensureSpeechModel('en');
    jest.advanceTimersByTime(SPEECH_IDLE_UNLOAD_MS - 1000);
    expect(releaseSTT).not.toHaveBeenCalled();
  });
});

describe('the voice model and indexing take turns (Whisper on top of the photo readers: 1.15 GB)', () => {
  const releaseSTT = NativeModules.SherpaOnnxModule.releaseSTT as jest.Mock;
  const unloadVision = NativeModules.MobileCLIPModule.unloadVision as jest.Mock;
  const flush = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };

  beforeEach(() => {
    jest.useFakeTimers();
    releaseSTT.mockReset().mockResolvedValue(true);
    unloadVision.mockClear();
  });
  afterEach(() => {
    __resetSpeechModel();
    __resetModelMemory();
    jest.useRealTimers();
  });

  it('indexing lets go of its models before the voice model loads, and waits while it is loaded', async () => {
    await ensureSpeechModel('en');
    expect(unloadVision).toHaveBeenCalledTimes(1);
    expect(unloadVision.mock.invocationCallOrder[0]).toBeLessThan(initSTT.mock.invocationCallOrder[0]);
    expect(isMemoryFree()).toBe(false);

    await releaseSpeechModel();
    expect(releaseSTT).toHaveBeenCalledTimes(1);
    expect(getSpeechModelState()).toBe('idle');
    expect(isMemoryFree()).toBe(true);
  });

  it('a failed load lets indexing go on', async () => {
    initSTT.mockRejectedValueOnce(new Error('out of memory'));
    expect(await ensureSpeechModel('en')).toBe(false);
    expect(isMemoryFree()).toBe(true);
  });

  it('when indexing is waiting, the model is freed a minute after the last voice search instead of five', async () => {
    await ensureSpeechModel('en');
    let indexingWent = false;
    waitForMemory().then(() => {
      indexingWent = true;
    });

    await jest.advanceTimersByTimeAsync(SPEECH_IDLE_UNLOAD_WHILE_INDEXING_MS - 1000);
    expect(releaseSTT).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(3000);
    expect(releaseSTT).toHaveBeenCalledTimes(1);
    expect(getSpeechModelState()).toBe('idle');
    expect(indexingWent).toBe(true);
  });

  it('without indexing waiting, the five minutes stay', async () => {
    await ensureSpeechModel('en');
    await jest.advanceTimersByTimeAsync(SPEECH_IDLE_UNLOAD_WHILE_INDEXING_MS * 2);
    expect(releaseSTT).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(SPEECH_IDLE_UNLOAD_MS);
    expect(releaseSTT).toHaveBeenCalledTimes(1);
  });

  it('Android saying memory is low frees it at once, but never mid-recording', async () => {
    await ensureSpeechModel('en');
    releaseSTT.mockResolvedValueOnce(false); // recording right now
    noteMemoryLow('test');
    await flush();
    expect(releaseSTT).toHaveBeenCalledTimes(1);
    expect(getSpeechModelState()).toBe('ready');

    jest.advanceTimersByTime(LOW_MEMORY_PAUSE_MS);
    noteMemoryLow('again');
    await flush();
    expect(releaseSTT).toHaveBeenCalledTimes(2);
    expect(getSpeechModelState()).toBe('idle');
  });

  it('a model it could not free while recording is still freed when the countdown runs out again', async () => {
    await ensureSpeechModel('en');
    releaseSTT.mockResolvedValueOnce(false);
    await releaseSpeechModel();
    expect(getSpeechModelState()).toBe('ready');

    await jest.advanceTimersByTimeAsync(SPEECH_IDLE_UNLOAD_MS);
    expect(releaseSTT).toHaveBeenCalledTimes(2);
    expect(getSpeechModelState()).toBe('idle');
  });
});

describe('warmUpForVoiceUsers', () => {
  it('leaves the model unloaded for someone who never used voice search', async () => {
    expect(await warmUpForVoiceUsers()).toBe(false);
    expect(initSTT).not.toHaveBeenCalled();
    expect(getSpeechModelState()).toBe('idle');
  });

  it('loads it ahead of time once voice search has been used', async () => {
    await noteVoiceSearchUsed();
    expect(await AsyncStorage.getItem(VOICE_USED_KEY)).toBe('1');
    expect(await warmUpForVoiceUsers()).toBe(true);
    await ensureSpeechModel();
    expect(initSTT).toHaveBeenCalledTimes(1);
    expect(getSpeechModelState()).toBe('ready');
  });

  it('does not load when the saved flag cannot be read', async () => {
    jest.spyOn(AsyncStorage, 'getItem').mockRejectedValueOnce(new Error('disk'));
    expect(await warmUpForVoiceUsers()).toBe(false);
    expect(initSTT).not.toHaveBeenCalled();
  });
});

describe('voiceStatusOf', () => {
  it('tells people voice search works before it is loaded, and only a failed load is off', () => {
    expect(voiceStatusOf('idle')).toBe('ready');
    expect(voiceStatusOf('ready')).toBe('ready');
    expect(voiceStatusOf('loading')).toBe('loading');
    expect(voiceStatusOf('failed')).toBe('off');
  });
});

describe('the app language picks the model', () => {
  test('English loads the English model, Hindi the Hindi one', async () => {
    expect(await ensureSpeechModel()).toBe(true);
    expect(initSTT).toHaveBeenLastCalledWith('en');
    expect(isSpeechModelReady('en')).toBe(true);
    expect(isSpeechModelReady('hi')).toBe(false);

    expect(await ensureSpeechModel('hi')).toBe(true);
    expect(initSTT).toHaveBeenLastCalledWith('hi');
    expect(isSpeechModelReady('hi')).toBe(true);
    expect(isSpeechModelReady('en')).toBe(false);
    expect(initSTT).toHaveBeenCalledTimes(2);
  });

  test('the same language is not loaded twice', async () => {
    await ensureSpeechModel('hi');
    await ensureSpeechModel('hi');
    expect(initSTT).toHaveBeenCalledTimes(1);
  });

  test('asking for the other language while one loads waits for it, then loads the other', async () => {
    let finish!: (v: boolean) => void;
    initSTT.mockReturnValueOnce(new Promise<boolean>((resolve) => { finish = resolve; }));
    const english = ensureSpeechModel('en');
    const hindi = ensureSpeechModel('hi');
    await new Promise(r => setImmediate(r)); // indexing lets go of its models first
    expect(initSTT).toHaveBeenCalledTimes(1);
    finish(true);
    expect(await english).toBe(true);
    expect(await hindi).toBe(true);
    expect(initSTT.mock.calls.map(c => c[0])).toEqual(['en', 'hi']);
    expect(isSpeechModelReady('hi')).toBe(true);
  });

  test('the Hindi model gets the person\'s words after it loads; the English one does not', async () => {
    await ensureSpeechModel('en');
    await Promise.resolve();
    expect(setHotwords).not.toHaveBeenCalled();
    await ensureSpeechModel('hi');
    await new Promise(r => setImmediate(r));
    expect(setHotwords).toHaveBeenCalledTimes(1);
  });

  test('people who used voice search get the model of their language ahead of time', async () => {
    await AsyncStorage.setItem(VOICE_USED_KEY, '1');
    expect(await warmUpForVoiceUsers('hi')).toBe(true);
    await ensureSpeechModel('hi');
    expect(initSTT).toHaveBeenCalledTimes(1);
    expect(initSTT).toHaveBeenCalledWith('hi');
  });
});

// The speech model's idle-unload timer would keep Jest alive for 5 minutes.
afterAll(() => jest.requireActual('../SpeechModel').__resetSpeechModel?.());

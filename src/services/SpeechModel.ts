/**
 * SpeechModel — loads the on-device speech model when voice search is first
 * used, not at every app start, in the app's language: Whisper for English
 * (about 160 MB), the small Hindi model for Hindi (about 28 MB). Asking for
 * the other language frees the first (one model in memory at a time).
 *
 * Whisper is about 160 MB of weights. Loading it 3 seconds after every
 * start held that memory for the whole session, on phones with 2–3 GB of RAM,
 * even for people who never tap the mic. Now:
 *
 * - `ensureSpeechModel(lang)` loads it on the first tap on the mic (one load
 *   at a time, however many callers) and resolves true once voice search can
 *   start. The Hindi model then gets the person's own words (VoiceHotwords).
 * - Someone who has used voice search before gets it loaded shortly after
 *   start, as before, so their mic answers at once (`warmUpForVoiceUsers`).
 * - While it is loaded, indexing frees its own models and waits
 *   (ModelMemory.holdForSpeech): Whisper on top of the photo readers took the
 *   app to 1.15 GB on a phone. When indexing is waiting for it, the model is
 *   freed a minute after the last voice search instead of five, and at once
 *   when Android says memory is low (never mid-recording).
 *
 * A plain TypeScript singleton (no React), like IndexingService: hooks and
 * screens subscribe to its state.
 */
import { NativeModules } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppLogger } from '../utils/AppLogger';
import { refreshHotwordsIfStale } from './VoiceHotwords';
import { holdForSpeech, isIndexingWaiting, onIndexingWaiting, onMemoryLow } from './ModelMemory';

/** idle: not loaded yet, loads on first use. failed: the last load did not work. */
export type SpeechModelState = 'idle' | 'loading' | 'ready' | 'failed';

/** The language voice search listens in: the app's language. */
export type VoiceLanguage = 'en' | 'hi';

/** Set once this person has used voice search. */
export const VOICE_USED_KEY = 'pinpointer.voice.used';

/**
 * The model is freed after this long without voice search: Whisper took the
 * app from 621 MB to 1,151 MB on a phone and never gave it back. The next tap
 * on the mic loads it again (about 4 s, "Getting voice search ready…").
 */
export const SPEECH_IDLE_UNLOAD_MS = 5 * 60 * 1000;
/** …and after this long when indexing is waiting for the memory it holds. */
export const SPEECH_IDLE_UNLOAD_WHILE_INDEXING_MS = 60 * 1000;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let lastUsedAt = 0;

const freeModel = async (why: string) => {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  if (state !== 'ready' || loading) return;
  try {
    const freed = await NativeModules.SherpaOnnxModule.releaseSTT?.();
    if (freed === false) {
      // Recording right now: the countdown starts again, so it is never left loaded for good.
      noteSpeechUsed();
      return;
    }
    loadedLang = null;
    setState('idle');
    AppLogger.info('SpeechModel', `Speech model freed ${why}`);
    await holdForSpeech(false);
  } catch (e) {
    AppLogger.warn('SpeechModel', 'Speech model unload failed', e);
  }
};

const idleDelay = () => (isIndexingWaiting() ? SPEECH_IDLE_UNLOAD_WHILE_INDEXING_MS : SPEECH_IDLE_UNLOAD_MS);

/** (Re)starts the idle countdown from the last use, shorter while indexing waits. */
const scheduleIdleUnload = () => {
  if (idleTimer) clearTimeout(idleTimer);
  const delay = idleDelay();
  idleTimer = setTimeout(
    () => freeModel(`after ${delay / 60000} minute${delay === 60000 ? '' : 's'} without voice search`),
    Math.max(0, lastUsedAt + delay - Date.now()),
  );
};

/** Voice search just used the model: restart the idle countdown. */
const noteSpeechUsed = () => {
  lastUsedAt = Date.now();
  scheduleIdleUnload();
};

let memoryHooked = false;

/** Indexing waiting for the memory makes the countdown shorter; low memory frees the model now. */
const hookIntoModelMemory = () => {
  if (memoryHooked) return;
  memoryHooked = true;
  onIndexingWaiting(() => {
    if (state === 'ready' && !loading && idleTimer) scheduleIdleUnload();
  });
  onMemoryLow(() => {
    freeModel('because memory is low').catch(() => undefined);
  });
};

let state: SpeechModelState = 'idle';
let loading: Promise<boolean> | null = null;
/** The language of the loaded model, and of the one loading. */
let loadedLang: VoiceLanguage | null = null;
let loadingLang: VoiceLanguage | null = null;
const listeners = new Set<(state: SpeechModelState) => void>();

const setState = (next: SpeechModelState) => {
  if (next === state) return;
  state = next;
  listeners.forEach((listener) => {
    try {
      listener(next);
    } catch (e) {
      AppLogger.warn('SpeechModel', 'Listener failed', e);
    }
  });
};

export const getSpeechModelState = (): SpeechModelState => state;

/** True when voice search can start in `lang` right away. */
export const isSpeechModelReady = (lang: VoiceLanguage): boolean => state === 'ready' && loadedLang === lang;

/** Listen for state changes. Returns an unsubscribe function. */
export const subscribeSpeechModel = (listener: (state: SpeechModelState) => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/**
 * Loads the speech model for `lang` unless it is loaded already. Resolves true
 * when voice search can start, false when the model could not be loaded (a
 * later call tries again).
 */
export const ensureSpeechModel = (lang: VoiceLanguage = 'en'): Promise<boolean> => {
  if (isSpeechModelReady(lang)) {
    noteSpeechUsed();
    if (lang === 'hi') refreshHotwordsIfStale();
    return Promise.resolve(true);
  }
  if (loading) {
    if (loadingLang === lang) return loading;
    // The other language is loading: let it finish, then load this one.
    return loading.then(() => ensureSpeechModel(lang));
  }
  setState('loading');
  loadingLang = lang;
  hookIntoModelMemory();
  loading = (async () => {
    try {
      // Indexing lets go of its models first, so they and this one are never loaded together.
      await holdForSpeech(true);
      AppLogger.info('SpeechModel', `Loading the speech model (${lang === 'hi' ? 'Hindi' : 'Whisper Base'})...`);
      await NativeModules.SherpaOnnxModule.initSTT(lang);
      loadedLang = lang;
      setState('ready');
      noteSpeechUsed();
      if (lang === 'hi') refreshHotwordsIfStale();
      return true;
    } catch (error) {
      AppLogger.error('SpeechModel', 'Failed to load the speech model', error);
      loadedLang = null;
      setState('failed');
      await holdForSpeech(false);
      return false;
    } finally {
      loading = null;
      loadingLang = null;
    }
  })();
  return loading;
};

/** Frees the speech model now (unless it is recording). The bench's memory check uses it. */
export const releaseSpeechModel = (): Promise<void> => freeModel('on request');

/** Remembers that this person uses voice search (see `warmUpForVoiceUsers`). */
export const noteVoiceSearchUsed = async (): Promise<void> => {
  try {
    await AsyncStorage.setItem(VOICE_USED_KEY, '1');
  } catch (e) {
    AppLogger.warn('SpeechModel', 'Could not remember voice search use', e);
  }
};

/**
 * Loads the model ahead of the first tap, only for people who have used
 * voice search before. Resolves true when a load was started.
 */
export const warmUpForVoiceUsers = async (lang: VoiceLanguage = 'en'): Promise<boolean> => {
  try {
    if ((await AsyncStorage.getItem(VOICE_USED_KEY)) !== '1') return false;
  } catch (e) {
    AppLogger.warn('SpeechModel', 'Could not read voice search use', e);
    return false;
  }
  ensureSpeechModel(lang).catch(() => undefined);
  return true;
};

/** @internal Test helper. */
export const __resetSpeechModel = () => {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  lastUsedAt = 0;
  memoryHooked = false;
  state = 'idle';
  loading = null;
  loadedLang = null;
  loadingLang = null;
  listeners.clear();
};

import { Platform } from 'react-native';
import RNFS from 'react-native-fs';
import { areClipModelsAvailable } from '../EmbeddingService';

const setOS = (os: 'android' | 'ios') => Object.defineProperty(Platform, 'OS', { value: os, configurable: true, writable: true });
const existsAssets = RNFS.existsAssets as jest.Mock;

describe('areClipModelsAvailable', () => {
  const realOS = Platform.OS;
  beforeEach(() => {
    setOS('android');
    existsAssets.mockReset().mockResolvedValue(true);
  });
  afterAll(() => setOS(realOS as 'android' | 'ios'));

  it('is true when both photo search models ship in the app', async () => {
    await expect(areClipModelsAvailable()).resolves.toBe(true);
    expect(existsAssets).toHaveBeenCalledWith('models/photo/image_encoder_int8.onnx');
    expect(existsAssets).toHaveBeenCalledWith('models/photo/text_encoder_int8.onnx');
  });

  it('is false when one is missing', async () => {
    existsAssets.mockImplementation(async (path: string) => !path.includes('text_encoder'));
    await expect(areClipModelsAvailable()).resolves.toBe(false);
  });

  it('is false when the check itself fails', async () => {
    existsAssets.mockRejectedValue(new Error('no assets'));
    await expect(areClipModelsAvailable()).resolves.toBe(false);
  });

  it('trusts the native module off Android', async () => {
    setOS('ios');
    await expect(areClipModelsAvailable()).resolves.toBe(true);
    expect(existsAssets).not.toHaveBeenCalled();
  });
});

describe('areClipModelsAvailable without the native module', () => {
  it('is false', async () => {
    // isolateModules, not resetModules: the other tests keep the modules they were written against.
    let fresh!: typeof import('../EmbeddingService');
    let NativeModules!: Record<string, unknown>;
    let saved: unknown;
    jest.isolateModules(() => {
      NativeModules = require('react-native').NativeModules;
      saved = NativeModules.MobileCLIPModule;
      delete NativeModules.MobileCLIPModule;
      fresh = require('../EmbeddingService');
    });
    try {
      await expect(fresh.areClipModelsAvailable()).resolves.toBe(false);
    } finally {
      NativeModules.MobileCLIPModule = saved;
    }
  });
});

describe('text model lifetime', () => {
  const { NativeModules } = require('react-native');
  const clip = () => NativeModules.MobileCLIPModule as Record<string, jest.Mock>;
  // The cache and the countdown are module-level: reset them per test.
  const svc = jest.requireActual('../EmbeddingService') as typeof import('../EmbeddingService');

  beforeEach(() => {
    jest.useFakeTimers();
    svc.__resetTextModelState();
    svc.__clearTextCache();
    clip().warmUpText.mockClear().mockResolvedValue(true);
    clip().unloadText.mockClear().mockResolvedValue(true);
    clip().encodeText.mockClear().mockResolvedValue([0.1, 0.2]);
  });

  afterEach(() => {
    svc.__resetTextModelState();
    jest.useRealTimers();
  });

  it('is not loaded until search warms it up, then tells listeners', async () => {
    const ready = jest.fn();
    svc.onTextModelReady(ready);
    expect(svc.isTextModelReady()).toBe(false);
    await svc.warmUpText();
    expect(svc.isTextModelReady()).toBe(true);
    expect(ready).toHaveBeenCalledTimes(1);
    // Already loaded: warming up again doesn't announce it again.
    await svc.warmUpText();
    expect(ready).toHaveBeenCalledTimes(1);
  });

  it('frees the model after 10 minutes without a search', async () => {
    await svc.warmUpText();
    await jest.advanceTimersByTimeAsync(svc.TEXT_IDLE_UNLOAD_MS - 1000);
    expect(clip().unloadText).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1000);
    expect(clip().unloadText).toHaveBeenCalledTimes(1);
    expect(svc.isTextModelReady()).toBe(false);
  });

  it('each search restarts the 10 minutes, even one answered from the cache', async () => {
    await svc.encodeText('cat');
    await jest.advanceTimersByTimeAsync(9 * 60 * 1000);
    await svc.encodeText('dog');
    await jest.advanceTimersByTimeAsync(9 * 60 * 1000);
    await svc.encodeText('cat'); // cached: no model call, still counts as a search
    expect(clip().encodeText).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(9 * 60 * 1000);
    expect(clip().unloadText).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(60 * 1000);
    expect(clip().unloadText).toHaveBeenCalledTimes(1);
  });

  it('the next search after an unload loads it again and tells listeners again', async () => {
    const ready = jest.fn();
    svc.onTextModelReady(ready);
    await svc.encodeText('cat');
    await jest.advanceTimersByTimeAsync(svc.TEXT_IDLE_UNLOAD_MS);
    expect(svc.isTextModelReady()).toBe(false);
    await svc.encodeText('bill');
    expect(svc.isTextModelReady()).toBe(true);
    expect(ready).toHaveBeenCalledTimes(2);
  });

  it('a cached query after an unload does not start a countdown for a model that is not there', async () => {
    await svc.encodeText('cat');
    await jest.advanceTimersByTimeAsync(svc.TEXT_IDLE_UNLOAD_MS);
    await svc.encodeText('cat');
    await jest.advanceTimersByTimeAsync(svc.TEXT_IDLE_UNLOAD_MS);
    expect(clip().unloadText).toHaveBeenCalledTimes(1);
  });

  it('frees the model at once when Android says memory is low; the next search loads it again', async () => {
    const memory = jest.requireActual('../ModelMemory') as typeof import('../ModelMemory');
    memory.__resetModelMemory();
    svc.__resetTextModelState();
    await svc.warmUpText();
    memory.noteMemoryLow('test');
    await jest.advanceTimersByTimeAsync(0);
    expect(clip().unloadText).toHaveBeenCalledTimes(1);
    expect(svc.isTextModelReady()).toBe(false);

    // the countdown it had is gone with it
    await jest.advanceTimersByTimeAsync(svc.TEXT_IDLE_UNLOAD_MS);
    expect(clip().unloadText).toHaveBeenCalledTimes(1);

    await svc.encodeText('bill');
    expect(svc.isTextModelReady()).toBe(true);
    memory.__resetModelMemory();
  });

  it('copes with an older app build without unloadText, and with an unload error', async () => {
    const saved = clip().unloadText;
    delete (NativeModules.MobileCLIPModule as Record<string, unknown>).unloadText;
    try {
      await svc.warmUpText();
      await jest.advanceTimersByTimeAsync(svc.TEXT_IDLE_UNLOAD_MS);
      expect(svc.isTextModelReady()).toBe(false);
    } finally {
      NativeModules.MobileCLIPModule.unloadText = saved;
    }
    clip().unloadText.mockRejectedValue(new Error('busy'));
    await svc.warmUpText();
    await jest.advanceTimersByTimeAsync(svc.TEXT_IDLE_UNLOAD_MS);
    expect(svc.isTextModelReady()).toBe(false);
  });
});

describe('the image model takes turns with the photo readers', () => {
  const { NativeModules } = require('react-native');
  const svc = jest.requireActual('../EmbeddingService') as typeof import('../EmbeddingService');
  const memory = jest.requireActual('../ModelMemory') as typeof import('../ModelMemory');
  const release = jest.fn(async () => true);
  const encodeImage = () => NativeModules.MobileCLIPModule.encodeImage as jest.Mock;

  beforeEach(() => {
    memory.__resetModelMemory();
    release.mockClear();
    NativeModules.PhotoReader = { release };
    encodeImage().mockClear().mockResolvedValue(new Array(512).fill(0.1));
  });
  afterEach(() => {
    delete NativeModules.PhotoReader;
    memory.__resetModelMemory();
  });

  it('frees the readers before the first vector after reading, and not again for the rest of the round', async () => {
    await memory.claimModels('labels'); // a round's photos were just read; the labeler was last

    const first = await svc.encodeImage('file:///a.jpg');
    await svc.encodeImage('file:///b.jpg');

    expect(first).toBeInstanceOf(Float32Array);
    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(['labels']);
    expect(release.mock.invocationCallOrder[0]).toBeLessThan(encodeImage().mock.invocationCallOrder[0]);
    expect(encodeImage()).toHaveBeenCalledTimes(2);
  });

  it('a failed encode still returns null', async () => {
    encodeImage().mockRejectedValueOnce(new Error('no model'));
    await expect(svc.encodeImage('file:///a.jpg')).resolves.toBeNull();
  });
});

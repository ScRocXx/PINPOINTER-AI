/**
 * jest.setup.js — global test setup for PinPointer.AI
 *
 * Runs before every test file (after the react-native preset setup).
 * Stubs the native modules the app reaches via `NativeModules` from
 * 'react-native'. Package-level native modules (ML Kit, RNFS, SQLite…)
 * are mocked via root __mocks__/ files, which jest applies automatically.
 */

global.__DEV__ = true;

// jest-native matchers (toHaveTextContent, toHaveProp, …) — optional but handy
try {
  require('@testing-library/jest-native/extend-expect');
} catch (_) {
  // @testing-library/jest-native not installed; matchers unavailable
}

// ─── NativeModules stubs ─────────────────────────────────────────────────────
// These mirror the REAL native surface used in src/:
//   EmbeddingService  → MobileCLIPModule.encodeImage / encodeText
//   ModelMemory       → MobileCLIPModule.unloadVision (PhotoReader is set per test)
//   DocumentPipeline  → NativePdfModule.getPdfInfo / rasterizePages / cleanupCache
//   ModelService, useVoiceRecording → SherpaOnnxModule (STT)
//   ForegroundIndexing, NotificationAccess, KeepWorkingGuide → IndexingForeground
//   useDocumentSync, usePinpointer, screens → StorageModule
const { NativeModules } = require('react-native');

Object.assign(NativeModules, {
  MobileCLIPModule: {
    encodeImage: jest.fn(async () => []),
    encodeText: jest.fn(async () => []),
    warmUpText: jest.fn(async () => true),
    unloadText: jest.fn(async () => true),
    unloadVision: jest.fn(async () => true),
  },
  NativePdfModule: {
    getPdfInfo: jest.fn(async () => ({ pageCount: 0, title: '' })),
    rasterizePages: jest.fn(async () => []),
    cleanupCache: jest.fn(async () => {}),
  },
  SherpaOnnxModule: {
    initSTT: jest.fn(async () => true),
    startRecognition: jest.fn(async () => true),
    stopRecognition: jest.fn(async () => ({ text: '' })),
    cancelRecognition: jest.fn(async () => true),
    setHotwords: jest.fn(async (own, builtIn) => own.length + (builtIn ? builtIn.length : 0)),
    releaseSTT: jest.fn(async () => true),
  },
  IndexingScheduler: {
    schedule: jest.fn(async () => true),
    cancel: jest.fn(async () => true),
    isScheduled: jest.fn(async () => true),
    getDeviceState: jest.fn(async () => ({ batteryPct: 80, charging: true, temperatureC: 33, thermalStatus: 0, lowMemory: false, availMemMb: 1200 })),
    // IndexingRecovery, RunLog → ProcessExit
    processId: jest.fn(() => 4242),
    howProcessEnded: jest.fn(async () => ({ bootedAt: 0, reason: null, at: null, status: null, importance: null, description: null })),
  },
  // ForegroundIndexing, NotificationAccess, KeepWorkingGuide → IndexingForegroundModule
  IndexingForeground: {
    start: jest.fn(async () => true),
    update: jest.fn(),
    setAwake: jest.fn(),
    stop: jest.fn(),
    // the ways back into indexing (IndexingWork, KeepReadingNote)
    setTexts: jest.fn(),
    setWorkLeft: jest.fn(),
    offerKeepReading: jest.fn(),
    notificationsShown: jest.fn(async () => true),
    openNotificationSettings: jest.fn(async () => true),
    // KeepWorkingGuide: battery saving and Android's battery list
    batteryUnrestricted: jest.fn(async () => false),
    openBatteryList: jest.fn(async () => true),
  },
  StorageModule: {
    openPDF: jest.fn(),
    shareImage: jest.fn(),
    openAllFilesAccessSettings: jest.fn(),
    hasAllFilesAccess: jest.fn(async () => true),
    fileState: jest.fn(async () => 'present'),
  },
});

// Suppress noisy React Native warnings that drown out real test output,
// while still letting genuine errors through.
const originalWarn = console.warn;
console.warn = (...args) => {
  const msg = String(args[0] ?? '');
  if (
    msg.includes('Animated: `useNativeDriver`') ||
    msg.includes('componentWillReceiveProps') ||
    msg.includes('VirtualizedLists should never be nested')
  ) {
    return;
  }
  originalWarn(...args);
};

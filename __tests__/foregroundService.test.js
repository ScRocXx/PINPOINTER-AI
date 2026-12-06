/* eslint-env jest, node */
/**
 * Indexing goes on after the person leaves the app through a foreground
 * service (IndexingForegroundService.kt) driven from JS
 * (src/services/ForegroundIndexing.ts). The two halves meet through names
 * and the manifest, which nothing else checks before a phone would:
 * Android 14+ refuses a foreground service whose type isn't declared with
 * its permission, and a task key that doesn't match leaves JS timers
 * stopped in the background.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
const KOTLIN = 'android/app/src/main/java/com/pinpointer/app/';
const manifest = read('android/app/src/main/AndroidManifest.xml');
const service = read(`${KOTLIN}IndexingForegroundService.kt`);
const controller = read('src/services/ForegroundIndexing.ts');

const kotlinConst = (source, name) => source.match(new RegExp(`const val ${name} = "([^"]+)"`))?.[1];
const tsConst = (source, name) => source.match(new RegExp(`export const ${name} = '([^']+)'`))?.[1];

test('the manifest declares the service, both types and their permissions', () => {
  const entry = manifest.match(/<service\s+android:name="\.IndexingForegroundService"[^>]*\/>/)?.[0];
  expect(entry).toBeDefined();
  expect(entry).toMatch(/android:foregroundServiceType="dataSync\|mediaProcessing"/);
  expect(entry).toMatch(/android:exported="false"/);
  for (const permission of [
    'FOREGROUND_SERVICE',
    'FOREGROUND_SERVICE_DATA_SYNC',
    'FOREGROUND_SERVICE_MEDIA_PROCESSING',
    'POST_NOTIFICATIONS',
    'WAKE_LOCK',
  ]) {
    expect(manifest).toMatch(new RegExp(`<uses-permission android:name="android\\.permission\\.${permission}" />`));
  }
});

test('Kotlin and JS agree on the headless task and the event', () => {
  expect(kotlinConst(service, 'TASK_KEY')).toBe(tsConst(controller, 'KEEP_TASK_KEY'));
  expect(kotlinConst(service, 'EVENT')).toBe(tsConst(controller, 'FOREGROUND_EVENT'));
  // and index.js registers that task
  expect(read('index.js')).toMatch(/registerHeadlessTask\(KEEP_TASK_KEY, \(\) => runKeepAliveTask\)/);
});

test('the module is registered, and the service starts with a type on Android 10+', () => {
  expect(read(`${KOTLIN}IndexingSchedulerPackage.kt`)).toMatch(/IndexingForegroundModule\(reactContext\)/);
  expect(service).toMatch(/startForeground\(NOTIFICATION_ID, notification, type\)/);
  expect(read(`${KOTLIN}ForegroundNote.kt`)).toMatch(/sdk >= 35 -> ServiceInfo\.FOREGROUND_SERVICE_TYPE_MEDIA_PROCESSING/);
});

test('the notification is quiet: low importance, no sound, only alerts once', () => {
  expect(service).toMatch(/NotificationManager\.IMPORTANCE_LOW/);
  expect(service).toMatch(/setSound\(null, null\)/);
  expect(service).toMatch(/setOnlyAlertOnce\(true\)/);
  expect(fs.existsSync(path.join(ROOT, 'android/app/src/main/res/drawable/ic_notification.xml'))).toBe(true);
});

test('the charging-time job leaves the work to the service while it runs', () => {
  expect(read(`${KOTLIN}IndexingJobService.kt`)).toMatch(/IndexingForegroundService\.instance\?\.inForeground == true/);
});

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

// ─── The ways back in after work was cut short (plan step 4, CarryOn.kt) ─────

test('the service is sticky and carries on when Android starts it again (no intent) or a resume asks', () => {
  expect(service).toMatch(/return START_STICKY/);
  expect(service).toMatch(/val resuming = intent == null \|\| intent\.action == ACTION_RESUME/);
  // the JS task is told to pick the work up again
  expect(service).toMatch(/putBoolean\("resume", resume\)/);
  expect(controller).toMatch(/data\?\.resume/);
  // a refused start or Android's daily limit leaves the note
  expect(service.match(/KeepReadingNote\.offer\(this\)/g)?.length).toBeGreaterThanOrEqual(2);
});

test('the manifest declares the restart receiver: only the system reaches it', () => {
  const entry = manifest.match(/<receiver\s+android:name="\.IndexingBootReceiver"[\s\S]*?<\/receiver>/)?.[0];
  expect(entry).toBeDefined();
  expect(entry).toMatch(/android:exported="false"/);
  expect(entry).toMatch(/android\.intent\.action\.BOOT_COMPLETED/);
  expect(entry).toMatch(/android\.intent\.action\.MY_PACKAGE_REPLACED/);
  expect(manifest).toMatch(/<uses-permission android:name="android\.permission\.RECEIVE_BOOT_COMPLETED" \/>/);
  const receiver = read(`${KOTLIN}IndexingBootReceiver.kt`);
  expect(receiver).toMatch(/IndexingWork\.shouldResume\(context\)/);
  expect(receiver).toMatch(/IndexingWork\.dailyTimeUsedUp\(context\)/);
});

test('the charging-time job waits while the person has paused, and hands cut-short work to the service when Android allows', () => {
  const job = read(`${KOTLIN}IndexingJobService.kt`);
  expect(job).toMatch(/IndexingWork\.isPausedByPerson\(this\)/);
  expect(job).toMatch(/IndexingWork\.mayStartFromBackground\(this\)/);
  expect(job).toMatch(/IndexingForegroundService\.resume\(this, /);
});

test("only Pause holds the work: the ways back in don't read Android's exit record (before Android 14 an app update is recorded as the person's stop)", () => {
  for (const file of ['IndexingWork.kt', 'IndexingBootReceiver.kt', 'KeepReadingNote.kt', 'IndexingJobService.kt', 'CarryOn.kt']) {
    expect(read(`${KOTLIN}${file}`)).not.toMatch(/getHistoricalProcessExitReasons|REASON_USER_REQUESTED|"user-requested"/);
  }
});

test('opening the app lifts a pause, and a tap on the note starts the work again', () => {
  const activity = read(`${KOTLIN}MainActivity.kt`);
  const onResume = activity.match(/override fun onResume\(\) \{[\s\S]*?\n {2}\}/)?.[0];
  expect(onResume).toMatch(/IndexingWork\.appOpened\(this\)/);
  expect(onResume).toMatch(/KeepReadingNote\.cancel\(this\)/);
  expect(onResume).toMatch(/IndexingForegroundService\.resumeIfAsked\(this\)/);
  const note = read(`${KOTLIN}KeepReadingNote.kt`);
  expect(note).toMatch(/putExtra\(EXTRA_KEEP_READING, true\)/);
  // PendingIntents that differ only in extras are one: the note's must not be the progress note's (0)
  expect(note).toMatch(/private const val REQUEST_CODE = 2/);
  expect(note).toMatch(/setAutoCancel\(true\)/);
});

test('JS uses the module methods Kotlin has', () => {
  const module = read(`${KOTLIN}IndexingForegroundModule.kt`);
  for (const method of [
    'start', 'update', 'setAwake', 'stop', 'setTexts', 'setWorkLeft', 'offerKeepReading',
    'notificationsShown', 'openNotificationSettings', 'batteryUnrestricted', 'openBatteryList',
  ]) {
    expect(module).toMatch(new RegExp(`@ReactMethod\\s+fun ${method}\\(`));
  }
  const guide = read('src/utils/KeepWorkingGuide.ts');
  expect(guide).toMatch(/native\(\)\?\.batteryUnrestricted\?\.\(\)/);
  expect(guide).toMatch(/native\(\)\?\.openBatteryList\?\.\(\)/);
  expect(controller).toMatch(/native\(\)\?\.setTexts\(/);
  const task = read('src/services/BackgroundIndexingTask.ts');
  expect(task).toMatch(/module\.setWorkLeft\?\.\(false\)/);
  expect(controller).toMatch(/native\(\)\?\.setWorkLeft\(left\)/);
  expect(controller).toMatch(/tellWorkLeft\(true\)/);
  expect(controller).toMatch(/tellWorkLeft\(false\)/);
  expect(task).toMatch(/module\.offerKeepReading\?\.\(\)/);
});

test("the person turns battery saving off in Android's own list: Pinpointer never asks for it (Play's rules)", () => {
  expect(manifest).not.toMatch(/REQUEST_IGNORE_BATTERY_OPTIMIZATIONS/);
  const module = read(`${KOTLIN}IndexingForegroundModule.kt`);
  expect(module).toMatch(/Settings\.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS/);
  expect(module).not.toMatch(/ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS/);
});

test("native's fallback words are the app's own (English and Hindi)", () => {
  const { en, hi } = require('../src/i18n/strings');
  const carryOn = read(`${KOTLIN}CarryOn.kt`);
  const block = name => carryOn.match(new RegExp(`val ${name} = CarryOnTexts\\(([\\s\\S]*?)\\n        \\)`))?.[1];
  const field = (text, key) => text.match(new RegExp(`${key} = "([^"]*)"`))?.[1];
  const keys = {
    channel: 'notify.channel',
    title: 'progress.photosTitle',
    pause: 'progress.pause',
    keepTitle: 'notify.keepTitle',
    keepText: 'notify.keepText',
  };
  for (const [name, strings] of [['ENGLISH', en], ['HINDI', hi]]) {
    const text = block(name);
    expect(text).toBeDefined();
    for (const [key, stringKey] of Object.entries(keys)) {
      expect([name, key, field(text, key)]).toEqual([name, key, strings[stringKey]]);
    }
  }
});

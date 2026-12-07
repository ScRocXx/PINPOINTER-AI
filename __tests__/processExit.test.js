/**
 * Android's exit reasons travel from Kotlin (ExitReasons.kt) to JS
 * (ProcessExit.ts) by name: both lists must hold the same names, or a reason
 * would read as "unknown" and count against a file it shouldn't.
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const kotlin = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/pinpointer/app/ExitReasons.kt'), 'utf8');
const js = fs.readFileSync(path.join(root, 'src/services/ProcessExit.ts'), 'utf8');

const kotlinNames = () => [...kotlin.matchAll(/-> "([a-z-]+)"/g)].map((m) => m[1]);
const jsNames = () => {
  const list = js.match(/EXIT_REASONS = \[([\s\S]*?)\] as const/);
  return [...list[1].matchAll(/'([a-z-]+)'/g)].map((m) => m[1]);
};

test('every reason Kotlin names is one JS knows, and the other way round', () => {
  expect(kotlinNames().length).toBeGreaterThanOrEqual(17);
  expect([...new Set(kotlinNames())].sort()).toEqual([...new Set(jsNames())].sort());
});

test('the scheduler module answers how a process ended, and its id synchronously', () => {
  const module = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/pinpointer/app/IndexingSchedulerModule.kt'), 'utf8');
  expect(module).toMatch(/@ReactMethod\(isBlockingSynchronousMethod = true\)\s+fun processId\(\): Double/);
  expect(module).toMatch(/@ReactMethod\s+fun howProcessEnded\(pid: Double, promise: Promise\)/);
  expect(module).toContain('getHistoricalProcessExitReasons(null, pid.toInt(), 1)');
});

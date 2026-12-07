/* eslint-env jest, node */
/**
 * The app promises "Works without internet. Nothing leaves your phone." ML Kit
 * merges android.permission.INTERNET in and sends usage logs with it (the phone
 * bench measured ~86 KB sent in a week). The main manifest must strip it; only
 * debug builds (Metro) may have it.
 */
const fs = require('fs');
const path = require('path');

const read = p => fs.readFileSync(path.join(__dirname, '..', 'android', 'app', 'src', p), 'utf8');

test('the main manifest removes INTERNET that libraries merge in', () => {
  expect(read('main/AndroidManifest.xml')).toMatch(
    /<uses-permission\s+android:name="android\.permission\.INTERNET"\s+tools:node="remove"\s*\/>/,
  );
});

test('only the debug manifest asks for INTERNET (for Metro)', () => {
  expect(read('debug/AndroidManifest.xml')).toMatch(/android\.permission\.INTERNET"\s+tools:node="replace"/);
});

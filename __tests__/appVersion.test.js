/* eslint-env jest, node */
/**
 * Settings shows package.json's version; Android (and the Play listing) show
 * build.gradle's versionName. The phone bench found "Version 1.0.0" in the
 * app and "1.0" in Android's App info: keep them the same.
 */
const fs = require('fs');
const path = require('path');

test('build.gradle versionName matches package.json version', () => {
  const gradle = fs.readFileSync(path.join(__dirname, '..', 'android', 'app', 'build.gradle'), 'utf8');
  const { version } = require('../package.json');
  expect(gradle.match(/versionName\s+"([^"]+)"/)?.[1]).toBe(version);
});

/* eslint-env jest, node */
/**
 * Nothing of Pinpointer's may leave the phone through Android: not by cloud
 * backup, not by moving to a new phone (device-to-device transfer). The index
 * holds what every photo and paper says; search history and stars are there
 * too. allowBackup="false" stops cloud backup, but on some phone makers'
 * Android 12+ builds not the transfer, and a rules file without a
 * <device-transfer> section transfers everything. So the manifest also points
 * at rules that exclude every place an app keeps files.
 */
const fs = require('fs');
const path = require('path');

const res = p => fs.readFileSync(path.join(__dirname, '..', 'android', 'app', 'src', 'main', p), 'utf8');
const manifest = res('AndroidManifest.xml');
const application = manifest.match(/<application\b[^>]*>/)[0];

/** Every place an app keeps files, in Android's backup rule words. */
const DOMAINS = ['root', 'file', 'database', 'sharedpref', 'external', 'device_root', 'device_file', 'device_database', 'device_sharedpref'];

/** The rules inside one section of a rules file, without the XML comments. */
const section = (xml, tag) => {
  const body = xml.replace(/<!--[\s\S]*?-->/g, '').match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  return body ? body[1] : null;
};

const excludesEverything = (rules) => {
  expect(rules).not.toBeNull();
  expect(rules).not.toMatch(/<include\b/);
  for (const domain of DOMAINS) {
    expect(rules).toMatch(new RegExp(`<exclude\\s+domain="${domain}"\\s+path="\\."\\s*/>`));
  }
};

test('backup is off, and the manifest wins over libraries that turn it on', () => {
  expect(application).toMatch(/android:allowBackup="false"/);
  expect(application).toMatch(/tools:replace="[^"]*android:allowBackup/);
});

test('Android 12+: cloud backup and phone-to-phone transfer take no file', () => {
  expect(application).toMatch(/android:dataExtractionRules="@xml\/data_extraction_rules"/);
  expect(application).toMatch(/tools:replace="[^"]*android:dataExtractionRules/);
  const rules = res('res/xml/data_extraction_rules.xml');
  excludesEverything(section(rules, 'cloud-backup'));
  excludesEverything(section(rules, 'device-transfer'));
});

test('Android 11 and older: the backup rules take no file either', () => {
  expect(application).toMatch(/android:fullBackupContent="@xml\/backup_rules"/);
  expect(application).toMatch(/tools:replace="[^"]*android:fullBackupContent/);
  excludesEverything(section(res('res/xml/backup_rules.xml'), 'full-backup-content'));
});

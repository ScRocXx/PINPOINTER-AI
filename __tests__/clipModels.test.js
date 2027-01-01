/* eslint-env jest, node */
/**
 * The photo search model is gitignored and made by hand
 * (scripts/export_photo_model.py), so a wrong or stale export can end up in an
 * APK unnoticed. On the phone bench one did: an all-INT8 image encoder of the
 * old model whose vectors were close to noise ("dog" found handwriting and
 * selfies), hidden by the look-alike cutoff letting almost nothing in.
 *
 * The size checks run only where the model is present (a build machine).
 * After a deliberate change to the export, update the ranges here and
 * CURRENT_EMBED_MODEL (src/database/fileState.ts) together.
 */
const fs = require('fs');
const path = require('path');

const ANDROID_APP = path.join(__dirname, '..', 'android', 'app');
const ASSETS = path.join(ANDROID_APP, 'src', 'main', 'assets');
const DIR = path.join(ASSETS, 'models', 'photo');
const MB = 1e6;
const EXPECTED = {
  'image_encoder_int8.onnx': [25 * MB, 35 * MB], // 29.1 MB
  'text_encoder_int8.onnx': [60 * MB, 70 * MB], // 64.3 MB
  'bpe_simple_vocab_16e6.txt': [3 * MB, 3.5 * MB],
};

const present = fs.existsSync(path.join(DIR, 'image_encoder_int8.onnx'));

(present ? describe : describe.skip)('the photo search model in the APK assets', () => {
  test.each(Object.entries(EXPECTED))('%s is the current export (size in range)', (name, [min, max]) => {
    const size = fs.statSync(path.join(DIR, name)).size;
    expect(size).toBeGreaterThanOrEqual(min);
    expect(size).toBeLessThanOrEqual(max);
  });
});

describe('the photo search model\'s licence', () => {
  test('ships in the app, as Apache 2.0 asks', () => {
    const licence = fs.readFileSync(path.join(ASSETS, 'licenses', 'PE-Core-LICENSE.txt'), 'utf8');
    expect(licence).toMatch(/PE-Core-S16-384/);
    expect(licence).toMatch(/Apache License\s+Version 2\.0/);
  });

  test('the old model (Apple\'s MobileCLIP, research only) can\'t ship from a leftover models/clip folder', () => {
    const gradle = fs.readFileSync(path.join(ANDROID_APP, 'build.gradle'), 'utf8');
    expect(gradle).toMatch(/ignoreAssetsPattern\s+"[^"]*:!clip[:"]/);
  });
});

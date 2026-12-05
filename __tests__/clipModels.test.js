/* eslint-env jest, node */
/**
 * The CLIP models are gitignored and made by hand (scripts/export_mobileclip.py),
 * so a stale export can end up in an APK unnoticed. On the phone bench one did:
 * an all-INT8 image encoder (11.9 MB) whose vectors were close to noise ("dog"
 * found handwriting and selfies), hidden by the look-alike cutoff letting
 * almost nothing in. The current export keeps most convolutions FP32 (~28 MB).
 *
 * Runs only where the models are present (a build machine); skipped elsewhere.
 * After a deliberate change to the export, update the ranges here and
 * CURRENT_EMBED_MODEL (src/database/fileState.ts) together.
 */
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'assets', 'models', 'clip');
const MB = 1e6;
const EXPECTED = {
  'vision_encoder_int8.onnx': [20 * MB, 40 * MB], // the broken all-INT8 export was 11.9 MB
  'text_encoder_int8.onnx': [60 * MB, 75 * MB],
  'bpe_simple_vocab_16e6.txt': [3 * MB, 3.5 * MB],
};

const present = fs.existsSync(path.join(DIR, 'vision_encoder_int8.onnx'));

(present ? describe : describe.skip)('CLIP models in the APK assets', () => {
  test.each(Object.entries(EXPECTED))('%s is the current export (size in range)', (name, [min, max]) => {
    const size = fs.statSync(path.join(DIR, name)).size;
    expect(size).toBeGreaterThanOrEqual(min);
    expect(size).toBeLessThanOrEqual(max);
  });
});

/**
 * download-models.js — Build-time script to download the voice model and the sherpa-onnx AAR.
 * 
 * Downloads:
 *   1. Whisper Base (English, INT8 quantized) for STT (~160 MB, ~82 MB after
 *      `python scripts/shrink_whisper.py`)
 *   2. sherpa-onnx Android AAR
 * 
 * Models are placed into android/app/src/main/assets/models/
 * AAR is placed into android/app/libs/
 * 
 * Run via: node download-models.js
 * Triggered automatically by: npm postinstall
 */

const fs = require('fs');
const https = require('https');
const http = require('http');
const path = require('path');
const { execSync } = require('child_process');

// ─── Configuration ──────────────────────────────────────────────────

const SHERPA_ONNX_VERSION = '1.13.6';

const MODELS = [
    {
        name: 'sherpa-onnx AAR',
        url: `https://github.com/k2-fsa/sherpa-onnx/releases/download/v${SHERPA_ONNX_VERSION}/sherpa-onnx-${SHERPA_ONNX_VERSION}.aar`,
        dest: path.join(__dirname, 'android', 'app', 'libs', `sherpa-onnx-${SHERPA_ONNX_VERSION}.aar`),
        type: 'file',
    },
    {
        name: 'Whisper Base EN (INT8) — STT',
        url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-whisper-base.en.tar.bz2',
        extractTo: path.join(__dirname, 'android', 'app', 'src', 'main', 'assets', 'models', 'whisper'),
        type: 'archive',
        // The archive also holds the full-size model (290 MB) and test recordings.
        keep: ['base.en-encoder.int8.onnx', 'base.en-decoder.int8.onnx', 'base.en-tokens.txt'],
        after: 'Now run `python scripts/shrink_whisper.py` (needs numpy and onnx): it makes this model 78 MB smaller.',
    },
    // The photo search model (Meta's PE-Core-S16, Apache 2.0) isn't downloaded
    // here: `python scripts/export_photo_model.py` makes it and puts it in
    // android/app/src/main/assets/models/photo/.
    // TTS models removed — not needed for Pinpointer's search flow.
    // Uncomment to re-enable TTS (adds ~155 MB to APK):
    // {
    //     name: 'Piper VITS en_US-lessac-medium — English TTS',
    //     url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-piper-en_US-lessac-medium.tar.bz2',
    //     extractTo: path.join(__dirname, 'android', 'app', 'src', 'main', 'assets', 'models', 'piper'),
    //     type: 'archive',
    // },
    // {
    //     name: 'Piper VITS Hindi (pratham-medium) — Hindi TTS',
    //     url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-piper-hi_IN-pratham-medium.tar.bz2',
    //     extractTo: path.join(__dirname, 'android', 'app', 'src', 'main', 'assets', 'models', 'piper-hi'),
    //     type: 'archive',
    // },
];

// ─── Helpers ────────────────────────────────────────────────────────

function ensureDir(dirPath) {
    if (!fs.existsSync(dirPath)) {
        fs.mkdirSync(dirPath, { recursive: true });
        console.log(`  📁 Created: ${dirPath}`);
    }
}

function downloadFile(url, dest) {
    return new Promise((resolve, reject) => {
        const follow = (currentUrl, redirectCount = 0) => {
            if (redirectCount > 10) {
                reject(new Error('Too many redirects'));
                return;
            }

            const protocol = currentUrl.startsWith('https') ? https : http;
            protocol.get(currentUrl, (response) => {
                // Follow redirects (GitHub releases use 302)
                if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
                    follow(response.headers.location, redirectCount + 1);
                    return;
                }

                if (response.statusCode !== 200) {
                    reject(new Error(`HTTP ${response.statusCode} for ${currentUrl}`));
                    return;
                }

                const totalBytes = parseInt(response.headers['content-length'], 10) || 0;
                let downloadedBytes = 0;
                const file = fs.createWriteStream(dest);

                response.on('data', (chunk) => {
                    downloadedBytes += chunk.length;
                    if (totalBytes > 0) {
                        const pct = ((downloadedBytes / totalBytes) * 100).toFixed(1);
                        process.stdout.write(`\r  ⬇️  ${pct}% (${(downloadedBytes / 1024 / 1024).toFixed(1)} MB)`);
                    }
                });

                response.pipe(file);
                file.on('finish', () => {
                    file.close();
                    console.log(''); // newline after progress
                    resolve();
                });
                file.on('error', (err) => {
                    fs.unlink(dest, () => {}); // cleanup partial file
                    reject(err);
                });
            }).on('error', reject);
        };

        follow(url);
    });
}

function extractArchive(archivePath, extractTo) {
    ensureDir(extractTo);

    // Use tar to extract .tar.bz2
    try {
        execSync(`tar -xjf "${archivePath}" -C "${extractTo}" --strip-components=1`, {
            stdio: 'pipe',
        });
    } catch (err) {
        // Try without --strip-components if it fails (some archives have no top-level dir)
        try {
            execSync(`tar -xjf "${archivePath}" -C "${extractTo}"`, {
                stdio: 'pipe',
            });
        } catch (err2) {
            throw new Error(`Failed to extract ${archivePath}: ${err2.message}`);
        }
    }
}

// ─── Main ───────────────────────────────────────────────────────────

async function main() {
    console.log('\n🧠 Pinpointer Model Downloader');
    console.log('================================\n');

    for (const model of MODELS) {
        console.log(`📦 ${model.name}`);

        if (model.type === 'file') {
            // Direct file download (e.g., AAR)
            ensureDir(path.dirname(model.dest));

            if (fs.existsSync(model.dest)) {
                console.log(`  ✅ Already exists: ${path.basename(model.dest)}\n`);
                continue;
            }

            console.log(`  Downloading from: ${model.url}`);
            await downloadFile(model.url, model.dest);
            console.log(`  ✅ Saved: ${path.basename(model.dest)}\n`);

        } else if (model.type === 'archive') {
            // Download archive, extract, then delete archive
            ensureDir(model.extractTo);

            // Check if already extracted (look for any .onnx file)
            const existingFiles = fs.existsSync(model.extractTo)
                ? fs.readdirSync(model.extractTo)
                : [];
            const hasModel = existingFiles.some(f => f.endsWith('.onnx'));

            if (hasModel) {
                console.log(`  ✅ Already extracted to: ${path.basename(model.extractTo)}\n`);
                continue;
            }

            const archiveName = path.basename(model.url);
            const archivePath = path.join(__dirname, archiveName);

            console.log(`  Downloading from: ${model.url}`);
            await downloadFile(model.url, archivePath);

            console.log(`  📂 Extracting to: ${model.extractTo}`);
            extractArchive(archivePath, model.extractTo);

            // Cleanup: the archive, and what it holds that the app never opens
            fs.unlinkSync(archivePath);
            if (model.keep) {
                for (const name of fs.readdirSync(model.extractTo)) {
                    if (!model.keep.includes(name)) {
                        fs.rmSync(path.join(model.extractTo, name), { recursive: true, force: true });
                    }
                }
            }
            if (model.after) {
                console.log(`  ${model.after}`);
            }
            console.log(`  ✅ Done\n`);
        }
    }

    console.log('================================');
    console.log('✅ All models ready!\n');
}

main().catch((err) => {
    console.error(`\n❌ Model download failed: ${err.message}`);
    console.error('You can retry by running: node download-models.js\n');
    process.exit(1);
});

/**
 * BenchRunner.ts — the search bench's hands inside the app (bench builds only).
 *
 * tools/search-bench/device/bench.js drives a phone over USB: it copies test
 * photos and PDFs on, then talks to this runner through files in the app's
 * own folder (Android/data/com.pinpointer.app/files/bench/):
 *
 *   request.json   {"cmd":"status"} | {"cmd":"index"} | {"cmd":"privacy"} | {"cmd":"search","k":100} | {"cmd":"prune"}
 *                  | {"cmd":"memory","photos":60,"voice":true,"side":1024}
 *   status.json    written every few seconds: indexing progress and counts
 *   index-done.json, privacy.json (shapes of numbers the mask missed, no digits),
 *   results.jsonl + run.json + search-done.json, prune-done.json (after `clean`: rows of deleted files removed),
 *   memory-phase.json + memory-done.json (the memory check: which model is in memory when; the laptop reads the memory)
 *
 * A search runs the very steps the search screen runs (services/SearchPipeline:
 * words, typo rescue, CLIP text, look-alikes) and records what each returned
 * and how long it took, plus the raw look-alike distances for tuning. Results
 * name files, never their text: only ids of the bench's own test files
 * ("d00042") and, for the phone's own photos, "own:<file name>".
 *
 * It only starts when benchFlag.BENCH_BUILD is true (never in the repository).
 */
import RNFS from 'react-native-fs';
import { CameraRoll } from '@react-native-camera-roll/camera-roll';
import { getReadyCounts } from '../database/fileState';
import { getEmbeddingCount, lookAlikeDiagnosticsAsync } from '../database/vectors';
import { understandQuery } from '../database';
import { getDb, getReadDb } from '../database/connection';
import { IndexingService } from '../services/IndexingService';
import { encodeImage, encodeText, isTextModelReady, warmUpText, areClipModelsAvailable } from '../services/EmbeddingService';
import { NativeModules } from 'react-native';
import { claimModels, freeIndexingModels } from '../services/ModelMemory';
import { ensureSpeechModel, releaseSpeechModel } from '../services/SpeechModel';
import { LABEL_SIDE, readRound } from '../utils/VisionPipeline';
import { needsRescue, pictureQueryFor, rescueWords, withLookAlikes, wordResults } from '../services/SearchPipeline';
import { getGalleryTotalCount } from '../utils/GallerySync';
import { markFirstRunDone } from '../utils/FirstRun';
import { AppLogger } from '../utils/AppLogger';

export const BENCH_DIR = `${RNFS.ExternalDirectoryPath}/bench`;
/** Test files are named d00001.jpg, d00002_BSES_Bill_Nov2025.pdf … by the bench; anything else is the phone's own. */
const BENCH_NAME = /^(d\d{5})(?:_[^/]*)?\.(jpg|jpeg|png|pdf)$/i;
const POLL_MS = 2000;
const STATUS_EVERY_MS = 5000;

export type BenchCommand =
    | { cmd: 'status' }
    | { cmd: 'index' }
    | { cmd: 'privacy' }
    | { cmd: 'prune' }
    | { cmd: 'search'; queries?: string; k?: number }
    | { cmd: 'memory'; photos: number; voice: boolean; side: number };

/** Photos the memory check reads and encodes when the laptop doesn't say. */
const MEMORY_PHOTOS = 60;
/** The memory check also reads with the Latin reader at this size (px, longer side), to see what size costs; 0 skips it. */
const MEMORY_SIDE = 1024;

/** The command in a request file, or null when it isn't one. */
export const parseCommand = (text: string): BenchCommand | null => {
    try {
        const c = JSON.parse(text) as Partial<BenchCommand> & { cmd?: string };
        if (c.cmd === 'status' || c.cmd === 'index' || c.cmd === 'privacy' || c.cmd === 'prune') return { cmd: c.cmd };
        if (c.cmd === 'search') {
            const s = c as { queries?: unknown; k?: unknown };
            return {
                cmd: 'search',
                queries: typeof s.queries === 'string' ? s.queries : undefined,
                k: typeof s.k === 'number' && s.k > 0 ? Math.min(200, Math.floor(s.k)) : undefined,
            };
        }
        if (c.cmd === 'memory') {
            const m = c as { photos?: unknown; voice?: unknown; side?: unknown };
            return {
                cmd: 'memory',
                photos: typeof m.photos === 'number' && m.photos > 0 ? Math.min(500, Math.floor(m.photos)) : MEMORY_PHOTOS,
                voice: m.voice === true,
                side: typeof m.side === 'number' && m.side >= 0 ? Math.min(1600, Math.floor(m.side)) : MEMORY_SIDE,
            };
        }
        return null;
    } catch {
        return null;
    }
};

/** A stored path or URI as the bench names it: "d00042" for its test files, "own:IMG_1234.jpg" otherwise. */
export const benchIdOf = (filePath: string, names: ReadonlyMap<string, string>): string => {
    const name = names.get(filePath) ?? decodeURIComponent(filePath.split('/').pop() ?? filePath);
    return BENCH_NAME.exec(name)?.[1] ?? `own:${name}`;
};

/** Every gallery photo's URI → file name (stored rows hold the URI; the bench knows files by name). */
const loadNames = async (): Promise<Map<string, string>> => {
    const names = new Map<string, string>();
    let after: string | undefined;
    for (let page = 0; page < 200; page++) {
        const result = await CameraRoll.getPhotos({ first: 500, after, assetType: 'Photos', include: ['filename'] });
        for (const edge of result.edges) {
            const { uri, filename } = edge.node.image;
            if (uri && filename) names.set(uri, filename);
        }
        if (!result.page_info.has_next_page) break;
        after = result.page_info.end_cursor;
    }
    return names;
};

const write = (file: string, data: unknown) => RNFS.writeFile(`${BENCH_DIR}/${file}`, JSON.stringify(data, null, 1), 'utf8');

const writeStatus = async (extra: Record<string, unknown> = {}) => {
    const ready = getReadyCounts();
    await write('status.json', {
        at: Date.now(),
        ready,
        vectors: getEmbeddingCount(),
        indexing: IndexingService.getSnapshot(),
        textModelReady: isTextModelReady(),
        ...extra,
    });
};

const ms = (t0: number) => Date.now() - t0;

/** Index everything on the phone the way the first run does: photos, PDFs, then the CLIP backfill. */
const runIndex = async () => {
    const t0 = Date.now();
    await markFirstRunDone();
    const photos = await IndexingService.deepGallerySync();
    const tPhotos = ms(t0);
    const pdfs = await IndexingService.documentSync();
    const tPdfs = ms(t0) - tPhotos;
    await IndexingService.whenIdle();
    const embedded = await IndexingService.backfill();
    await IndexingService.whenIdle();
    await write('index-done.json', {
        at: Date.now(),
        ms: { photos: tPhotos, pdfs: tPdfs, total: ms(t0) },
        photos,
        pdfs,
        embedded,
        ready: getReadyCounts(),
        vectors: getEmbeddingCount(),
        galleryTotal: await getGalleryTotalCount(),
    });
};

/**
 * Long numbers that slipped past the mask: runs of 10-12 digit-like
 * characters (OCR reads 0 as O, 1 as l, 5 as S…) with at least 8 real digits
 * and no mask star. Only their shape is reported ("#### #### #O##"), never the
 * digits, so the result is safe to copy off the phone.
 */
const SLIP = /(?<![0-9A-Za-z*])(?:[0-9OoDQlIi|SsBZ][ -]?){9,11}[0-9OoDQlIi|SsBZ](?![0-9A-Za-z*])/g;
export const unmaskedNumberShapes = (text: string): string[] =>
    (text.match(SLIP) ?? [])
        .filter(run => (run.match(/[0-9]/g) ?? []).length >= 8 && /[0-9]/.test(run[0] + run[run.length - 1]))
        .map(run => run.replace(/[0-9]/g, '#'));

/** Scans every stored text for numbers the mask missed (bench builds only). */
const runPrivacy = async () => {
    const result = await getReadDb().execute('SELECT content FROM document_index');
    const shapes: Record<string, number> = {};
    let rows = 0;
    for (const row of (result?.rows ?? []) as Array<{ content?: string }>) {
        const found = unmaskedNumberShapes(String(row.content ?? '').split('\u2063')[0]);
        if (found.length) rows++;
        for (const shape of found) shapes[shape] = (shapes[shape] ?? 0) + 1;
    }
    await write('privacy.json', { at: Date.now(), rowsChecked: result?.rows?.length ?? 0, rowsWithUnmaskedNumbers: rows, shapes });
};

interface QueryLine { qid: string; text: string }

/** document_index id → file path, for the look-alike distances. */
const pathsOf = async (ids: number[]): Promise<Map<number, string>> => {
    const out = new Map<number, string>();
    if (ids.length === 0) return out;
    const result = await getReadDb().execute(
        `SELECT id, filePath FROM document_index WHERE id IN (${ids.map(() => '?').join(', ')})`,
        ids,
    );
    for (const row of (result?.rows ?? []) as Array<{ id: number; filePath: string }>) out.set(row.id, row.filePath);
    return out;
};

/** One search, step by step, as the search screen runs it. */
const searchOnce = async (q: QueryLine, names: ReadonlyMap<string, string>, k: number) => {
    const id = (p: string) => benchIdOf(p, names);
    const t0 = Date.now();
    let words = wordResults(q.text);
    const tWords = ms(t0);
    if (needsRescue(words)) words = (await rescueWords(q.text)) ?? words;
    const tRescue = ms(t0) - tWords;
    const meaning = understandQuery(words.query);
    const clipText = pictureQueryFor(words.query, meaning);
    const t1 = Date.now();
    const vector = clipText ? await encodeText(clipText) : null;
    const tEncode = ms(t1);
    let final = words.results;
    let look: unknown = null;
    let tLook = 0;
    if (vector) {
        const t2 = Date.now();
        final = await withLookAlikes(words.query, vector, words.results);
        tLook = ms(t2);
        const diag = await lookAlikeDiagnosticsAsync(vector, k);
        if (diag) {
            const paths = await pathsOf(diag.nearest.map(n => n.documentId));
            look = {
                photos: diag.photos,
                far: diag.farDistance,
                limit: diag.limit,
                nearest: diag.nearest.map(n => ({ id: id(paths.get(n.documentId) ?? `#${n.documentId}`), d: Math.round(n.distance * 10000) / 10000 })),
            };
        }
    }
    return {
        qid: q.qid,
        ids: final.map(d => id(d.filePath)),
        wordIds: words.results.map(d => id(d.filePath)),
        searched: words.query,
        correctedFrom: words.correctedFrom,
        dates: meaning.dates?.meaning ?? null,
        newestFirst: meaning.recency !== null,
        clipText,
        ms: { words: tWords + tRescue, rescue: tRescue, encode: tEncode, look: tLook },
        look,
    };
};

const runSearch = async (cmd: Extract<BenchCommand, { cmd: 'search' }>) => {
    const file = `${BENCH_DIR}/${cmd.queries ?? 'queries.jsonl'}`;
    const queries = (await RNFS.readFile(file, 'utf8'))
        .split('\n')
        .filter(Boolean)
        .map(line => JSON.parse(line) as QueryLine);
    const names = await loadNames();
    const clip = await areClipModelsAvailable();
    const tWarm = Date.now();
    if (clip) await warmUpText();
    const warmMs = ms(tWarm);
    const out = `${BENCH_DIR}/results.jsonl`;
    await RNFS.writeFile(out, '', 'utf8');
    let batch: string[] = [];
    for (let i = 0; i < queries.length; i++) {
        let row: unknown;
        try {
            row = await searchOnce(queries[i], names, cmd.k ?? 100);
        } catch (e) {
            row = { qid: queries[i].qid, ids: [], error: String(e) };
        }
        batch.push(JSON.stringify(row));
        if (batch.length >= 20 || i === queries.length - 1) {
            await RNFS.appendFile(out, batch.join('\n') + '\n', 'utf8');
            batch = [];
            await writeStatus({ searched: i + 1, of: queries.length });
        }
    }
    await write('run.json', { runAt: Date.now(), where: 'device', lookAlikes: clip, textModelWarmMs: warmMs, queries: queries.length, photosNamed: names.size });
    await write('search-done.json', { at: Date.now() });
};

const indexedRows = (): number => Number(getDb().executeSync('SELECT COUNT(*) AS n FROM document_index').rows?.[0]?.n ?? 0);

/**
 * After the laptop deletes the test files: take their rows out now (the charging-time
 * prune may not run for days on some phones). A check running first (one resumed at
 * start) makes the prune wait, so wait for the queue and count rows, not the return value.
 */
const runPrune = async () => {
    const before = indexedRows();
    await IndexingService.whenIdle();
    await IndexingService.pruneMissing();
    await IndexingService.whenIdle();
    await write('prune-done.json', { at: Date.now(), removed: before - indexedRows() });
};

/** How long each quiet phase of the memory check lasts: the laptop samples every 2 s. */
const MEMORY_REST_MS = 20_000;
const pause = (msWait: number) => new Promise<void>(resolve => setTimeout(resolve, msWait));

/** One reader alone, as indexing's rounds use it (VisionPipeline.readRound). */
const READ_ALONE = {
    latin: { scripts: ['latin'] },
    devanagari: { scripts: ['devanagari'] },
    labels: { scripts: [], labelBelowChars: 1, maxSide: LABEL_SIDE },
} as const;
type Reader = keyof typeof READ_ALONE;

/** Reads the photo with one reader only (the claim frees the others), at most `side` px when given. */
const readAlone = async (reader: Reader, uri: string, side?: number): Promise<boolean> => {
    const module = NativeModules.PhotoReader as { readText?: (uri: string, options: object) => Promise<unknown> } | undefined;
    if (!module?.readText) return false;
    await claimModels(reader);
    try {
        await module.readText(uri, side ? { ...READ_ALONE[reader], maxSide: side } : READ_ALONE[reader]);
        return true;
    } catch {
        return false;
    }
};

/**
 * The memory check (`bench.js memory`): what each big model costs, and that
 * they take turns. Indexing is paused first; then, with the laptop sampling
 * `dumpsys meminfo` and reading memory-phase.json:
 *
 *   rest            nothing loaded
 *   latin           the newest `photos` photos read with ML Kit's Latin reader alone
 *   devanagari      the same with the Devanagari reader alone
 *   labels          the labeler alone, on small copies (as indexing labels)
 *   latin-<side>    (unless side is 0) the Latin reader on photos drawn at most `side` px:
 *                   what the size of the photo costs
 *   reader          the photos read as indexing reads them: in a round, one model at a time
 *   clip            the same photos encoded (CLIP's image model)
 *   voice           (with `voice`) the English speech model loaded
 *
 * Each is followed by `<phase>-off`: the models freed (a release waits for
 * them to unload and collects the garbage), then 20 s of rest.
 * Stores nothing: no row is written. Only file counts and times leave the phone.
 */
const runMemory = async (cmd: Extract<BenchCommand, { cmd: 'memory' }>) => {
    IndexingService.pause();
    await IndexingService.whenIdle();
    const page = await CameraRoll.getPhotos({ first: cmd.photos, assetType: 'Photos' });
    const uris = page.edges.map(e => e.node.image.uri);
    const phases: Array<{ phase: string; ms: number; done: number }> = [];
    const phase = async (name: string, work: () => Promise<number>) => {
        await write('memory-phase.json', { at: Date.now(), phase: name });
        const t0 = Date.now();
        const done = await work();
        phases.push({ phase: name, ms: ms(t0), done });
    };
    const rest = async () => {
        await pause(MEMORY_REST_MS);
        return 0;
    };
    const each = async (work: (uri: string) => Promise<unknown>) => {
        let done = 0;
        for (const uri of uris) if (await work(uri)) done++;
        return done;
    };
    /** A phase, then everything freed and a rest. */
    const thenFree = async (name: string, work: () => Promise<number>) => {
        await phase(name, work);
        await freeIndexingModels();
        await phase(`${name}-off`, rest);
    };

    await freeIndexingModels();
    await phase('rest', rest);
    for (const reader of Object.keys(READ_ALONE) as Reader[]) {
        await thenFree(reader, () => each(uri => readAlone(reader, uri)));
    }
    if (cmd.side > 0) await thenFree(`latin-${cmd.side}`, () => each(uri => readAlone('latin', uri, cmd.side)));
    await thenFree('reader', async () => {
        let read = 0;
        await readRound(uris, (_uri, result) => {
            if (!(result instanceof Error)) read++;
        });
        return read;
    });
    await thenFree('clip', () => each(uri => encodeImage(uri)));
    if (cmd.voice) {
        await phase('voice', async () => ((await ensureSpeechModel('en')) ? 1 : 0) + (await rest()));
        await releaseSpeechModel();
        await phase('voice-off', rest);
    }
    await write('memory-phase.json', { at: Date.now(), phase: 'done' });
    await write('memory-done.json', { at: Date.now(), photos: uris.length, phases });
};

let busy = false;
/**
 * A request that didn't read as a command, left for one more look: adb may
 * still have been writing it (bench.js now pushes it under another name and
 * renames it, but an older copy writes it in place). Only the same text twice
 * is reported as not a command.
 */
let unreadable: string | null = null;

const handle = async (cmd: BenchCommand) => {
    if (cmd.cmd === 'index') await runIndex();
    else if (cmd.cmd === 'privacy') await runPrivacy();
    else if (cmd.cmd === 'search') await runSearch(cmd);
    else if (cmd.cmd === 'prune') await runPrune();
    else if (cmd.cmd === 'memory') await runMemory(cmd);
    await writeStatus();
};

/** Starts watching for bench requests. Returns a function that stops it. */
export const startBench = (): (() => void) => {
    let lastStatus = 0;
    const tick = async () => {
        if (busy) return;
        busy = true;
        try {
            await RNFS.mkdir(BENCH_DIR);
            const request = `${BENCH_DIR}/request.json`;
            if (await RNFS.exists(request)) {
                const text = await RNFS.readFile(request, 'utf8');
                const cmd = parseCommand(text);
                if (!cmd && text !== unreadable) {
                    unreadable = text; // maybe half written: look again at the next poll
                    return;
                }
                unreadable = null;
                await RNFS.unlink(request);
                if (cmd) {
                    AppLogger.info('Bench', `Running ${cmd.cmd}`);
                    await handle(cmd);
                } else {
                    await write('error.json', { at: Date.now(), error: 'not a bench command' });
                }
            } else if (Date.now() - lastStatus > STATUS_EVERY_MS) {
                lastStatus = Date.now();
                await writeStatus();
            }
        } catch (e) {
            AppLogger.warn('Bench', 'Bench step failed', e);
            try {
                await write('error.json', { at: Date.now(), error: String(e) });
            } catch {
                // the folder itself is not writable: nothing more to do
            }
        } finally {
            busy = false;
        }
    };
    const timer = setInterval(() => {
        tick().catch(() => undefined);
    }, POLL_MS);
    // While a long index runs, tick() is busy: keep status.json current so the laptop sees progress.
    const statusTimer = setInterval(() => {
        if (busy) writeStatus().catch(() => undefined);
    }, STATUS_EVERY_MS);
    return () => {
        clearInterval(timer);
        clearInterval(statusTimer);
    };
};

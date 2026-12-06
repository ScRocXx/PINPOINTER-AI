import { NativeModules } from 'react-native';
import TextRecognition, { TextRecognitionScript } from '@react-native-ml-kit/text-recognition';
import ImageLabeling from '@react-native-ml-kit/image-labeling';
import ImageResizer from 'react-native-image-resizer';
import RNFS from 'react-native-fs';
import { AppLogger } from './AppLogger';
import { claimModels, READERS } from '../services/ModelMemory';
import { nextPlan, nextPlans, recordResult, type OcrScript, type ScriptPlan } from './ScriptPlanner';

// ─── Types ───────────────────────────────────────────────────────────────────

/** What analyzeImage found in the picture. */
export type DetectionType = 'TEXT' | 'OBJECT' | 'EMPTY';

/** Structured result of the vision pipeline for one image. */
export interface VisionResult {
    detection_type: DetectionType;
    /** Original raw text extracted before any enrichment */
    raw_text: string;
    /** The words (or labels), space-joined: what is stored and shown. Search keys are added at index time (SearchKeys). */
    content: string;
    /** The same words (or labels) as a list. */
    search_index: string[];
    /** Audit field — tells whether object detection ran or was bypassed */
    optimized_status: string;
}

const MIN_TEXT_LENGTH = 3;

// ─── OCR Garbage Filter ──────────────────────────────────────────────────────
// Rejects garbled text from blurry images / low-quality OCR output

const isGarbageText = (text: string): boolean => {
    if (!text || text.length < MIN_TEXT_LENGTH) return true;

    // Check 1: At least 30% of characters should be alphanumeric or Devanagari
    const cleanChars = text.replace(/[^a-zA-Z0-9\u0900-\u097F\s]/g, '');
    const alphaRatio = cleanChars.length / text.length;
    if (alphaRatio < 0.3) return true;

    // Check 2: Reject if mostly single-char "words" (OCR noise)
    const words = text.split(/\s+/).filter(w => w.length > 0);
    if (words.length > 3) {
        const singleCharWords = words.filter(w => w.length === 1).length;
        if (singleCharWords / words.length > 0.6) return true;
    }

    return false;
};

// ─── Step 1: OCR ─────────────────────────────────────────────────────────────

const runOCR = async (uri: string): Promise<{ latin: string; hindi: string }> => {
    // Run Latin and Devanagari in parallel — both are lightweight ML Kit models
    const [latinRes, devaRes] = await Promise.allSettled([
        TextRecognition.recognize(uri, TextRecognitionScript.LATIN),
        TextRecognition.recognize(uri, TextRecognitionScript.DEVANAGARI),
    ]);
    return {
        latin: latinRes.status === 'fulfilled' ? latinRes.value.text?.trim() ?? '' : '',
        hindi: devaRes.status === 'fulfilled' ? devaRes.value.text?.trim() ?? '' : '',
    };
};

// ─── Step 1, one decode: the native PhotoReader ──────────────────────────────

type ScriptRead = { script: OcrScript; text: string; lines?: Array<{ text: string; confidence?: number }> };

interface PhotoReaderResult {
    results: ScriptRead[];
    labels?: Array<{ text: string; confidence: number }>;
}

interface PhotoReaderModule {
    readText: (uri: string, options: object) => Promise<PhotoReaderResult>;
}

/** The native PhotoReader (PhotoReaderModule.kt), or null where there is none (tests, the browser preview). */
const photoReader = (): PhotoReaderModule | null => {
    const reader = NativeModules.PhotoReader as Partial<PhotoReaderModule> | undefined;
    return reader?.readText ? (reader as PhotoReaderModule) : null;
};

/** PhotoReader labels the photo (from the same bitmap) when it holds fewer letters than this. */
const LABEL_BELOW_CHARS = 20;
/** A round's labels are read from a copy this size: ML Kit's labeler looks at 224 px anyway. */
export const LABEL_SIDE = 512;

const DEVANAGARI = /[\u0900-\u097F]/;

const scriptRead = (read: PhotoReaderResult, script: OcrScript): ScriptRead | undefined =>
    read.results.find(r => r.script === script);

/**
 * The Devanagari pass's words worth keeping. When the Latin pass found words,
 * only its lines that hold Devanagari: it reads English too, and the English
 * words would otherwise be stored twice.
 */
const hindiOf = (latin: string, deva: ScriptRead): string => {
    const lines = deva.lines?.map(l => l.text) ?? (deva.text ?? '').split('\n');
    return (latin ? lines.filter(l => DEVANAGARI.test(l)) : lines).join('\n').trim();
};

/**
 * The words in one photo from one decode, with the scripts ScriptPlanner
 * chose, and labels when it holds little text: every reader at once, for Scan
 * and PDF pages. (Gallery sync reads in rounds, one model at a time:
 * `readRound`.) null when the module isn't there; throws when it can't read
 * the photo. There is no second try with the old path: its ML Kit readers are
 * never closed, so they would stay in memory for good.
 */
export const readWithPhotoReader = async (
    uri: string,
): Promise<{ latin: string; hindi: string; labels: string[] } | null> => {
    const reader = photoReader();
    if (!reader) return null;
    // The readers and CLIP's image model take turns (ModelMemory).
    await claimModels(READERS);
    const plan = await nextPlan();
    const read = await reader.readText(uri, { ...plan, labelBelowChars: LABEL_BELOW_CHARS });
    const labels = (read.labels ?? []).map(l => l.text).filter(Boolean);
    const latin = scriptRead(read, 'latin')?.text?.trim() ?? '';
    const deva = scriptRead(read, 'devanagari');
    await recordResult(deva ? deva.text ?? '' : null);
    return { latin, hindi: deva ? hindiOf(latin, deva) : '', labels };
};

// ─── Step 3: Object/Scene Labeling (fallback only) ───────────────────────────

const runLabeling = async (uri: string): Promise<string[]> => {
    try {
        const results = await ImageLabeling.label(uri);
        return results
            .filter(l => l.confidence >= 0.50)   // wider net
            .sort((a, b) => b.confidence - a.confidence)
            .slice(0, 7)                          // up to 7 labels
            .map(l => l.text);
    } catch {
        return [];
    }
};


/** The words read, both scripts together. */
const wordsOf = (latin: string, hindi: string): string => [latin, hindi].filter(Boolean).join(' ').trim();

/** Real words, not OCR noise from a blurry photo: what makes a photo's result TEXT. */
const isCleanText = (text: string): boolean => text.length >= MIN_TEXT_LENGTH && !isGarbageText(text);

/**
 * A photo's result from what was read: its text or, without clean text, its
 * labels (what the photo shows). The photo's CLIP vector is not made here:
 * gallery sync makes vectors in rounds (GallerySync), so the readers and the
 * image model are never in memory together.
 */
const resultOf = (latin: string, hindi: string, labels: readonly string[]): VisionResult => {
    const combinedText = wordsOf(latin, hindi);

    // ── Step 2: Early exit if CLEAN text found ──────────────────────────────
    if (isCleanText(combinedText)) {
        const words = combinedText.split(/\s+/).filter(Boolean);
        return {
            detection_type: 'TEXT',
            raw_text: combinedText,
            search_index: words,
            content: words.join(' '),
            optimized_status: 'Object_Detection_Bypassed: True',
        };
    }

    // ── Step 3: Fallback — Object/Scene Recognition ───────────────────────────
    if (labels.length > 0) {
        return {
            detection_type: 'OBJECT',
            raw_text: labels.join(', '),
            search_index: [...labels],
            content: labels.join(' '),
            optimized_status: 'Object_Detection_Bypassed: False',
        };
    }

    return {
        detection_type: 'EMPTY',
        raw_text: '',
        search_index: [],
        content: '',
        optimized_status: 'Object_Detection_Bypassed: False',
    };
};

// ─── Main Pipeline ────────────────────────────────────────────────────────────

/**
 * ONE PHOTO, EVERY READER AT ONCE (Scan, PDF pages)
 *
 * 1. OCR (Latin, plus Devanagari as ScriptPlanner plans it)
 * 2. Text found? → its words, no labels
 * 3. No clean text? → labels (what the photo shows), up to 7 at ≥50% confidence
 *
 * Returns a structured VisionResult with:
 *  - detection_type: 'TEXT' | 'OBJECT' | 'EMPTY'
 *  - search_index:   the words (or labels)
 *  - content:        the same, space-joined, as stored and shown
 *  - optimized_status: audit string
 *
 * Words only: a photo's CLIP vector is made separately. Gallery sync reads
 * its photos in rounds instead (`readRound`, one model at a time).
 */
export const analyzeImage = async (originalUri: string): Promise<VisionResult> => {
    // One decode, readable screenshots, background threads (native).
    const native = await readWithPhotoReader(originalUri);
    // Its labels came from the same bitmap; asking ML Kit's file loader for
    // them would decode the full original.
    if (native) return resultOf(native.latin, native.hindi, native.labels);

    // No PhotoReader (tests, the browser preview): the old path.

    let processUri = originalUri;

    // ── Step 0: Downsample Image (Massive speed boost for ML Kit) ──────────────
    try {
        const resized = await ImageResizer.createResizedImage(
            originalUri,
            1024,
            1024,
            'JPEG',
            80,
            0,
            undefined,
            false,
            { mode: 'contain' }
        );
        processUri = resized.uri;
    } catch (resizeError) {
        // Soft fail — continue with raw 12MP image if resizer fails for some reason
        AppLogger.warn('VisionPipeline', 'Resize failed, using full resolution:', resizeError);
    }

    // H5 fix: wrap in try/finally to clean up resized temp file
    try {
        // ── Step 1: OCR ────────────────────────────────────────────────────────────
        const { latin, hindi } = await runOCR(processUri);
        const labels = isCleanText(wordsOf(latin, hindi)) ? [] : await runLabeling(processUri);
        return resultOf(latin, hindi, labels);
    } finally {
        // H5 fix: delete ImageResizer temp file to prevent unbounded cache growth
        if (processUri !== originalUri) {
            try {
                await RNFS.unlink(processUri.replace('file://', ''));
            } catch {
                // Ignore — temp file may already be cleaned up
            }
        }
    }
};

// ─── A round of photos, one model at a time ───────────────────────────────────

/** One photo of a round, as its passes fill it in. */
interface RoundPhoto {
    uri: string;
    plan: ScriptPlan;
    latin: string;
    hindi: string;
    done: boolean;
}

const asError = (e: unknown): Error => (e instanceof Error ? e : new Error(String(e)));

/** Whether the plan, with what the Latin pass found, asks for the Devanagari pass. */
const needsDevanagari = (p: RoundPhoto): boolean =>
    p.plan.scripts.includes('devanagari') ||
    (p.plan.fallbackScript === 'devanagari' && p.latin.length < (p.plan.fallbackBelowChars ?? 0));

/**
 * Reads the words of a round of photos with one model in memory at a time:
 * every photo with the Latin reader, then the photos that need it with the
 * Devanagari reader (ScriptPlanner's plans, made for the whole round), then
 * the photos still without clean text with the labeler, on a small copy
 * (LABEL_SIDE). Each claim frees the model before (ModelMemory), so the
 * readers never pile up: together they took indexing to 483 MB on the test
 * phone. Each model loads once a round, not once a photo.
 *
 * `onRead(uri, result)` is called for each photo as soon as its last pass is
 * done, in the order the passes finish them, with its result, or with an
 * Error when it could not be read at all. A failed Devanagari or label read
 * keeps what the photo already has. `waitForTurn()` is awaited before every
 * read; false stops the round, and the photos not yet finished get no call.
 * `onReading(uri)` is called right before each native read of a photo and
 * `onReading(null)` right after it, even when it fails, so a crash inside one
 * can be traced to the photo (IndexingRecovery).
 * Without the native PhotoReader (tests, the browser preview) the photos are
 * read one by one with `analyzeImage`.
 */
export const readRound = async (
    uris: readonly string[],
    onRead: (uri: string, result: VisionResult | Error) => void | Promise<void>,
    waitForTurn: () => Promise<boolean> = async () => true,
    onReading?: (uri: string | null) => void,
): Promise<void> => {
    /** One native call on `uri`, with the photo noted around it. */
    const reading = async <T>(uri: string, read: () => Promise<T>): Promise<T> => {
        onReading?.(uri);
        try {
            return await read();
        } finally {
            onReading?.(null);
        }
    };
    const reader = photoReader();
    if (!reader) {
        for (const uri of uris) {
            if (!(await waitForTurn())) return;
            let result: VisionResult | Error;
            try {
                result = await reading(uri, () => analyzeImage(uri));
            } catch (e) {
                result = asError(e);
            }
            await onRead(uri, result);
        }
        return;
    }
    if (uris.length === 0) return;

    const plans = await nextPlans(uris.length);
    const photos: RoundPhoto[] = uris.map((uri, i) => ({ uri, plan: plans[i], latin: '', hindi: '', done: false }));
    const finish = async (p: RoundPhoto, result: VisionResult | Error) => {
        p.done = true;
        await onRead(p.uri, result);
    };
    /** Finishes the photo now when its words are clean text; otherwise it waits for the labeler. */
    const finishIfText = async (p: RoundPhoto) => {
        if (isCleanText(wordsOf(p.latin, p.hindi))) await finish(p, resultOf(p.latin, p.hindi, []));
    };

    // Latin, every photo.
    for (const p of photos) {
        if (!(await waitForTurn())) return;
        await claimModels('latin');
        try {
            const read = await reading(p.uri, () => reader.readText(p.uri, { scripts: ['latin'] }));
            p.latin = scriptRead(read, 'latin')?.text?.trim() ?? '';
        } catch (e) {
            await finish(p, asError(e)); // can't be read at all: the caller notes the failure
            continue;
        }
        if (!needsDevanagari(p)) {
            await recordResult(null);
            await finishIfText(p);
        }
    }

    // Devanagari, where the plan asks for it.
    for (const p of photos) {
        if (p.done || !needsDevanagari(p)) continue;
        if (!(await waitForTurn())) return;
        await claimModels('devanagari');
        let deva: ScriptRead | undefined;
        try {
            deva = scriptRead(await reading(p.uri, () => reader.readText(p.uri, { scripts: ['devanagari'] })), 'devanagari');
        } catch (e) {
            AppLogger.warn('VisionPipeline', 'Reading Hindi failed: keeping the English words', e);
        }
        await recordResult(deva ? deva.text ?? '' : null);
        p.hindi = deva ? hindiOf(p.latin, deva) : '';
        await finishIfText(p);
    }

    // Labels, for the photos still without clean text.
    for (const p of photos) {
        if (p.done) continue;
        if (!(await waitForTurn())) return;
        await claimModels('labels');
        let labels: string[] = [];
        try {
            const read = await reading(p.uri, () => reader.readText(p.uri, { scripts: [], labelBelowChars: 1, maxSide: LABEL_SIDE }));
            labels = (read.labels ?? []).map(l => l.text).filter(Boolean);
        } catch (e) {
            AppLogger.warn('VisionPipeline', 'Labelling the photo failed', e);
        }
        await finish(p, resultOf(p.latin, p.hindi, labels));
    }
};

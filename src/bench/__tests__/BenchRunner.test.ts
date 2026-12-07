/**
 * The search bench's in-app runner: reading requests, naming files, and a
 * whole search request run against the in-memory database.
 */
import RNFS from 'react-native-fs';
import { CameraRoll } from '@react-native-camera-roll/camera-roll';
import { BENCH_DIR, benchIdOf, parseCommand, startBench, unmaskedNumberShapes } from '../BenchRunner';
import { BENCH_BUILD } from '../benchFlag';
import { getIndexedCount, setupDatabase } from '../../database';
import { indexDocument } from '../../database/documents';

jest.mock('../../services/EmbeddingService', () => ({
    encodeImage: jest.fn(async () => new Float32Array(512)),
    encodeText: jest.fn(async () => null),
    warmUpText: jest.fn(async () => true),
    isTextModelReady: jest.fn(() => false),
    areClipModelsAvailable: jest.fn(async () => false),
}));
jest.mock('../../services/SpellingService', () => ({ rescueQuery: jest.fn(async () => null) }));

const fs = RNFS as jest.Mocked<typeof RNFS>;

describe('benchFlag', () => {
    test('is off in the repository, so a normal build never runs the bench', () => {
        expect(BENCH_BUILD).toBe(false);
    });
});

describe('parseCommand', () => {
    test('reads the six commands', () => {
        expect(parseCommand('{"cmd":"privacy"}')).toEqual({ cmd: 'privacy' });
        expect(parseCommand('{"cmd":"prune"}')).toEqual({ cmd: 'prune' });
        expect(parseCommand('{"cmd":"status"}')).toEqual({ cmd: 'status' });
        expect(parseCommand('{"cmd":"index"}')).toEqual({ cmd: 'index' });
        expect(parseCommand('{"cmd":"search","k":30,"queries":"q.jsonl"}')).toEqual({ cmd: 'search', k: 30, queries: 'q.jsonl' });
        expect(parseCommand('{"cmd":"memory","photos":40,"voice":true,"side":800}')).toEqual({ cmd: 'memory', photos: 40, voice: true, side: 800 });
    });

    test('caps and cleans what a memory check asks for', () => {
        expect(parseCommand('{"cmd":"memory"}')).toEqual({ cmd: 'memory', photos: 60, voice: false, side: 1024 });
        expect(parseCommand('{"cmd":"memory","photos":9000,"voice":"yes","side":5000}')).toEqual({ cmd: 'memory', photos: 500, voice: false, side: 1600 });
        expect(parseCommand('{"cmd":"memory","photos":-3,"side":-1}')).toEqual({ cmd: 'memory', photos: 60, voice: false, side: 1024 });
        expect(parseCommand('{"cmd":"memory","side":0}')).toEqual({ cmd: 'memory', photos: 60, voice: false, side: 0 });
    });

    test('caps and cleans what a search asks for', () => {
        expect(parseCommand('{"cmd":"search","k":5000}')).toEqual({ cmd: 'search', k: 200, queries: undefined });
        expect(parseCommand('{"cmd":"search","k":-1,"queries":7}')).toEqual({ cmd: 'search', k: undefined, queries: undefined });
    });

    test('anything else is not a command', () => {
        expect(parseCommand('{"cmd":"delete"}')).toBeNull();
        expect(parseCommand('not json')).toBeNull();
        expect(parseCommand('')).toBeNull();
    });
});

describe('unmaskedNumberShapes', () => {
    test('finds numbers the mask missed because OCR read a digit as a letter, by shape only', () => {
        expect(unmaskedNumberShapes('Aadhaar 4746 9769 1O85 issued')).toEqual(['#### #### #O##']);
        expect(unmaskedNumberShapes('Mob. 98765l3210')).toEqual(['#####l####']);
    });

    test('masked numbers, dates, amounts and short numbers are not reported', () => {
        expect(unmaskedNumberShapes('****-****-1085 ******3210 ABCDE****F')).toEqual([]);
        expect(unmaskedNumberShapes('Date 12/03/2025 Amount Rs 1,24,500.50 Units 427 PIN 226001')).toEqual([]);
    });

    test('a full number with no slip is reported too (the mask should have caught it)', () => {
        expect(unmaskedNumberShapes('K No 2136 5920 8016 due')).toEqual(['#### #### ####']);
    });
});

describe('benchIdOf', () => {
    const names = new Map([['content://media/external/images/media/12', 'd00042.jpg'], ['content://media/external/images/media/13', 'IMG_2031.jpg']]);

    test('names the bench files by id and the phone own photos by file name', () => {
        expect(benchIdOf('content://media/external/images/media/12', names)).toBe('d00042');
        expect(benchIdOf('content://media/external/images/media/13', names)).toBe('own:IMG_2031.jpg');
    });

    test('PDFs and unknown URIs fall back to the last part of the path', () => {
        expect(benchIdOf('file:///storage/emulated/0/Download/PinpointerBench/d00107.pdf', names)).toBe('d00107');
        expect(benchIdOf('file:///storage/emulated/0/Download/PinpointerBench/d02485_EAadhaar_XXXXXXXX0711.pdf', names)).toBe('d02485');
        expect(benchIdOf('content://media/external/images/media/99', new Map([['content://media/external/images/media/99', 'd01200.png']]))).toBe('d01200');
        expect(benchIdOf('file:///storage/emulated/0/Download/d001.pdf', names)).toBe('own:d001.pdf');
        expect(benchIdOf('file:///storage/emulated/0/Download/Bill%20March.pdf', names)).toBe('own:Bill March.pdf');
    });
});

describe('startBench', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        setupDatabase();
    });
    afterEach(() => jest.useRealTimers());

    const files = new Map<string, string>();
    const useFiles = () => {
        files.clear();
        fs.exists.mockImplementation(async p => files.has(p));
        fs.readFile.mockImplementation(async p => files.get(p) ?? '');
        fs.unlink.mockImplementation(async p => {
            files.delete(p);
        });
        fs.writeFile.mockImplementation(async (p, data) => {
            files.set(p, data);
        });
        fs.appendFile.mockImplementation(async (p, data) => {
            files.set(p, (files.get(p) ?? '') + data);
        });
    };

    const runTicks = async (n: number) => {
        for (let i = 0; i < n; i++) {
            jest.advanceTimersByTime(2000);
            // let the async tick finish
            for (let j = 0; j < 50; j++) await Promise.resolve();
        }
    };

    test('a search request writes one result line per query, naming files, never their text', async () => {
        useFiles();
        indexDocument(null, 'BSES बिजली बिल Amount Payable Rs 1240', 'content://media/external/images/media/1', 'IMAGE', 'TEXT', Date.now());
        (CameraRoll.getPhotos as jest.Mock).mockResolvedValueOnce({
            edges: [{ node: { image: { uri: 'content://media/external/images/media/1', filename: 'd00001.jpg' } } }],
            page_info: { has_next_page: false },
        });
        files.set(`${BENCH_DIR}/queries.jsonl`, '{"qid":"q1","text":"bijli bill"}\n{"qid":"q2","text":"giraffe"}\n');
        files.set(`${BENCH_DIR}/request.json`, '{"cmd":"search"}');
        const stop = startBench();
        await runTicks(3);
        stop();
        expect(files.has(`${BENCH_DIR}/search-done.json`)).toBe(true);
        const rows = (files.get(`${BENCH_DIR}/results.jsonl`) ?? '').split('\n').filter(Boolean).map(l => JSON.parse(l));
        expect(rows.map(r => r.qid)).toEqual(['q1', 'q2']);
        expect(rows[0].ids).toEqual(['d00001']);
        expect(rows[1].ids).toEqual([]);
        expect(JSON.stringify(rows)).not.toContain('1240');
        expect(JSON.parse(files.get(`${BENCH_DIR}/run.json`)!)).toMatchObject({ where: 'device', lookAlikes: false, queries: 2 });
        expect(files.has(`${BENCH_DIR}/request.json`)).toBe(false);
    });

    test('a memory check goes through each phase, frees the models between them, and stores nothing', async () => {
        useFiles();
        const { NativeModules } = require('react-native');
        const readText = jest.fn(async (_uri: string, options: { scripts: string[] }) => ({
            results: options.scripts.map(script => ({ script, text: script === 'latin' ? 'Electricity bill' : '' })),
            labels: [],
        }));
        const release = jest.fn(async () => true);
        NativeModules.PhotoReader = { readText, release };
        const releaseSTT = NativeModules.SherpaOnnxModule.releaseSTT as jest.Mock;
        releaseSTT.mockClear();
        try {
            (CameraRoll.getPhotos as jest.Mock).mockResolvedValueOnce({
                edges: [1, 2].map(i => ({ node: { image: { uri: `content://media/external/images/media/${i}` } } })),
                page_info: { has_next_page: false },
            });
            const rowsBefore = getIndexedCount();
            files.set(`${BENCH_DIR}/request.json`, '{"cmd":"memory","photos":2,"voice":true,"side":800}');
            const stop = startBench();
            await runTicks(130); // ten quiet phases of 20 s, at 2 s a tick
            stop();

            const done = JSON.parse(files.get(`${BENCH_DIR}/memory-done.json`) ?? '{}');
            const phase = (name: string) => done.phases.find((p: { phase: string }) => p.phase === name);
            expect(done.photos).toBe(2);
            expect(done.phases.map((p: { phase: string }) => p.phase)).toEqual([
                'rest',
                'latin', 'latin-off',
                'devanagari', 'devanagari-off',
                'labels', 'labels-off',
                'latin-800', 'latin-800-off',
                'reader', 'reader-off',
                'clip', 'clip-off',
                'voice', 'voice-off',
            ]);
            for (const name of ['latin', 'devanagari', 'labels', 'latin-800', 'reader', 'clip']) expect(phase(name).done).toBe(2);
            expect(JSON.parse(files.get(`${BENCH_DIR}/memory-phase.json`) ?? '{}').phase).toBe('done');
            // Each reader alone, then the size check, then indexing's round (Latin for both, Devanagari while it learns, no labels).
            const asked = readText.mock.calls.map(([, options]) => options);
            expect(asked.slice(0, 2)).toEqual([{ scripts: ['latin'] }, { scripts: ['latin'] }]);
            expect(asked.slice(2, 4)).toEqual([{ scripts: ['devanagari'] }, { scripts: ['devanagari'] }]);
            expect(asked[4]).toEqual({ scripts: [], labelBelowChars: 1, maxSide: 512 });
            expect(asked.slice(6, 8)).toEqual([{ scripts: ['latin'], maxSide: 800 }, { scripts: ['latin'], maxSide: 800 }]);
            expect(asked).toHaveLength(12);
            expect(release).toHaveBeenCalled(); // the readers were freed between the phases
            expect(releaseSTT).toHaveBeenCalledTimes(1);
            expect(getIndexedCount()).toBe(rowsBefore);
            expect(JSON.stringify(done)).not.toContain('Electricity');
        } finally {
            delete NativeModules.PhotoReader;
        }
    });

    test('a request still being copied over is read again at the next poll, not refused', async () => {
        useFiles();
        files.set(`${BENCH_DIR}/request.json`, '{"cmd":"pri');
        const stop = startBench();
        await runTicks(1);
        expect(files.has(`${BENCH_DIR}/error.json`)).toBe(false);
        expect(files.has(`${BENCH_DIR}/request.json`)).toBe(true);
        files.set(`${BENCH_DIR}/request.json`, '{"cmd":"privacy"}');
        await runTicks(2);
        stop();
        expect(files.has(`${BENCH_DIR}/privacy.json`)).toBe(true);
        expect(files.has(`${BENCH_DIR}/error.json`)).toBe(false);
        expect(files.has(`${BENCH_DIR}/request.json`)).toBe(false);
    });

    test('a bad request is reported, not run', async () => {
        useFiles();
        files.set(`${BENCH_DIR}/request.json`, '{"cmd":"rm -rf"}');
        const stop = startBench();
        await runTicks(2);
        stop();
        expect(files.get(`${BENCH_DIR}/error.json`)).toContain('not a bench command');
    });

    test('without a request it only writes the status', async () => {
        useFiles();
        const stop = startBench();
        await runTicks(4);
        stop();
        const status = JSON.parse(files.get(`${BENCH_DIR}/status.json`) ?? '{}');
        expect(status.ready).toBeDefined();
        expect(status.indexing).toBeDefined();
    });
});

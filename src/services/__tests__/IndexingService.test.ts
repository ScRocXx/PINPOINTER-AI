/**
 * Tests for IndexingService — the single indexing queue.
 *
 * The sync engines (GallerySync, DocumentSync) are mocked with controllable
 * promises, so each test decides when a job finishes and can check that no
 * two jobs ever run at the same time.
 */
import { IndexingService, type IndexingSnapshot } from '../IndexingService';
import {
  backfillEmbeddings,
  performFullGallerySync,
  performQuickSync,
  performQuickSyncBackground,
} from '../../utils/GallerySync';
import { performDocumentSync } from '../../utils/DocumentSync';
import { rekeySearchTails } from '../../utils/SearchRekey';
import * as connection from '../../database/connection';
import { NativeModules } from 'react-native';
import { getFileState, noteFileSeen } from '../../database/fileState';
import { readIndexingJson, readIndexingState, writeIndexingJson } from '../../database/indexingState';
import { __resetIndexingRecovery } from '../IndexingRecovery';
import { isRunOpen, lastRuns } from '../RunLog';

jest.mock('../../utils/GallerySync', () => ({
  backfillEmbeddings: jest.fn(),
  performFullGallerySync: jest.fn(),
  performQuickSync: jest.fn(),
  performQuickSyncBackground: jest.fn(),
}));
jest.mock('../../utils/DocumentSync', () => ({
  performDocumentSync: jest.fn(),
}));
jest.mock('../../utils/SearchRekey', () => ({ rekeySearchTails: jest.fn(async () => 0) }));
jest.mock('../../utils/AppLogger', () => ({
  AppLogger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

type CancelRef = { current: boolean };

const quick = performQuickSync as jest.Mock;
const quickBg = performQuickSyncBackground as jest.Mock;
const deep = performFullGallerySync as jest.Mock;
const docs = performDocumentSync as jest.Mock;
const backfill = backfillEmbeddings as jest.Mock;

/** Let queued promise callbacks run. */
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

/** A mock implementation that waits until released, tracking concurrency. */
let running = 0;
let maxRunning = 0;
const gate = <T,>(value: T) => {
  const releases: Array<() => void> = [];
  const cancels: CancelRef[] = [];
  const impl = (...args: unknown[]) => {
    const cancel = args.find((a) => typeof a === 'object' && a !== null && 'current' in (a as object)) as CancelRef;
    cancels.push(cancel);
    running++;
    maxRunning = Math.max(maxRunning, running);
    return new Promise<T>((resolve) => {
      releases.push(() => { running--; resolve(value); });
    });
  };
  return { impl, release: (i = 0) => releases[i](), releases, cancels };
};

beforeEach(() => {
  jest.clearAllMocks();
  IndexingService.reset();
  running = 0;
  maxRunning = 0;
  quick.mockResolvedValue({ processed: 0, wasCancelled: false });
  quickBg.mockResolvedValue(0);
  deep.mockResolvedValue({ processed: 0, wasCancelled: false });
  docs.mockResolvedValue({ status: 'done', processed: 0, total: 0, wasCancelled: false });
  backfill.mockResolvedValue(0);
});

describe('one job at a time', () => {
  test('jobs run one after another, never together', async () => {
    const d = gate({ processed: 5, wasCancelled: false });
    const p = gate({ status: 'done', processed: 1, total: 1, wasCancelled: false });
    deep.mockImplementation(d.impl);
    docs.mockImplementation(p.impl);

    const deepDone = IndexingService.deepGallerySync();
    const docsDone = IndexingService.documentSync();
    await settle();

    expect(deep).toHaveBeenCalledTimes(1);
    expect(docs).not.toHaveBeenCalled();
    expect(IndexingService.getSnapshot()).toMatchObject({ running: 'gallery-deep', queued: ['documents'] });

    d.release();
    await expect(deepDone).resolves.toEqual({ processed: 5, wasCancelled: false });
    await settle();
    expect(docs).toHaveBeenCalledTimes(1);
    p.release();
    await docsDone;
    expect(maxRunning).toBe(1);
    expect(IndexingService.getSnapshot().running).toBeNull();
  });

  test('asking for a job that is already queued or running returns the same promise', async () => {
    const d = gate({ processed: 1, wasCancelled: false });
    deep.mockImplementation(d.impl);

    const a = IndexingService.deepGallerySync();
    const b = IndexingService.deepGallerySync();
    await settle();

    expect(a).toBe(b);
    expect(deep).toHaveBeenCalledTimes(1);
    d.release();
    await a;
  });

  test('a failing job rejects its caller and the queue carries on', async () => {
    deep.mockRejectedValue(new Error('camera roll gone'));

    const failed = IndexingService.deepGallerySync();
    const next = IndexingService.documentSync();

    await expect(failed).rejects.toThrow('camera roll gone');
    await expect(next).resolves.toMatchObject({ status: 'done' });
  });
});

describe('priorities', () => {
  test('user jobs go ahead of queued background jobs', async () => {
    const d = gate({ processed: 1, wasCancelled: false });
    deep.mockImplementation(d.impl);
    const order: string[] = [];
    backfill.mockImplementation(async () => { order.push('backfill'); return 0; });
    docs.mockImplementation(async () => { order.push('documents'); return { status: 'done', processed: 0, total: 0, wasCancelled: false }; });

    const deepDone = IndexingService.deepGallerySync();
    IndexingService.backfill();
    const docsDone = IndexingService.documentSync();
    await settle();
    expect(IndexingService.getSnapshot().queued).toEqual(['documents', 'backfill']);

    d.release();
    await deepDone;
    await docsDone;
    await IndexingService.whenIdle();
    expect(order).toEqual(['documents', 'backfill']);
  });

  test('a running backfill makes way for a user job and is queued again afterwards', async () => {
    const b = gate(3);
    backfill.mockImplementationOnce(b.impl).mockResolvedValue(0);

    const firstBackfill = IndexingService.backfill();
    await settle();
    const deepDone = IndexingService.deepGallerySync();

    expect(b.cancels[0].current).toBe(true); // asked to stop
    b.release();
    await firstBackfill;
    await deepDone;
    await settle();
    await IndexingService.whenIdle();

    expect(deep).toHaveBeenCalledTimes(1);
    expect(backfill).toHaveBeenCalledTimes(2);
    expect(maxRunning).toBe(1);
  });
});

describe('pauseBackgroundWork', () => {
  test("stops background work, never a check the person started", async () => {
    const d = gate({ processed: 1, wasCancelled: false });
    deep.mockImplementationOnce(d.impl);
    const deepDone = IndexingService.deepGallerySync();
    await settle();
    IndexingService.pauseBackgroundWork();
    expect(d.cancels[0].current).toBe(false);
    d.release();
    await deepDone;

    const b = gate(0);
    backfill.mockImplementationOnce(b.impl);
    const backfillDone = IndexingService.backfill();
    await settle();
    IndexingService.pauseBackgroundWork();
    expect(b.cancels[0].current).toBe(true);
    b.release();
    await backfillDone;
  });
});

describe('a background job that made way', () => {
  test('the search-key rebuild is queued again after the user job (phone: it waited for the next app start)', async () => {
    const rekey = rekeySearchTails as jest.Mock;
    const r = gate(5);
    rekey.mockImplementationOnce(r.impl).mockResolvedValue(0);

    const first = IndexingService.rekey();
    await settle();
    const deepDone = IndexingService.deepGallerySync();
    expect(r.cancels[0].current).toBe(true);
    r.release();
    await first;
    await deepDone;
    await settle();
    await IndexingService.whenIdle();

    expect(rekey).toHaveBeenCalledTimes(2);
    expect(maxRunning).toBe(1);
  });
});

describe('quick sync', () => {
  test('resolves after the foreground pass and queues the background pass', async () => {
    quick.mockResolvedValue({ processed: 50, wasCancelled: false, nextCursor: 'cursor_50' });
    const bg = gate(250);
    quickBg.mockImplementation(bg.impl);

    const result = await IndexingService.quickGallerySync();
    await settle();

    expect(result).toEqual({ processed: 50, wasCancelled: false });
    expect(quick).toHaveBeenCalledWith(expect.any(Function), expect.any(Object), { background: false });
    expect(quickBg).toHaveBeenCalledWith('cursor_50', expect.any(Object));
    expect(IndexingService.getSnapshot().running).toBe('gallery-quick-background');
    bg.release();
    await IndexingService.whenIdle();
  });

  test('no background pass when the gallery was small or the sync was cancelled', async () => {
    quick.mockResolvedValue({ processed: 3, wasCancelled: false });
    await IndexingService.quickGallerySync();
    quick.mockResolvedValue({ processed: 3, wasCancelled: true, nextCursor: 'x' });
    await IndexingService.quickGallerySync();
    await settle();

    expect(quickBg).not.toHaveBeenCalled();
  });

  test('progress reaches both the caller and subscribers', async () => {
    quick.mockImplementation(async (onProgress: (n: number) => void) => {
      onProgress(1);
      onProgress(2);
      return { processed: 2, wasCancelled: false };
    });
    const onProgress = jest.fn();
    const seen: IndexingSnapshot[] = [];
    IndexingService.subscribe((s) => seen.push(s));

    await IndexingService.quickGallerySync(onProgress);

    expect(onProgress.mock.calls.map((c) => c[0])).toEqual([1, 2]);
    expect(seen.some((s) => s.running === 'gallery-quick' && s.galleryProcessed === 2)).toBe(true);
    expect(seen[seen.length - 1].running).toBeNull();
  });
});

describe('pause', () => {
  test('stops the running gallery job and drops queued background work', async () => {
    const d = gate({ processed: 4, wasCancelled: true });
    deep.mockImplementation(d.impl);

    const deepDone = IndexingService.deepGallerySync(undefined, 'cursor_10');
    const queuedBackfill = IndexingService.backfill();
    await settle();
    IndexingService.pause();

    expect(d.cancels[0].current).toBe(true);
    await expect(queuedBackfill).resolves.toBe(0); // dropped, never run
    d.release();
    await expect(deepDone).resolves.toEqual({ processed: 4, wasCancelled: true });
    expect(deep).toHaveBeenCalledWith(expect.any(Function), expect.any(Object), 'cursor_10');
    expect(backfill).not.toHaveBeenCalled();
  });

  test('does not stop PDF sync', async () => {
    const p = gate({ status: 'done', processed: 1, total: 1, wasCancelled: false });
    docs.mockImplementation(p.impl);

    const done = IndexingService.documentSync(5);
    await settle();
    IndexingService.pause();

    expect(p.cancels[0].current).toBe(false);
    expect(docs).toHaveBeenCalledWith(5, expect.any(Function), expect.any(Object));
    p.release();
    await done;
  });

  test('each run gets a fresh cancel flag', async () => {
    await IndexingService.deepGallerySync();
    IndexingService.pause();
    await IndexingService.deepGallerySync();

    expect((deep.mock.calls[1][1] as CancelRef).current).toBe(false);
  });
});

describe('pauseAll (Pause in the indexing notification)', () => {
  test('stops the running job, PDFs too, and drops everything queued', async () => {
    const p = gate({ status: 'done', processed: 2, total: 9, wasCancelled: true });
    docs.mockImplementation(p.impl);

    const docsDone = IndexingService.documentSync();
    const queuedDeep = IndexingService.deepGallerySync();
    const queuedBackfill = IndexingService.backfill();
    await settle();
    IndexingService.pauseAll();

    expect(p.cancels[0].current).toBe(true);
    await expect(queuedDeep).resolves.toEqual({ processed: 0, wasCancelled: true }); // dropped, never run
    await expect(queuedBackfill).resolves.toBe(0);
    expect(IndexingService.getSnapshot().queued).toEqual([]);
    p.release();
    await docsDone;
    await IndexingService.whenIdle();
    expect(deep).not.toHaveBeenCalled();
    expect(backfill).not.toHaveBeenCalled();
  });

  test('a background job that made way does not come back after it', async () => {
    const rekey = rekeySearchTails as jest.Mock;
    const r = gate(5);
    rekey.mockImplementationOnce(r.impl).mockResolvedValue(0);
    const d = gate({ processed: 1, wasCancelled: true });
    deep.mockImplementation(d.impl);

    const first = IndexingService.rekey();
    await settle();
    const deepDone = IndexingService.deepGallerySync(); // the rekey makes way...
    IndexingService.pauseAll(); // ...and everything is paused before it has stopped
    r.release();
    await first;
    await settle();
    expect(IndexingService.getSnapshot()).toMatchObject({ running: null, queued: [] });
    expect(deep).not.toHaveBeenCalled();
    await deepDone;
    expect(rekey).toHaveBeenCalledTimes(1);
  });
});

describe('subscribe', () => {
  test('unsubscribe stops notifications, and a throwing listener does not break others', async () => {
    const good = jest.fn();
    const off = IndexingService.subscribe(good);
    IndexingService.subscribe(() => { throw new Error('bad listener'); });

    await IndexingService.documentSync();
    const calls = good.mock.calls.length;
    expect(calls).toBeGreaterThan(0);

    off();
    await IndexingService.documentSync();
    expect(good.mock.calls.length).toBe(calls);
  });

  test('document progress is published and cleared afterwards', async () => {
    docs.mockImplementation(async (_limit: unknown, onProgress: (p: number, t: number) => void) => {
      onProgress(0, 2);
      onProgress(1, 2);
      return { status: 'done', processed: 2, total: 2, wasCancelled: false };
    });
    const seen: IndexingSnapshot[] = [];
    IndexingService.subscribe((s) => seen.push(s));

    await IndexingService.documentSync();

    expect(seen.some((s) => s.docsProcessed === 1 && s.docsTotal === 2)).toBe(true);
    expect(IndexingService.getSnapshot()).toMatchObject({ docsProcessed: 0, docsTotal: 0 });
  });
});

describe('a start without the database key', () => {
  test('jobs are dropped instead of reading photos into a database that is not kept', async () => {
    // encryption.ts: Keystore gave no key for the encrypted file, so this start works in memory.
    const temporary = jest.spyOn(connection, 'isDatabaseTemporary').mockReturnValue(true);
    try {
      await expect(IndexingService.deepGallerySync()).resolves.toEqual({ processed: 0, wasCancelled: true });
      await expect(IndexingService.quickGallerySync()).resolves.toEqual({ processed: 0, wasCancelled: true });
      await expect(IndexingService.documentSync()).resolves.toMatchObject({ processed: 0, wasCancelled: true });
      await expect(IndexingService.backfill()).resolves.toBe(0);
      await expect(IndexingService.rekey()).resolves.toBe(0);
      await expect(IndexingService.pruneMissing()).resolves.toBe(0);
      expect(deep).not.toHaveBeenCalled();
      expect(quick).not.toHaveBeenCalled();
      expect(docs).not.toHaveBeenCalled();
      expect(backfill).not.toHaveBeenCalled();
      expect(rekeySearchTails).not.toHaveBeenCalled();
    } finally {
      temporary.mockRestore();
    }
    // The next start (with the key) indexes as usual.
    await IndexingService.deepGallerySync();
    expect(deep).toHaveBeenCalledTimes(1);
  });
});

describe('surviving a sudden stop', () => {
  const scheduler = NativeModules.IndexingScheduler as { howProcessEnded: jest.Mock };
  const PHOTO = 'content://media/external/images/media/9';

  afterAll(() => IndexingService.reset());

  test('before its first job, it looks at what the last process left behind', async () => {
    __resetIndexingRecovery();
    noteFileSeen(PHOTO, 'IMAGE', 1);
    writeIndexingJson('working_on', { uri: PHOTO, kind: 'IMAGE', stage: 'ocr', at: Date.now() - 10_000, pid: 77 });
    const order: string[] = [];
    scheduler.howProcessEnded.mockImplementationOnce(async () => {
      order.push('asked Android');
      return { bootedAt: 0, reason: 'crash-native', at: Date.now() - 5_000 };
    });
    deep.mockImplementation(async () => {
      order.push('job');
      return { processed: 0, wasCancelled: false };
    });

    await IndexingService.deepGallerySync();

    expect(order).toEqual(['asked Android', 'job']);
    expect(getFileState(PHOTO)).toMatchObject({ ocr_status: 'failed', attempts: 2 });
    expect(readIndexingState('working_on')).toBeNull();
  });

  test('from getting work to running out of it is one run; a pause ends it as paused', async () => {
    const d = gate({ processed: 3, wasCancelled: true });
    deep.mockImplementation(d.impl);

    const done = IndexingService.deepGallerySync();
    await settle();
    expect(isRunOpen()).toBe(true);
    expect(readIndexingJson('run')).toMatchObject({ job: 'gallery-deep', pid: 4242 });

    IndexingService.pause();
    d.release();
    await done;
    await settle();

    expect(isRunOpen()).toBe(false);
    const runs = lastRuns();
    expect(runs[runs.length - 1]).toMatchObject({ how: 'paused', job: 'gallery-deep' });
  });

  test('a later job joins the open run', async () => {
    const d = gate({ processed: 0, wasCancelled: false });
    deep.mockImplementation(d.impl);

    const first = IndexingService.deepGallerySync();
    const second = IndexingService.documentSync();
    await settle();
    d.release();
    await Promise.all([first, second]);
    await settle();

    expect(isRunOpen()).toBe(false);
    expect(readIndexingJson('run')).toBeNull();
  });
});

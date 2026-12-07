/**
 * IndexingService — the one place indexing work runs.
 *
 * A plain TypeScript singleton (no React) with a single queue and a single
 * runner, so only one sync loop ever touches the database at a time. Before
 * this, quick sync's silent background pass, deep sync, PDF sync and the
 * embedding backfill were separate fire-and-forget loops started from hooks,
 * and could run together with interleaved transactions.
 *
 * - User jobs (quick/deep gallery sync, PDF sync) go ahead of background jobs
 *   (quick sync's second pass, embedding backfill). A running background job
 *   is asked to stop when a user job arrives; the backfill is queued again.
 * - Asking for a job that is already queued or running returns that job's
 *   promise instead of starting a second copy.
 * - Hooks call the methods below and listen with `subscribe()`; they no
 *   longer own any loops.
 *
 * The queue keeps running after the person leaves the app: ForegroundIndexing
 * watches it and starts a foreground service with a quiet notification while
 * it has work. With the app closed, the charging-time job
 * (BackgroundIndexingTask) runs it too.
 *
 * Before its first job in a start of the app, it looks at what the last
 * process left behind (IndexingRecovery: a file that crashed it, a run cut
 * short). From getting work to running out of it is one run (RunLog), with a
 * small "still working" record every minute.
 */
import {
    backfillEmbeddings,
    performFullGallerySync,
    performQuickSync,
    performQuickSyncBackground,
} from '../utils/GallerySync';
import { performDocumentSync, type DocumentSyncResult } from '../utils/DocumentSync';
import { pruneMissingFiles } from '../utils/MissingFiles';
import { markChecked } from '../utils/LastChecked';
import { rekeySearchTails } from '../utils/SearchRekey';
import { AppLogger } from '../utils/AppLogger';
import { isDatabaseTemporary } from '../database/connection';
import { recoverFromLastRun } from './IndexingRecovery';
import { beginRun, endRun, noteJob } from './RunLog';

export type JobKind = 'gallery-quick' | 'gallery-quick-background' | 'gallery-deep' | 'documents' | 'backfill' | 'prune' | 'rekey';

type CancelRef = { current: boolean };

/** What the service is doing, for any UI that wants to show it. */
export interface IndexingSnapshot {
    running: JobKind | null;
    queued: JobKind[];
    galleryProcessed: number;
    docsProcessed: number;
    docsTotal: number;
}

export interface GallerySyncResult {
    processed: number;
    wasCancelled: boolean;
}

interface Job {
    kind: JobKind;
    cancel: CancelRef;
    run: (cancel: CancelRef) => Promise<unknown>;
    /** Value a dropped (never-run) job resolves with. */
    droppedValue: unknown;
    promise: Promise<unknown>;
    resolve: (value: unknown) => void;
    reject: (error: unknown) => void;
}

const BACKGROUND_JOBS: ReadonlySet<JobKind> = new Set(['gallery-quick-background', 'backfill', 'prune', 'rekey']);
/** Jobs that "Pause" stops. PDF sync isn't paused by the gallery's pause button. */
const PAUSABLE_JOBS: ReadonlySet<JobKind> = new Set(['gallery-quick', 'gallery-quick-background', 'gallery-deep', 'backfill', 'prune', 'rekey']);

const isBackground = (kind: JobKind) => BACKGROUND_JOBS.has(kind);

type Listener = (snapshot: IndexingSnapshot) => void;

class IndexingServiceImpl {
    private queue: Job[] = [];
    private current: Job | null = null;
    private listeners = new Set<Listener>();
    private progress = { galleryProcessed: 0, docsProcessed: 0, docsTotal: 0 };
    private pumping = false;
    private warnedTemporary = false;
    /** Bumped by reset(), so a runner left over from before stops. */
    private generation = 0;
    /** Bumped by pauseAll(), so a background job that made way doesn't come back after it. */
    private pauses = 0;
    /** A pause stopped work during this run (RunLog: 'paused' rather than 'finished'). */
    private pausedThisRun = false;

    // ─── public API ─────────────────────────────────────────────────────────

    /**
     * Index the newest photos. Resolves once the first QUICK_SYNC_LIMIT are
     * done; the next batch is then queued as a background job.
     */
    quickGallerySync(onProgress?: (count: number) => void): Promise<GallerySyncResult> {
        return this.enqueue<GallerySyncResult>('gallery-quick', { processed: 0, wasCancelled: true }, async (cancel) => {
            this.setProgress({ galleryProcessed: 0 });
            const result = await performQuickSync(
                (count) => { this.setProgress({ galleryProcessed: count }); onProgress?.(count); },
                cancel,
                { background: false },
            );
            if (!result.wasCancelled && result.nextCursor) {
                const cursor = result.nextCursor;
                this.enqueue<number>('gallery-quick-background', 0, (c) => performQuickSyncBackground(cursor, c))
                    .catch((e) => AppLogger.warn('IndexingService', 'Quick sync background pass failed', e));
            }
            if (!result.wasCancelled) await markChecked('photos');
            return { processed: result.processed, wasCancelled: result.wasCancelled };
        });
    }

    /** Index every photo, resuming from `resumeFrom` (or the saved cursor). */
    deepGallerySync(onProgress?: (count: number, uri?: string) => void, resumeFrom?: string): Promise<GallerySyncResult> {
        return this.enqueue<GallerySyncResult>('gallery-deep', { processed: 0, wasCancelled: true }, async (cancel) => {
            this.setProgress({ galleryProcessed: 0 });
            const result = await performFullGallerySync(
                (count, uri) => { this.setProgress({ galleryProcessed: count }); onProgress?.(count, uri); },
                cancel,
                resumeFrom,
            );
            // Stamped here, not in a hook: the first run and the charging-time
            // job finish checks too, and Home must not say "not checked yet".
            if (!result.wasCancelled) await markChecked('photos');
            return result;
        });
    }

    /** Find and index PDFs. `limit` caps how many are looked at (quick scan). */
    documentSync(limit?: number, onProgress?: (processed: number, total: number) => void): Promise<DocumentSyncResult> {
        const dropped: DocumentSyncResult = { status: 'done', processed: 0, total: 0, wasCancelled: true };
        return this.enqueue<DocumentSyncResult>('documents', dropped, async (cancel) => {
            try {
                const result = await performDocumentSync(
                    limit,
                    (processed, total) => { this.setProgress({ docsProcessed: processed, docsTotal: total }); onProgress?.(processed, total); },
                    cancel,
                );
                if (result.status === 'done' && !result.wasCancelled) await markChecked('papers');
                return result;
            } finally {
                this.setProgress({ docsProcessed: 0, docsTotal: 0 });
            }
        });
    }

    /** Add missing or outdated CLIP vectors, at the lowest priority. */
    backfill(): Promise<number> {
        return this.enqueue<number>('backfill', 0, (cancel) => backfillEmbeddings(cancel));
    }

    /**
     * Give rows indexed before the current search keys (SEARCH_KEYS_VERSION)
     * the new ones, at the lowest priority. Resumes where it stopped.
     */
    rekey(): Promise<number> {
        return this.enqueue<number>('rekey', 0, (cancel) => rekeySearchTails(cancel));
    }

    /** Remove files deleted from the phone from the index, at the lowest priority. */
    pruneMissing(): Promise<number> {
        return this.enqueue<number>('prune', 0, (cancel) => pruneMissingFiles(cancel));
    }

    /**
     * Stop background work only: the running job if it is a background one,
     * and queued background work. A check the person started keeps going.
     */
    pauseBackgroundWork() {
        if (this.current && isBackground(this.current.kind)) {
            this.current.cancel.current = true;
        }
        this.dropQueued((job) => isBackground(job.kind));
        this.pausedThisRun = true;
        this.notify();
    }

    /** Stop the running gallery job (deep sync saves its cursor) and drop queued background work. */
    pause() {
        if (this.current && PAUSABLE_JOBS.has(this.current.kind)) {
            this.current.cancel.current = true;
        }
        this.dropQueued((job) => isBackground(job.kind));
        this.pausedThisRun = true;
        this.notify();
    }

    /**
     * Stop everything: the running job, PDFs too, and all queued work. The
     * Pause button in the indexing notification (ForegroundIndexing), which
     * stands for all of it. Deep sync saves its cursor; the next check, the
     * next app start or the charging-time job carries on.
     */
    pauseAll() {
        this.pauses++;
        if (this.current) this.current.cancel.current = true;
        this.dropQueued(() => true);
        this.pausedThisRun = true;
        this.notify();
    }

    isRunning(kind: JobKind): boolean {
        return this.current?.kind === kind;
    }

    getSnapshot(): IndexingSnapshot {
        return {
            running: this.current?.kind ?? null,
            queued: this.queue.map((j) => j.kind),
            ...this.progress,
        };
    }

    /** Listen for state changes. Returns an unsubscribe function. */
    subscribe(listener: Listener): () => void {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    }

    /**
     * Resolves when the queue is empty and nothing is running.
     * @internal For tests and the bench (src/bench).
     */
    async whenIdle(): Promise<void> {
        while (this.current || this.queue.length > 0) {
            await (this.current?.promise ?? this.queue[0]?.promise)?.catch(() => undefined);
        }
    }

    /**
     * Forget all state. Running work is asked to stop; queued work is dropped.
     * @internal For tests.
     */
    reset() {
        if (this.current) this.current.cancel.current = true;
        this.dropQueued(() => true);
        this.current = null;
        this.pumping = false;
        this.generation++;
        this.listeners.clear();
        this.progress = { galleryProcessed: 0, docsProcessed: 0, docsTotal: 0 };
        endRun('stopped');
    }

    // ─── internals ──────────────────────────────────────────────────────────

    private enqueue<T>(kind: JobKind, droppedValue: T, run: (cancel: CancelRef) => Promise<T>): Promise<T> {
        // Without the database key this start, nothing read would be kept: wait for the next start.
        if (isDatabaseTemporary()) {
            if (!this.warnedTemporary) {
                this.warnedTemporary = true;
                AppLogger.warn('IndexingService', 'Nothing can be saved this start (no database key); indexing waits for the next start');
            }
            return Promise.resolve(droppedValue);
        }
        const existing = this.current?.kind === kind ? this.current : this.queue.find((j) => j.kind === kind);
        if (existing) return existing.promise as Promise<T>;

        let resolve!: (value: unknown) => void;
        let reject!: (error: unknown) => void;
        const promise = new Promise<unknown>((res, rej) => { resolve = res; reject = rej; });
        const job: Job = { kind, cancel: { current: false }, run, droppedValue, promise, resolve, reject };

        if (isBackground(kind)) {
            this.queue.push(job);
        } else {
            // User work goes ahead of background work...
            const firstBackground = this.queue.findIndex((j) => isBackground(j.kind));
            if (firstBackground === -1) this.queue.push(job);
            else this.queue.splice(firstBackground, 0, job);
            // ...and a running background job is asked to make way.
            if (this.current && isBackground(this.current.kind)) {
                const yielding = this.current;
                yielding.cancel.current = true;
                const pauses = this.pauses;
                // Any background job that made way picks up again after the user's work, from its
                // saved place (the search-key rebuild waited for the next app start on the phone),
                // unless everything was paused meanwhile.
                yielding.promise.finally(() => {
                    if (this.pauses !== pauses) return;
                    this.enqueue(yielding.kind, yielding.droppedValue, yielding.run)
                        .catch((e) => AppLogger.warn('IndexingService', `${yielding.kind} failed`, e));
                }).catch(() => undefined);
            }
        }
        this.notify();
        this.pump().catch((e) => AppLogger.error('IndexingService', 'Queue runner failed', e));
        return promise as Promise<T>;
    }

    private async pump() {
        if (this.pumping) return;
        this.pumping = true;
        const generation = this.generation;
        let running = false;
        try {
            // What the last process left behind, before this one notes any file
            // (only waits when there is something to look at).
            const recovering = recoverFromLastRun();
            if (recovering) await recovering;
            let job: Job | undefined;
            while (generation === this.generation && (job = this.queue.shift())) {
                if (!running) {
                    running = true;
                    this.pausedThisRun = false;
                    beginRun(job.kind);
                } else {
                    noteJob(job.kind);
                }
                this.current = job;
                this.notify();
                try {
                    job.resolve(await job.run(job.cancel));
                } catch (e) {
                    job.reject(e);
                } finally {
                    if (this.current === job) this.current = null;
                    this.notify();
                }
            }
        } finally {
            // After a reset() (tests) the run was ended there, and a new runner may have begun its own.
            if (generation === this.generation) {
                if (running) endRun(this.pausedThisRun ? 'paused' : 'finished');
                this.pumping = false;
            }
        }
    }

    private dropQueued(predicate: (job: Job) => boolean) {
        const dropped = this.queue.filter(predicate);
        this.queue = this.queue.filter((j) => !predicate(j));
        dropped.forEach((j) => j.resolve(j.droppedValue));
    }

    private setProgress(change: Partial<IndexingServiceImpl['progress']>) {
        this.progress = { ...this.progress, ...change };
        this.notify();
    }

    private notify() {
        if (this.listeners.size === 0) return;
        const snapshot = this.getSnapshot();
        this.listeners.forEach((listener) => {
            try {
                listener(snapshot);
            } catch (e) {
                AppLogger.warn('IndexingService', 'Listener failed', e);
            }
        });
    }
}

/** The app-wide indexing queue. */
export const IndexingService = new IndexingServiceImpl();

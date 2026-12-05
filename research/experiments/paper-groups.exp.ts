/**
 * Experiment: which Papers tile does a real Indian PDF land in?
 *
 * Runs the shipped code end to end: each sample of
 * src/utils/__tests__/paperSamples.ts is stored the way
 * DocumentPipeline.enrichAndIndex stores a PDF (smart title, category label,
 * file name, masked words, cut at 2,000 characters), then put in a tile the
 * way the Papers tab does (PaperGroups.toPaper). Three runs:
 *   clean   the sample's words as written
 *   ocr     the same words with OCR slips (1 word in 8: l/1/I, O/0, rn/m,
 *           a dropped letter; Devanagari: a dropped vowel sign or nukta)
 *   name    a scan with no readable words, only the file name
 *           ("Document: <file name>", what a locked or blank PDF stores)
 * A sample counts as right when it lands in its tile or one of its alsoOk
 * tiles. "other" is the share that lands in Other.
 *
 * When the search bench's corpus exists (tools/search-bench: node
 * corpus/generate.js), its photos and PDFs with words are sorted too: papers
 * by kind, and chats, news, quotes, shop signs and notices, which belong in
 * Other.
 *
 * npx jest --testMatch '**\/research/experiments/paper-groups.exp.ts'
 * EXP_OUT=file.json writes the results elsewhere; EXP_CORPUS=corpus.jsonl
 * points at another corpus.
 */
import * as fs from 'fs';
import * as path from 'path';
import { classifyDocument, extractSmartTitle, storedPaperWords } from '../../src/utils/DocumentClassifier';
import { fileNameOf, toPaper, PAPER_GROUPS } from '../../src/utils/PaperGroups';
import { maskSensitiveData } from '../../src/utils/DataMasking';
import { HELD_OUT_SAMPLES, PAPER_SAMPLES, type PaperSample, type SampleGroup } from '../../src/utils/__tests__/paperSamples';
import type { DocumentRecord } from '../../src/database';

let seed = 11;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

/** What enrichAndIndex stores for a PDF, as getAllDocuments reads it back. */
const storedRow = (raw: string, fileName: string, folder = 'Download'): DocumentRecord => {
  const classification = classifyDocument(raw, fileName);
  const title = extractSmartTitle(raw, fileName, classification);
  const words = maskSensitiveData(raw).split(/\s+/).filter(Boolean);
  const content = [title, classification.label, fileName.replace(/\.pdf$/i, ''), ...words].join(' ').substring(0, 2000);
  return { title, content, filePath: `file:///storage/emulated/0/${folder}/${encodeURIComponent(fileName)}`, type: 'DOCUMENT', detection_type: 'TEXT', timestamp: 0 };
};

const LATIN_SLIPS: Array<[RegExp, string]> = [[/l/, '1'], [/I/, 'l'], [/O/, '0'], [/o/, '0'], [/m/, 'rn'], [/rn/, 'm'], [/S/, '5'], [/B/, '8'], [/e/, 'c'], [/i/, 'l']];
const DEVA_MARK = /[़ा-्]/;
const ocrSlips = (text: string): string =>
  text.split(' ').map(w => {
    if (w.length < 3 || rnd() >= 1 / 8) return w;
    if (DEVA_MARK.test(w)) {
      const marks = [...w].map((c, i) => (DEVA_MARK.test(c) ? i : -1)).filter(i => i >= 0);
      const at = marks[Math.floor(rnd() * marks.length)];
      return [...w].filter((_, i) => i !== at).join('');
    }
    const slips = LATIN_SLIPS.filter(([re]) => re.test(w));
    if (slips.length && rnd() < 0.75) {
      const [re, to] = slips[Math.floor(rnd() * slips.length)];
      return w.replace(re, to);
    }
    const at = Math.floor(rnd() * w.length);
    return w.slice(0, at) + w.slice(at + 1);
  }).join(' ');

interface Tally { total: number; right: number; other: number; wrongTile: number }
const tally = (): Tally => ({ total: 0, right: 0, other: 0, wrongTile: 0 });
const pct = (n: number, d: number) => (d ? Math.round((1000 * n) / d) / 10 : 0);
const summary = (t: Tally) => ({ ...t, rightPct: pct(t.right, t.total), otherPct: pct(t.other, t.total), wrongTilePct: pct(t.wrongTile, t.total) });

const runSamples = (rowOf: (s: PaperSample) => DocumentRecord, samples: PaperSample[] = PAPER_SAMPLES) => {
  const all = tally();
  const byGroup: Record<string, Tally> = {};
  const misses: Array<{ name: string; want: SampleGroup; got: string }> = [];
  for (const s of samples) {
    const got = toPaper(rowOf(s)).group as string;
    const ok = got === s.group || (s.alsoOk ?? []).includes(got as SampleGroup);
    const g = (byGroup[s.group] ??= tally());
    for (const t of [all, g]) {
      t.total += 1;
      if (ok) t.right += 1;
      if (got === 'other') t.other += 1;
      if (!ok && got !== 'other') t.wrongTile += 1;
    }
    if (!ok) misses.push({ name: s.name, want: s.group, got });
  }
  return {
    all: summary(all),
    // Real papers only: how many of the papers that have a tile still land in Other.
    papersInOtherPct: pct(
      samples.filter(s => s.group !== 'other').filter(s => toPaper(rowOf(s)).group === 'other' && !(s.alsoOk ?? []).includes('other')).length,
      samples.filter(s => s.group !== 'other').length,
    ),
    byGroup: Object.fromEntries(Object.entries(byGroup).map(([k, v]) => [k, summary(v)])),
    misses,
  };
};

/** The bench corpus's categories, as Papers tiles. undefined = not judged. */
const BENCH_GROUP: Record<string, SampleGroup[] | undefined> = {
  electricity: ['bills'], water: ['bills'], gas: ['bills'], recharge: ['bills'], payment: ['bills', 'bank'],
  id: ['id'], bank: ['bank'], salary: ['bank'], sms: ['bank', 'other', 'bills'],
  medicine: ['medical'], prescription: ['medical'], report: ['medical'],
  insurance: ['insurance'], ticket: ['tickets'], property: ['other'],
  greeting: ['other'], wedding: ['other'], chat: ['other'], news: ['other'], quote: ['other'],
  shop: ['other'], product: ['other'], notice: ['other'],
};

const runBench = (file: string) => {
  const rows = fs.readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l) as { kind: string; category: string; lines?: string[] | null; ocr?: string | null; fileName?: string | null; folder?: string | null });
  const byCategory: Record<string, Tally & { landed: Record<string, number> }> = {};
  const all = tally();
  for (const r of rows) {
    const text = (r.ocr ?? r.lines?.join('\n') ?? '').trim();
    if (!text) continue;
    let want = BENCH_GROUP[r.category];
    if (r.category === 'certificate') want = /examination|marks|school|board|university/i.test(text) ? ['study'] : ['id'];
    if (!want) continue;
    const fileName = r.kind === 'DOCUMENT' && r.fileName ? `${r.fileName}.pdf` : 'IMG_20250101_101010.jpg.pdf';
    const got = toPaper(storedRow(text, fileName, r.folder ?? 'Download')).group as string;
    const c = (byCategory[r.category] ??= { ...tally(), landed: {} });
    c.landed[got] = (c.landed[got] ?? 0) + 1;
    const ok = want.includes(got as SampleGroup);
    for (const t of [all, c]) {
      t.total += 1;
      if (ok) t.right += 1;
      if (got === 'other') t.other += 1;
      if (!ok && got !== 'other') t.wrongTile += 1;
    }
  }
  return { all: summary(all), byCategory: Object.fromEntries(Object.entries(byCategory).map(([k, v]) => [k, { ...summary(v), landed: v.landed }])) };
};

jest.setTimeout(10 * 60 * 1000);

test('paper groups', () => {
  const out: Record<string, unknown> = { tiles: PAPER_GROUPS, samples: PAPER_SAMPLES.length, heldOutSamples: HELD_OUT_SAMPLES.length };

  out.clean = runSamples(s => storedRow(s.text, s.name));
  seed = 11;
  const noisy = new Map(PAPER_SAMPLES.map(s => [s.name, ocrSlips(s.text)]));
  out.ocr = runSamples(s => storedRow(noisy.get(s.name) ?? s.text, s.name));
  out.name = runSamples(s => storedRow(`Document: ${s.name}`, s.name));
  out.heldOut = runSamples(s => storedRow(s.text, s.name), HELD_OUT_SAMPLES);
  seed = 11;
  const noisyHeld = new Map(HELD_OUT_SAMPLES.map(s => [s.name, ocrSlips(s.text)]));
  out.heldOutOcr = runSamples(s => storedRow(noisyHeld.get(s.name) ?? s.text, s.name), HELD_OUT_SAMPLES);

  // Time to sort one stored paper (the Papers tab sorts every PDF on each
  // visit): the first time, and again from the remembered result.
  const rows = [...PAPER_SAMPLES, ...HELD_OUT_SAMPLES].map(s => storedRow(s.text, s.name));
  const rounds = 20;
  let t0 = Date.now();
  for (let i = 0; i < rounds; i++) for (const r of rows) classifyDocument(storedPaperWords(r.content, r.title, fileNameOf(r.filePath)), r.filePath);
  out.msPerPaper = Math.round(((Date.now() - t0) / (rounds * rows.length)) * 1000) / 1000;
  for (const r of rows) toPaper(r);
  t0 = Date.now();
  for (let i = 0; i < rounds; i++) for (const r of rows) toPaper({ ...r });
  out.msPerPaperRemembered = Math.round(((Date.now() - t0) / (rounds * rows.length)) * 1000) / 1000;

  const corpus = process.env.EXP_CORPUS ?? path.join(__dirname, '..', '..', 'tools', 'search-bench', 'out', 'corpus.jsonl');
  if (fs.existsSync(corpus)) out.bench = runBench(corpus);

  fs.writeFileSync(process.env.EXP_OUT ?? path.join(__dirname, 'results', 'paper-groups.json'), JSON.stringify(out, null, 1));
});

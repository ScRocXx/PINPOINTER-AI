/**
 * Search: FTS5 full-text search with LIKE fallback (synonyms, phonetic
 * matching, relevance ranking), photos that look like the query (CLIP), and
 * the merge of the two. (Snippets come from utils/MatchTerms.)
 */
import { soundex } from '../utils/Soundex';
import { searchWords, termsForQueryWord } from '../utils/SearchKeys';
import { tolerantTermsForQueryWord } from '../utils/OcrTolerance';
import { parseDateQuery, type DateQuery, type DateWindow } from '../utils/DateQuery';
import { collapseCopies } from '../utils/Duplicates';
import { newestFirst, parseRecency, saysAnyOf, type Recency } from '../utils/PaperSeries';
import { fingerprintsFor } from './fileState';
import { collectionForQuery } from '../utils/Collections';
import { conceptsForText } from '../utils/ConceptTable';
import { isMashQuery } from '../utils/Mash';
import { AppLogger } from '../utils/AppLogger';
import { getDb, getReadDb, isFtsAvailable } from './connection';
import { isNoTextRow, processResults } from './documents';
import { collectionTerms } from './collectionTerms';
import { COLLECTION_COUNT_CAP } from './collections';
import { findLookAlikesAsync } from './vectors';
import type { DocumentRecord } from './types';

// ─── Synonym Map for Indian Documents ───────────────────────────────────────
// Expands common search terms to catch spelling variations and aliases
const SYNONYM_GROUPS: string[][] = [
  ['aadhaar', 'aadhar', 'aadharcard', 'aadhaarcard', 'uidai'],
  ['pancard', 'pan card', 'pan', 'permanent account number'],
  ['licence', 'license', 'driving licence', 'driving license', 'dl'],
  ['voter', 'voter id', 'voterid', 'epic', 'election'],
  ['passport', 'pasprt'],
  ['invoice', 'bill', 'tax invoice'],
  ['receipt', 'payment receipt'],
  ['salary', 'salary slip', 'payslip', 'pay slip'],
  ['marksheet', 'mark sheet', 'result', 'grade card'],
  ['certificate', 'certify', 'certification'],
  ['insurance', 'policy', 'lic'],
  ['electricity', 'electric bill', 'power bill', 'bijli'],
  ['medical', 'doctor', 'prescription', 'lab report'],
  ['property', 'deed', 'rent agreement', 'lease'],
];

// The rule for which photos count as look-alikes lives in vectors.ts.
export { MAX_VECTOR_DISTANCE } from './vectors';

// ─── Merging word matches with look-alikes ──────────────────────────────────
// Reciprocal rank fusion: a result scores weight / (RANK_K + its rank) in each
// list it is in, and the sums are sorted. Words count double, so the first
// eleven word matches come before the best look-alike; after that one
// look-alike follows every two word matches. A photo in both lists rises to
// the top. (With the usual RANK_K of 60 every one of 50 word matches outranked
// the best look-alike, so look-alikes never made the list.)
export const RANK_K = 10;
export const TEXT_WEIGHT = 2;

/** Word matches and look-alikes as one list, best first, each file once. */
export const mergeByRank = (textHits: DocumentRecord[], lookAlikes: DocumentRecord[]): DocumentRecord[] => {
  const scores = new Map<string, { doc: DocumentRecord; score: number }>();
  const add = (docs: DocumentRecord[], weight: number) => {
    const ranked = new Set<string>();
    for (const doc of docs) {
      if (ranked.has(doc.filePath)) continue;
      ranked.add(doc.filePath);
      const points = weight / (RANK_K + ranked.size);
      const entry = scores.get(doc.filePath);
      if (entry) entry.score += points;
      else scores.set(doc.filePath, { doc, score: points });
    }
  };
  add(textHits, TEXT_WEIGHT);
  add(lookAlikes, 1);
  // Array.sort is stable: equal scores keep word matches ahead of look-alikes.
  return [...scores.values()].sort((x, y) => y.score - x.score).map(e => e.doc);
};

const BY_IDS_SQL = (count: number) =>
  `SELECT id, title, content, filePath, type, detection_type, timestamp, taken_at
     FROM document_index WHERE id IN (${Array.from({ length: count }, () => '?').join(', ')})`;

/** The rows for `ids`, in the order of `ids`. */
const inIdOrder = (ids: number[], result: Parameters<typeof processResults>[0]): DocumentRecord[] => {
  const byId = new Map(processResults(result).map(doc => [doc.id, doc]));
  return ids.map(id => byId.get(id)).filter((doc): doc is DocumentRecord => !!doc);
};

/** The photos that look like the query vector, closest first (read connection, off the JS thread). */
const searchByLookAsync = async (queryVector: Float32Array, limit?: number): Promise<DocumentRecord[]> => {
  const ids = (await findLookAlikesAsync(queryVector, limit)).map(l => l.documentId);
  if (ids.length === 0) return [];
  return inIdOrder(ids, await getReadDb().execute(BY_IDS_SQL(ids.length), ids));
};

/**
 * Expand a search word with synonyms if it matches any group.
 * Returns the original word + any synonyms from the same group.
 */
const expandWithSynonyms = (word: string): string[] => {
  const lw = word.toLowerCase();
  for (const group of SYNONYM_GROUPS) {
    if (group.some(syn => syn === lw || lw.includes(syn) || syn.includes(lw))) {
      return [...new Set([lw, ...group])];
    }
  }
  return [lw];
};

/**
 * A number long enough that a paper may hold it masked: an account number or
 * a PNR the paper labels is stored as "*******6789" (utils/DataMasking), and
 * the query has no label to tell. Its last four digits find that copy too;
 * withNumbers() then drops papers that only share those four digits.
 */
const MASKABLE_NUMBER = /^\d{6,19}$/;

/** `n` as stored masked: one star per hidden digit (spaces or dashes between), then its last four. */
const maskedForm = (n: string): RegExp =>
  new RegExp(`(?<![*\\d])\\*(?:[\\s-]?\\*){${n.length - 5}}[\\s-]?${n.slice(-4)}(?!\\d)`);

/**
 * The results that hold every long number of the query, in full or masked to
 * the same length and last four digits ("30123456789" finds "A/c No
 * *******6789", not "Rs 6789"). Papers with the numbers in full come first:
 * a masked one may be another number that ends the same way.
 */
const withNumbers = (words: string[]): ((docs: DocumentRecord[]) => DocumentRecord[]) => {
  const numbers = words.filter(w => MASKABLE_NUMBER.test(w)).map(n => ({ n, masked: maskedForm(n) }));
  if (numbers.length === 0) return docs => docs;
  const textOf = (doc: DocumentRecord) => `${doc.title ?? ''} ${doc.content ?? ''}`;
  return docs => {
    const full: DocumentRecord[] = [];
    const masked: DocumentRecord[] = [];
    for (const doc of docs) {
      const text = textOf(doc);
      if (numbers.every(({ n }) => text.includes(n))) full.push(doc);
      else if (numbers.every(({ n, masked: m }) => text.includes(n) || m.test(text))) masked.push(doc);
    }
    return [...full, ...masked];
  };
};

/**
 * One FTS5 group per query word: the word itself (prefix), its romanized
 * form, its Bhasha sound key and its concept ids. e.g. दवाई →
 *   ("दवाई"* OR "davaaee"* OR "qkdv" OR "qcmedicine")
 * A long number also matches its last four digits: 30123456789 →
 *   ("30123456789"* OR "6789")
 */
const ftsGroup = (word: string): string => {
  const t = termsForQueryWord(word);
  const parts = [`"${word}"*`];
  if (t.roman) parts.push(`"${t.roman}"*`);
  if (t.key) parts.push(`"${t.key}"`);
  for (const c of t.concepts) parts.push(`"${c}"`);
  if (MASKABLE_NUMBER.test(word)) parts.push(`"${word.slice(-4)}"`);
  return parts.length === 1 ? parts[0] : `(${parts.join(' OR ')})`;
};

/**
 * The same group plus the tokens that find OCR misreadings of the word: its
 * shape keys, its folded sound key and the joined-neighbour key. e.g. भुगतान →
 *   ("भुगतान"* OR … OR "qvमुगतान" OR "qfbudtn" OR "qkbudtn" OR "qjbugtn")
 */
const tolerantFtsGroup = (word: string): string => {
  const exact = ftsGroup(word);
  const t = tolerantTermsForQueryWord(word);
  const extra = [...t.shapes, ...t.folded, ...t.joined].map(term => `"${term}"`);
  if (extra.length === 0) return exact;
  const inner = exact.startsWith('(') ? exact.slice(1, -1) : exact;
  return `(${[inner, ...extra].join(' OR ')})`;
};

/** Most results one search shows. */
const RESULT_LIMIT = 50;

/**
 * Papers and photos whose words were misread by OCR: each query word matched
 * exactly or as a likely misreading. Only what the exact search didn't find,
 * so these always come after it.
 */
const searchMisread = (
  db: ReturnType<typeof getDb>,
  words: string[],
  exact: DocumentRecord[],
  limit = RESULT_LIMIT,
): DocumentRecord[] => {
  const room = limit - exact.length;
  if (room <= 0 || words.length === 0) return [];
  const found = new Set(exact.map(d => d.id));
  const result = db.executeSync(
    `SELECT d.id, d.title, d.content, d.filePath, d.type, d.detection_type, d.timestamp, d.taken_at
     FROM fts_index f
     JOIN document_index d ON d.id = f.rowid
     WHERE f.fts_index MATCH ?
     ORDER BY rank
     LIMIT ${limit}`,
    [words.map(tolerantFtsGroup).join(' AND ')],
  );
  return processResults(result).filter(d => !found.has(d.id)).slice(0, room);
};

// ─── Dates ("Diwali photos", "pichhle mahine ka bill") ──────────────────────

/** Rows read for words + a date, before keeping those from that time. */
const DATE_SEARCH_LIMIT = 500;
/** Most photos and papers listed for a date alone. */
const DATE_LIST_LIMIT = 100;
/** Look-alikes read for a date search, before keeping those from that time. */
const DATE_LOOK_LIMIT = 400;

const inWindows = (doc: DocumentRecord, windows: ReadonlyArray<DateWindow>): boolean =>
  typeof doc.takenAt === 'number' && windows.some(w => doc.takenAt! >= w.from && doc.takenAt! < w.to);

/** Photos and papers from any of these times, newest first (rows without a date are left out). */
export const listByDate = (windows: ReadonlyArray<DateWindow>, limit = DATE_LIST_LIMIT): DocumentRecord[] => {
  if (windows.length === 0) return [];
  try {
    const result = getDb().executeSync(
      `SELECT id, title, content, filePath, type, detection_type, timestamp, taken_at
       FROM document_index
       WHERE ${windows.map(() => '(taken_at >= ? AND taken_at < ?)').join(' OR ')}
       ORDER BY taken_at DESC
       LIMIT ?`,
      [...windows.flatMap(w => [w.from, w.to]), limit],
    );
    return processResults(result);
  } catch (e) {
    AppLogger.warn('DB', 'listByDate failed:', e);
    return [];
  }
};

/** The newest photos and papers (or one kind only), by when they were taken. */
export const listNewest = (limit = DATE_LIST_LIMIT, type?: 'IMAGE' | 'DOCUMENT'): DocumentRecord[] => {
  try {
    const result = getDb().executeSync(
      `SELECT id, title, content, filePath, type, detection_type, timestamp, taken_at
       FROM document_index
       ${type ? 'WHERE type = ? ' : ''}ORDER BY taken_at DESC, id DESC
       LIMIT ?`,
      type ? [type, limit] : [limit],
    );
    return processResults(result);
  } catch (e) {
    AppLogger.warn('DB', 'listNewest failed:', e);
    return [];
  }
};

/** The word matches from that time, or everything from then when only a date was asked. */
const dateTextHits = (dq: DateQuery): DocumentRecord[] =>
  dq.rest.trim()
    ? searchByWords(dq.rest, DATE_SEARCH_LIMIT).filter(d => inWindows(d, dq.windows)).slice(0, RESULT_LIMIT)
    : listByDate(dq.windows);

// ─── "Latest" ("latest electricity bill", "pichla bill", "सबसे नया बिल") ─────

/** What a query asks besides its words: a time, and the newest first. */
export interface QueryMeaning {
  dates: DateQuery | null;
  recency: Recency | null;
}

/**
 * A query's date words ("Diwali", "last month"), then its "latest" words.
 * Words that also mean something else ("new", "naya", "last") count only
 * when no paper found for the query says them: "New India Assurance" and
 * "last date" stay word searches.
 */
export const understandQuery = (query: string): QueryMeaning => {
  const dates = parseDateQuery(query);
  const words = dates ? dates.rest : query;
  let recency = parseRecency(words);
  if (recency?.weakOnly) {
    const said = recency.words;
    if (searchByWords(words).some(d => saysAnyOf(d, said))) recency = null;
  }
  return { dates, recency };
};

/** The word results, with the query's time and "latest" words understood. */
const textHitsFor = (query: string, { dates, recency }: QueryMeaning): DocumentRecord[] => {
  if (!recency) return dates ? dateTextHits(dates) : searchByWords(query);
  if (recency.rest.trim()) {
    const found = searchByWords(recency.rest, DATE_SEARCH_LIMIT);
    return newestFirst(dates ? found.filter(d => inWindows(d, dates.windows)) : found).slice(0, RESULT_LIMIT);
  }
  const only = recency.only;
  const listed = dates
    ? listByDate(dates.windows, DATE_SEARCH_LIMIT).filter(d => !only || d.type === only)
    : listNewest(DATE_LIST_LIMIT, only);
  return newestFirst(listed).slice(0, DATE_LIST_LIMIT);
};

/**
 * Concepts that name a paper rather than what a photo shows. A search for a
 * paper ("BSES bill Dinesh", "रमेश का पैन कार्ड") or with a number in it gets
 * its word matches first and at most PAPER_LOOK_LIMIT look-alikes after them:
 * on the phone's test gallery CLIP added 38 look-alikes to every paper search
 * (0.1% of them answers; drawn papers all look alike) and pushed the right
 * paper down in 8 searches.
 */
const PAPER_CONCEPTS = new Set([
  'aadhaar', 'pancard', 'voterid', 'licence', 'passport', 'ration', 'idcard', 'certificate', 'birth', 'marksheet',
  'bill', 'receipt', 'electricity', 'water', 'gas', 'bank', 'payment', 'salary', 'pension', 'tax', 'insurance',
  'property', 'rent', 'ticket', 'train', 'prescription', 'report', 'letter',
]);
export const PAPER_LOOK_LIMIT = 10;

/** True when the search asks for a paper (names one, or has a number), not for what a photo shows. */
export const asksForPaper = (query: string): boolean =>
  /\d{3,}/.test(query) || conceptsForText(searchWords(query)).some(id => PAPER_CONCEPTS.has(id));

/** Word and look-alike results: merged by rank, or for "latest" the words first and each part newest first. */
const combine = (textHits: DocumentRecord[], lookAlikes: DocumentRecord[], recency: Recency | null, query = ''): DocumentRecord[] => {
  if (lookAlikes.length === 0) return textHits;
  if (!recency && asksForPaper(query) && textHits.length > 0) {
    const found = new Set(textHits.map(d => d.filePath));
    return [...textHits, ...lookAlikes.filter(d => !found.has(d.filePath)).slice(0, PAPER_LOOK_LIMIT)];
  }
  if (!recency) return mergeByRank(textHits, lookAlikes);
  const found = new Set(textHits.map(d => d.id));
  return [...textHits, ...newestFirst(lookAlikes.filter(d => !found.has(d.id)))];
};

/** Results with byte-identical copies (WhatsApp keeps several) shown once. */
const withoutCopies = (docs: DocumentRecord[]): DocumentRecord[] =>
  collapseCopies(docs, fingerprintsFor(docs.map(d => d.filePath)));

/**
 * Search documents by their words: FTS5 if available, else LIKE. Title and
 * content, every word of the query must match (filler words like "of" are
 * left out), synonym expansion for common Indian document terms. A query
 * that names a Home collection ("ID cards", "पहचान पत्र") finds every concept
 * in it (Aadhaar, PAN, voter ID...) instead of the words. Dates and "latest"
 * words are understood (see textHitsFor); byte-identical copies show once.
 *
 * Sync and quick (an FTS query capped at 50 rows, a few ms): what search
 * shows right away. Look-alikes are added by searchDocumentsAsync.
 */
export const searchDocuments = (query: string): DocumentRecord[] =>
  withoutCopies(textHitsFor(query, understandQuery(query)));

/**
 * searchDocuments plus, when `queryVector` is given, the photos that look
 * like the query:
 *
 *  1. Words, as in searchDocuments.
 *  2. Look: photos that stand out as close to the query vector. This scan
 *     reads every photo's vector, so it runs on the read connection, off the
 *     JS thread.
 *  3. The two lists merged by rank (see mergeByRank). "Latest" words
 *     ("latest bill", "pichla bill") put each list newest first instead
 *     (utils/PaperSeries), words before look-alikes.
 *  4. Byte-identical copies shown once.
 */
export const searchDocumentsAsync = async (query: string, queryVector?: Float32Array): Promise<DocumentRecord[]> =>
  withoutCopies(await searchDocumentsAsyncWithCopies(query, queryVector));

const searchDocumentsAsyncWithCopies = async (query: string, queryVector?: Float32Array): Promise<DocumentRecord[]> => {
  const meaning = understandQuery(query);
  const dq = meaning.dates;
  const textHits = textHitsFor(query, meaning);
  if (!queryVector || !query.trim()) return textHits;
  const t0 = Date.now();
  try {
    const lookAlikes = dq
      ? (await searchByLookAsync(queryVector, DATE_LOOK_LIMIT)).filter(d => inWindows(d, dq.windows))
      : await searchByLookAsync(queryVector);
    AppLogger.info('DB', `Look-alike search took ${Date.now() - t0}ms (off the JS thread). Found ${lookAlikes.length} photos.`);
    return combine(textHits, lookAlikes, meaning.recency, query);
  } catch (e) {
    AppLogger.warn('DB', 'Look-alike search failed, showing word matches only:', e);
    return textHits;
  }
};

/** Word results never include photos without text (only the NO_TEXT placeholder): they hold no words. */
const searchByWords = (query: string, wanted = RESULT_LIMIT): DocumentRecord[] =>
  searchByWordsWithPlaceholders(query, wanted).filter(d => !isNoTextRow(d));

const searchByWordsWithPlaceholders = (query: string, wanted = RESULT_LIMIT): DocumentRecord[] => {
  const t0 = Date.now();
  try {
    const db = getDb();
    const trimmed = query.trim();
    if (!trimmed) return [];

    let results: DocumentRecord[] = [];
    // Split query into individual words for multi-word AND matching
    const words = searchWords(trimmed);
    const safeQuery = words.join(' ');
    // "ID cards" means any ID card: match the collection's concept tokens
    // and phrases (any of them) instead of the words "id" AND "cards".
    const collection = collectionTerms(collectionForQuery(trimmed));
    const collectionFts = collection?.fts ?? '';
    // A Home tile opens its collection: list all of it, as the tile counts it
    // (the phone showed "Bank 370" opening a search with 97).
    const limit = collection ? COLLECTION_COUNT_CAP : wanted;
    // Keyboard mash ("jjjjjj", "asdfghjkl"): exact matches only, none of the loose layers below.
    const mash = !collection && isMashQuery(words);
    // A long number matched by its last four digits must be that number, masked.
    const keep = withNumbers(collection ? [] : words);

    if (isFtsAvailable() && safeQuery) {
      try {
        // Build FTS5 query: each word with wildcard, AND-joined
        const ftsTerms = collectionFts || words.map(ftsGroup).join(' AND ');
        const ftsResults = db.executeSync(
          `SELECT d.id, d.title, d.content, d.filePath, d.type, d.detection_type, d.timestamp, d.taken_at
           FROM fts_index f
           JOIN document_index d ON d.id = f.rowid
           WHERE f.fts_index MATCH ?
           ORDER BY rank
           LIMIT ${limit}`,
          [ftsTerms]
        );
        results = keep(processResults(ftsResults));
        // Then the typed words as OCR may have misread them ("rnedicine",
        // "मुगतान"), after the exact ones. A collection ("Medicine") too: a
        // paper that says "rnedicine" belongs in it.
        try {
          if (!mash) results = [...results, ...keep(searchMisread(db, words, results, limit))];
        } catch (err) {
          AppLogger.warn('DB', `Misread search failed for "${trimmed}":`, err);
        }
        if (results.length > 0) {
          AppLogger.info('DB', `FTS5 Search for "${safeQuery}" took ${Date.now() - t0}ms. Found ${results.length} hits.`);
          return results;
        }
      } catch (err) {
        AppLogger.warn('DB', `FTS5 matches failed for query "${trimmed}":`, err);
      }
    }

    if (mash) return results;

    // Fallback: LIKE search with multi-word AND + synonym expansion
    // For each word, expand synonyms and build (content LIKE %syn1% OR content LIKE %syn2% OR title LIKE %syn1% ...)
    const whereClauses: string[] = [];
    const params: string[] = [];

    if (collection) {
      // One OR group over the collection's terms.
      whereClauses.push(`(${collection.like.map(() => 'content LIKE ? COLLATE NOCASE').join(' OR ')})`);
      params.push(...collection.like);
    }
    for (const word of collection ? [] : words.length > 0 ? words : [trimmed]) {
      const expanded = expandWithSynonyms(word);
      const orParts: string[] = [];
      for (const syn of expanded) {
        orParts.push('content LIKE ? COLLATE NOCASE');
        params.push(`%${syn}%`);
        orParts.push('title LIKE ? COLLATE NOCASE');
        params.push(`%${syn}%`);
      }
      // Sound key and concept tokens from the search tail
      const t = termsForQueryWord(word);
      for (const extra of [t.roman, t.key, ...t.concepts]) {
        if (!extra) continue;
        orParts.push('content LIKE ? COLLATE NOCASE');
        params.push(`%${extra}%`);
      }
      // A long number stored masked keeps its last four digits (withNumbers checks the rest).
      if (MASKABLE_NUMBER.test(word)) {
        orParts.push('content LIKE ? COLLATE NOCASE');
        params.push(`%${word.slice(-4)}%`);
      }
      // Also match via Soundex code (phonetic matching), only beside other words: a lone word that
      // appears nowhere ("saxophone") matched 20 papers by sound; with nothing found, the typo
      // rescue (edits against the person's own words) runs instead, which the desk bench scores better.
      const sx = soundex(word);
      if (words.length > 1 && sx && sx.length === 4) {
        orParts.push('content LIKE ? COLLATE NOCASE');
        params.push(`%${sx}%`);
      }
      whereClauses.push(`(${orParts.join(' OR ')})`);
    }

    const whereSQL = whereClauses.join(' AND ');
    const likeResults = db.executeSync(
      `SELECT id, title, content, filePath, type, detection_type, timestamp, taken_at
       FROM document_index
       WHERE ${whereSQL}
       ORDER BY timestamp DESC
       LIMIT ${limit}`,
      params
    );
    results = keep(processResults(likeResults));

    AppLogger.info('DB', `Enhanced Search for "${trimmed}" took ${Date.now() - t0}ms. Found ${results.length} hits.`);

    // ─── Relevance Ranking ────────────────────────────────────────────
    // Score and re-sort results so the most relevant appear first
    const rankedResults = rankResults(results, trimmed, words);

    // ─── Deduplication ───────────────────────────────────────────────
    // Same file may be indexed multiple times; keep only the top-ranked entry
    const seen = new Set<string>();
    const dedupedResults = rankedResults.filter(doc => {
      if (seen.has(doc.filePath)) return false;
      seen.add(doc.filePath);
      return true;
    });

    return dedupedResults;
  } catch (e) {
    AppLogger.error('DB', `Search Failed after ${Date.now() - t0}ms:`, e);
    return [];
  }
};

// ─── Relevance Ranking ──────────────────────────────────────────────────────

const rankResults = (results: DocumentRecord[], query: string, words: string[]): DocumentRecord[] => {
  const lowerQuery = query.toLowerCase();

  const scored = results.map(doc => {
    let score = 0;
    const lowerContent = (doc.content || '').toLowerCase();
    const lowerTitle = (doc.title || '').toLowerCase();

    // Title match — highest priority
    if (lowerTitle.includes(lowerQuery)) score += 50;
    for (const w of words) {
      if (lowerTitle.includes(w.toLowerCase())) score += 15;
    }

    // Exact phrase match in content
    if (lowerContent.includes(lowerQuery)) score += 30;

    // Individual word matches in content
    for (const w of words) {
      if (lowerContent.includes(w.toLowerCase())) score += 10;
    }

    // Recency boost (0-10 points, decays over 30 days)
    if (doc.timestamp) {
      const ageMs = Date.now() - doc.timestamp;
      const ageDays = ageMs / (1000 * 60 * 60 * 24);
      score += Math.max(0, 10 - Math.floor(ageDays / 3));
    }

    return { doc, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.map(s => s.doc);
};

/**
 * Tests for src/database/search.ts — FTS5 search, LIKE fallback, photos that
 * look like the query (vector search) and their merge with word matches, synonym expansion, soundex phonetics, relevance ranking,
 * deduplication, and snippet extraction.
 *
 * Strategy: runs against the REAL database modules (connection + documents)
 * backed by the repo's in-memory op-sqlite mock (__mocks__/op-sqlite.js).
 * Mock behaviors these tests rely on:
 *   - DDL is a no-op → isFtsAvailable()/isVecAvailable() are true after setup
 *   - FTS5 MATCH → case-insensitive substring over title+content (AND/OR honored)
 *   - vec_index → real L2 distances between the stored vectors and the query
 *   - LIKE → the generated WHERE clause is actually evaluated
 *   - open() caches per DB name → reset via __resetAll + closeDatabase
 * To reach the LIKE/ranking code while FTS is available, tests either use
 * queries FTS cannot match (synonym-only hits) or spy isFtsAvailable → false.
 */
import * as connection from '../connection';
import { NO_TEXT, indexDocument } from '../documents';
import { setFingerprint } from '../fileState';
import { getEmbeddingCount, indexEmbedding, MIN_PHOTOS_FOR_STAND_OUT } from '../vectors';
import { soundex } from '../../utils/Soundex';
import { asksForPaper, mergeByRank, searchDocuments, searchDocumentsAsync, understandQuery, MAX_VECTOR_DISTANCE, PAPER_LOOK_LIMIT, RANK_K, TEXT_WEIGHT } from '../search';
import type { DocumentRecord } from '../types';

// Top-level import: jest's moduleNameMapper routes this to the SAME mock
// instance the source modules use. (jest.requireMock() would double-evaluate
// the mock and clear dead state while real data leaks between tests.)
import { __resetAll } from '@op-engineering/op-sqlite';

declare module '@op-engineering/op-sqlite' {
  // Test-only export provided by __mocks__/op-sqlite.js (routed via jest
  // moduleNameMapper). Augmentation so tsc accepts the import above; the
  // real native module has no such export. Runtime is unaffected.
  // eslint-disable-next-line @typescript-eslint/no-shadow
  export const __resetAll: () => void;
}

interface CorpusDoc {
  title: string | null;
  content: string;
  filePath: string;
  type: 'DOCUMENT' | 'IMAGE';
  detection: 'TEXT' | 'OBJECT';
}

// Fixed corpus. Chosen so that:
//  - no content triggers DataMasking (no long digit runs / PAN patterns)
//  - no title/content contains the substring "dl" (keeps the "dl" synonym
//    test on the LIKE path instead of FTS)
const CORPUS: CorpusDoc[] = [
  { title: 'Aadhaar Card', content: 'identity proof issued to resident', filePath: '/docs/aadhaar.pdf', type: 'DOCUMENT', detection: 'TEXT' },
  { title: 'PAN Card', content: 'permanent account number details', filePath: '/docs/pan.pdf', type: 'DOCUMENT', detection: 'TEXT' },
  { title: 'March Invoice', content: 'tax invoice for march services', filePath: '/docs/invoice.pdf', type: 'DOCUMENT', detection: 'TEXT' },
  { title: null, content: 'beach sunset photo from goa trip', filePath: '/photos/goa.jpg', type: 'IMAGE', detection: 'OBJECT' },
  { title: 'Driving Licence', content: 'license to drive renewed', filePath: '/docs/dl.pdf', type: 'DOCUMENT', detection: 'TEXT' },
  { title: 'Salary June', content: 'monthly salary slip for june', filePath: '/docs/salary.pdf', type: 'DOCUMENT', detection: 'TEXT' },
  { title: 'Passport', content: 'travel document for abroad', filePath: '/docs/passport.pdf', type: 'DOCUMENT', detection: 'TEXT' },
  { title: 'Notes', content: 'aadhaar number noted', filePath: '/docs/notes.pdf', type: 'DOCUMENT', detection: 'TEXT' },
];

const FIXED_TS = 1720000000000;

const paths = (docs: DocumentRecord[]): string[] => docs.map((d) => d.filePath);

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  __resetAll();
  connection.closeDatabase(); // drop the singleton so getDb re-opens the fresh mock
  connection.setupDatabase();
  // Pin timestamps so ranking ties are deterministic.
  const dateSpy = jest.spyOn(Date, 'now').mockReturnValue(FIXED_TS);
  for (const d of CORPUS) {
    indexDocument(d.title, d.content, d.filePath, d.type, d.detection);
  }
  dateSpy.mockRestore();
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('searchDocuments — input validation', () => {
  test('empty query returns []', () => {
    expect(searchDocuments('')).toEqual([]);
  });

  test('whitespace-only query returns []', () => {
    expect(searchDocuments('   \n\t  ')).toEqual([]);
  });

  test('query that sanitizes to nothing returns [] without crashing', () => {
    // "()" → trimmed non-empty, but safeQuery becomes "" → LIKE on "()"
    expect(searchDocuments('()')).toEqual([]);
    expect(searchDocuments('!!!')).toEqual([]);
  });
});

describe('searchDocuments — FTS5 path', () => {
  test('finds a term present in content', () => {
    expect(paths(searchDocuments('goa'))).toEqual(['/photos/goa.jpg']);
  });

  test('finds a term present only in the title', () => {
    // "licence" appears in the title but the content only has "license"
    expect(paths(searchDocuments('licence'))).toEqual(['/docs/dl.pdf']);
  });

  test('"card" after a word that names the paper is not required; the card itself comes first', () => {
    // /docs/notes.pdf has "aadhaar" but not "card". Papers rarely print "card" (FINDINGS 4: a PAN card
    // says "Permanent Account Number"), so "aadhaar card" means the Aadhaar paper, ranked first.
    expect(searchDocuments('aadhaar card').map(d => d.filePath)).toEqual(['/docs/aadhaar.pdf', '/docs/notes.pdf']);
  });

  test('matching is case-insensitive', () => {
    expect(paths(searchDocuments('AADHAAR'))).toEqual([
      '/docs/aadhaar.pdf',
      '/docs/notes.pdf',
    ]);
  });

  test('special characters are stripped before matching', () => {
    expect(paths(searchDocuments('aadhaar!!'))).toEqual(paths(searchDocuments('aadhaar')));
  });

  test('results are full DocumentRecords', () => {
    const [hit] = searchDocuments('passport');
    expect(hit).toMatchObject({
      title: 'Passport',
      content: 'travel document for abroad',
      filePath: '/docs/passport.pdf',
      type: 'DOCUMENT',
      detection_type: 'TEXT',
    });
    expect(typeof hit.id).toBe('number');
    expect(typeof hit.timestamp).toBe('number');
  });
});

describe('photos without text (stored as a placeholder) never come back for words', () => {
  // FINDINGS 8: "image", "img" and even "imag" listed 50 random photos without text.
  test('"image", "img", "imag" find no placeholder rows; a photo that really says "image" still comes back', () => {
    indexDocument(null, NO_TEXT, '/photos/blank1.jpg', 'IMAGE', 'TEXT');
    indexDocument(null, NO_TEXT, '/photos/blank2.jpg', 'IMAGE', 'OBJECT');
    indexDocument(null, 'Image quality settings', '/photos/settings.png', 'IMAGE', 'TEXT');
    for (const q of ['image', 'img', 'imag']) {
      expect(paths(searchDocuments(q))).not.toEqual(expect.arrayContaining(['/photos/blank1.jpg']));
      expect(paths(searchDocuments(q))).not.toEqual(expect.arrayContaining(['/photos/blank2.jpg']));
    }
    expect(paths(searchDocuments('image'))).toContain('/photos/settings.png');
  });
});

describe('searchDocuments — LIKE fallback with synonym expansion', () => {
  test('"bill" finds the invoice doc via the invoice synonym group (FTS cannot match)', () => {
    // FTS `"bill"*` matches nothing; LIKE expands bill → invoice/bill/tax invoice
    expect(paths(searchDocuments('bill'))).toEqual(['/docs/invoice.pdf']);
  });

  test('"dl" finds the driving licence doc via synonym expansion', () => {
    expect(paths(searchDocuments('dl'))).toEqual(['/docs/dl.pdf']);
  });

  test('"payslip" finds the salary slip doc via synonym expansion', () => {
    expect(paths(searchDocuments('payslip'))).toEqual(['/docs/salary.pdf']);
  });

  test('"pancard" finds the PAN card doc via the "pan card" synonym', () => {
    expect(paths(searchDocuments('pancard'))).toEqual(['/docs/pan.pdf']);
  });

  test('synonyms do not leak across groups: "passport" matches only the passport doc', () => {
    expect(paths(searchDocuments('passport'))).toEqual(['/docs/passport.pdf']);
  });

  test('a query with no synonym group and no match returns []', () => {
    expect(searchDocuments('xylophone')).toEqual([]);
  });
});

describe('searchDocuments — phonetic (soundex) matching', () => {
  test('in a search of several words, finds a doc containing the soundex code of one of them', () => {
    const code = soundex('kathmandu');
    expect(code).toHaveLength(4);
    indexDocument('Travel', `booking reference ${code} confirmed`, '/docs/travel.pdf', 'DOCUMENT', 'TEXT');
    // "kathmandu" itself appears nowhere, so FTS misses; LIKE matches %<code>% (and "booking" anchors it)
    expect(paths(searchDocuments('booking kathmandu'))).toEqual(['/docs/travel.pdf']);
  });

  test('a single word that appears nowhere is not matched by sound alone ("saxophone" found 20 on the desk)', () => {
    const code = soundex('kathmandu');
    indexDocument('Travel', `booking reference ${code} confirmed`, '/docs/travel.pdf', 'DOCUMENT', 'TEXT');
    // Nothing found: the typo rescue (search/SearchPipeline) gets its turn instead.
    expect(searchDocuments('kathmandu')).toEqual([]);
  });

  test('does not false-positive on an unrelated word with a different soundex code', () => {
    const code = soundex('kathmandu');
    indexDocument('Travel', `booking reference ${code} confirmed`, '/docs/travel.pdf', 'DOCUMENT', 'TEXT');
    expect(soundex('everest')).not.toBe(code);
    expect(searchDocuments('everest')).toEqual([]);
  });
});

describe('searchDocuments — relevance ranking (LIKE path)', () => {
  beforeEach(() => {
    // Force the LIKE path so rankResults actually runs (FTS returns early).
    jest.spyOn(connection, 'isFtsAvailable').mockReturnValue(false);
  });

  test('title match outranks content-only match', () => {
    // docA: "aadhaar" in title (50 + 15); notes.pdf: "aadhaar" in content (30 + 10)
    expect(paths(searchDocuments('aadhaar'))).toEqual([
      '/docs/aadhaar.pdf',
      '/docs/notes.pdf',
    ]);
  });

  test('synonym query ranks a title word above a content word', () => {
    // Neither doc contains "uidai"/"invoice" literally in FTS terms; both match
    // via synonym expansion. X has "invoice" in the title (+15), Y only in
    // content (+10).
    indexDocument('Aadhaar Invoice', 'monthly statement', '/docs/aadhaar-invoice.pdf', 'DOCUMENT', 'TEXT');
    indexDocument('Statement', 'aadhaar invoice copy', '/docs/statement.pdf', 'DOCUMENT', 'TEXT');
    expect(paths(searchDocuments('uidai invoice'))).toEqual([
      '/docs/aadhaar-invoice.pdf',
      '/docs/statement.pdf',
    ]);
  });

  test('exact phrase match outranks scattered word matches', () => {
    indexDocument('E', 'my tax bill is due', '/docs/taxbill.pdf', 'DOCUMENT', 'TEXT');
    indexDocument('F', 'tax planning and bill payments', '/docs/taxplan.pdf', 'DOCUMENT', 'TEXT');
    // taxbill: phrase(30)+words(20)=50; taxplan: words only=20; invoice: "tax"+10
    // via the aggressive "tax"→invoice/bill synonym expansion
    expect(paths(searchDocuments('tax bill'))).toEqual([
      '/docs/taxbill.pdf',
      '/docs/taxplan.pdf',
      '/docs/invoice.pdf',
    ]);
  });
});

describe('searchDocuments — dedup and limits', () => {
  test('dedupes multiple rows sharing a filePath, keeping the top-ranked one', () => {
    jest.spyOn(connection, 'isFtsAvailable').mockReturnValue(false);
    const db = connection.getDb();
    const insert =
      'INSERT INTO document_index (title, content, filePath, type, detection_type, timestamp) VALUES (?, ?, ?, ?, ?, ?)';
    // Bypass indexDocument's DELETE-first pattern to create true duplicates.
    db.executeSync(insert, ['Dup One', 'uniqueword alpha', '/docs/dup.pdf', 'DOCUMENT', 'TEXT', FIXED_TS]);
    db.executeSync(insert, ['Dup Two', 'uniqueword beta', '/docs/dup.pdf', 'DOCUMENT', 'TEXT', FIXED_TS]);
    const res = searchDocuments('uniqueword');
    expect(res).toHaveLength(1);
    expect(res[0].filePath).toBe('/docs/dup.pdf');
  });

  test('caps results at 50', () => {
    for (let i = 0; i < 55; i++) {
      indexDocument(`Limit ${i}`, `limittest document number ${i}`, `/docs/limit-${i}.pdf`, 'DOCUMENT', 'TEXT');
    }
    expect(searchDocuments('limittest')).toHaveLength(50);
  });
});

// A unit vector at a chosen cosine to the query vector QUERY (the first axis).
const QUERY = (() => {
  const v = new Float32Array(512);
  v[0] = 1;
  return v;
})();
const atCosine = (cosine: number, axis: number): Float32Array => {
  const v = new Float32Array(512);
  v[0] = cosine;
  v[axis] = Math.sqrt(1 - cosine * cosine);
  return v;
};

/** Index a photo with no words in common with any query here, at `cosine` to QUERY. */
const addPhoto = (name: string, cosine: number, axis: number): string => {
  const path = `/photos/${name}.jpg`;
  const id = indexDocument(null, `label${name}`, path, 'IMAGE', 'OBJECT');
  indexEmbedding(id!, atCosine(cosine, axis));
  return path;
};

describe('searchDocumentsAsync — photos that look like the query', () => {
  test('with no photo vectors, a query vector changes nothing', async () => {
    expect(paths(await searchDocumentsAsync('aadhaar', QUERY))).toEqual(paths(searchDocuments('aadhaar')));
    expect(await searchDocumentsAsync('zzz-no-match-qqq', QUERY)).toEqual([]);
  });

  test('photos that stand out from the rest are found without any matching word, closest first', async () => {
    for (let i = 0; i < MIN_PHOTOS_FOR_STAND_OUT + 4; i++) addPhoto(`far${i}`, 0.05, 2 + i);
    const close = addPhoto('close', 0.3, 100);
    const closest = addPhoto('closest', 0.4, 101);
    expect(paths(await searchDocumentsAsync('zzzlook', QUERY))).toEqual([closest, close]);
  });

  test('when every photo is about as close as the others, none is shown', async () => {
    // Nonsense text sits close to all photos alike: each one here is inside
    // the old fixed limit, and none stands out.
    for (let i = 0; i < MIN_PHOTOS_FOR_STAND_OUT + 4; i++) addPhoto(`same${i}`, 0.25 + i * 0.001, 2 + i);
    expect(Math.sqrt(2 - 2 * 0.25)).toBeLessThan(MAX_VECTOR_DISTANCE);
    expect(await searchDocumentsAsync('hzjsbsjd', QUERY)).toEqual([]);
  });

  test('a gallery where most photos match still finds them', async () => {
    const matches: string[] = [];
    for (let i = 0; i < 20; i++) matches.push(addPhoto(`family${i}`, 0.32 - i * 0.001, 2 + i));
    for (let i = 0; i < 6; i++) addPhoto(`other${i}`, 0.05, 40 + i);
    expect(paths(await searchDocumentsAsync('zzzlook', QUERY))).toEqual(matches);
  });

  test('a very small gallery falls back to the fixed limit', async () => {
    const close = addPhoto('close', 0.3, 2);
    addPhoto('far', 0.05, 3);
    expect(paths(await searchDocumentsAsync('zzzlook', QUERY))).toEqual([close]);
  });

  test('a photo that matches the words and the look comes first', async () => {
    for (let i = 0; i < MIN_PHOTOS_FOR_STAND_OUT + 4; i++) addPhoto(`far${i}`, 0.05, 2 + i);
    const lookOnly = addPhoto('lookonly', 0.4, 100);
    const goaId = connection.getDb().executeSync('SELECT id FROM document_index WHERE filePath = ? LIMIT 1', ['/photos/goa.jpg']);
    indexEmbedding((goaId.rows[0] as { id: number }).id, atCosine(0.3, 101));
    // "trip" is only in the goa photo's text; "lookonly" is closer by look.
    expect(paths(await searchDocumentsAsync('trip', QUERY))).toEqual(['/photos/goa.jpg', lookOnly]);
  });

  test('the word results lead, with or without a query vector', async () => {
    // "card" after "aadhaar" is not required (FINDINGS 4); the Aadhaar paper still comes first.
    expect((await searchDocumentsAsync('aadhaar card', QUERY))[0].filePath).toBe('/docs/aadhaar.pdf');
  });
});

describe('a search for a paper: its word matches first, few look-alikes (phone: 38 per paper search)', () => {
  test('asksForPaper: paper words or a number, not photo words', () => {
    expect(asksForPaper('BSES bill Dinesh')).toBe(true);
    expect(asksForPaper('रमेश का पैन कार्ड')).toBe(true);
    expect(asksForPaper('pnr 4512345678')).toBe(true);
    expect(asksForPaper('dog')).toBe(false);
    expect(asksForPaper('family photo')).toBe(false);
  });

  test('every word match comes before the look-alikes, which are capped', async () => {
    for (let i = 0; i < MIN_PHOTOS_FOR_STAND_OUT + 4; i++) addPhoto(`far${i}`, 0.05, 2 + i);
    for (let i = 0; i < PAPER_LOOK_LIMIT + 6; i++) addPhoto(`billlike${i}`, 0.4 - i * 0.001, 200 + i);
    const bills: string[] = [];
    for (let i = 0; i < 15; i++) {
      bills.push(`/docs/bses${i}.pdf`);
      indexDocument(null, `BSES electricity bill Dinesh ${i}`, `/docs/bses${i}.pdf`, 'DOCUMENT', 'TEXT');
    }
    const found = paths(await searchDocumentsAsync('BSES bill Dinesh', QUERY));
    expect(found.slice(0, 15).sort()).toEqual([...bills].sort());
    expect(found.length).toBe(15 + PAPER_LOOK_LIMIT);
  });
});

describe('searchDocumentsAsync — the look-alike scan off the JS thread', () => {
  test('without a query vector it finds what searchDocuments finds, in the same order', async () => {
    for (let i = 0; i < MIN_PHOTOS_FOR_STAND_OUT + 4; i++) addPhoto(`far${i}`, 0.05, 2 + i);
    addPhoto('lookonly', 0.4, 100);

    for (const q of ['trip', 'zzzlook', 'aadhaar card', 'goa', '']) {
      expect(paths(await searchDocumentsAsync(q))).toEqual(paths(searchDocuments(q)));
    }
  });

  test('an empty query finds nothing, even with a query vector', async () => {
    for (let i = 0; i < MIN_PHOTOS_FOR_STAND_OUT + 4; i++) addPhoto(`far${i}`, 0.05, 2 + i);
    addPhoto('lookonly', 0.4, 100);
    expect(await searchDocumentsAsync('', QUERY)).toEqual([]);
    expect(await searchDocumentsAsync('   ', QUERY)).toEqual([]);
  });

  test('runs the vector queries on the read connection, never with executeSync', async () => {
    for (let i = 0; i < MIN_PHOTOS_FOR_STAND_OUT + 4; i++) addPhoto(`far${i}`, 0.05, 2 + i);
    const closest = addPhoto('closest', 0.4, 101);
    const db = connection.getDb();
    const real = db.executeSync.bind(db);
    const vecOnJsThread: string[] = [];
    jest.spyOn(db, 'executeSync').mockImplementation(((sql: string, params?: unknown[]) => {
      if (/vec_index|vec_distance/.test(sql)) vecOnJsThread.push(sql);
      return real(sql, params as never);
    }) as never);
    expect(paths(await searchDocumentsAsync('zzzlook', QUERY))).toEqual([closest]);
    expect(vecOnJsThread).toEqual([]);
  });

  test('a failing read connection still returns the word matches', async () => {
    jest.spyOn(connection.getReadDb(), 'execute').mockImplementation((() => Promise.reject(new Error('no vec0'))) as never);
    expect(paths(await searchDocumentsAsync('goa', QUERY))).toEqual(['/photos/goa.jpg']);
  });
});

describe('searchDocuments — words OCR misread', () => {
  const add = (content: string, filePath: string) => indexDocument(null, content, filePath, 'IMAGE', 'TEXT');

  test('finds an English word with a misread letter, after exact matches', () => {
    add('rnedicine twice a day', '/photos/misread.jpg');
    add('medicine after food', '/photos/exact.jpg');
    expect(paths(searchDocuments('medicine'))).toEqual(['/photos/exact.jpg', '/photos/misread.jpg']);
  });

  test('finds a Hindi word with a look-alike letter, typed in Hindi or Hinglish', () => {
    add('मुगतान रसीद', '/photos/receipt.jpg');
    expect(paths(searchDocuments('भुगतान'))).toEqual(['/photos/receipt.jpg']);
    expect(paths(searchDocuments('bhugtan'))).toEqual(['/photos/receipt.jpg']);
  });

  test('finds a word OCR split in two', () => {
    add('elec tricity board', '/photos/split.jpg');
    expect(paths(searchDocuments('electricity'))).toEqual(['/photos/split.jpg']);
  });

  test('finds a Hindi word whose vowel sign OCR dropped', () => {
    add('बजली का बिल', '/photos/bijli.jpg');
    expect(paths(searchDocuments('बिजली'))).toEqual(['/photos/bijli.jpg']);
  });

  test('every word must still match, exactly or as a misreading', () => {
    add('rnedicine twice a day', '/photos/misread.jpg');
    expect(searchDocuments('medicine passport')).toEqual([]);
  });

  test('leaves unrelated words alone', () => {
    add('rnedicine twice a day', '/photos/misread.jpg');
    expect(searchDocuments('ticket')).toEqual([]);
  });

  test('a collection search adds papers whose words OCR misread, and only for that collection', () => {
    add('rnedicine twice a day', '/photos/misread.jpg');
    add('tablet after food prescription', '/photos/rx.jpg');
    expect(paths(searchDocuments('medicine'))).toEqual(['/photos/rx.jpg', '/photos/misread.jpg']);
    expect(paths(searchDocuments('ID cards'))).not.toContain('/photos/misread.jpg');
  });

  test('misread matches never push out exact ones', () => {
    add('rnedicine twice a day', '/photos/misread.jpg');
    add('passport renewal', '/photos/passport2.jpg');
    const found = paths(searchDocuments('passport'));
    expect(found[0]).toBe('/docs/passport.pdf');
    expect(found).not.toContain('/photos/misread.jpg');
  });
});

describe('searchDocuments — dates ("Diwali photos", "pichhle mahine ka bill")', () => {
  const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 19).getTime();
  const photo = (content: string, filePath: string, takenAt: number | null) =>
    indexDocument(null, content, filePath, 'IMAGE', 'TEXT', takenAt);

  beforeEach(() => {
    photo('lamps rangoli', '/photos/diwali23.jpg', at(2023, 11, 12));
    photo('sweets box', '/photos/diwali22.jpg', at(2022, 10, 24));
    photo('electricity bill amount', '/photos/bill-nov.jpg', at(2023, 11, 13));
    photo('electricity bill amount', '/photos/bill-jun.jpg', at(2023, 6, 2));
    photo('random', '/photos/no-date.jpg', null);
  });

  test('a festival alone lists everything from its days, every year, newest first', () => {
    expect(paths(searchDocuments('diwali photos'))).toEqual(['/photos/bill-nov.jpg', '/photos/diwali23.jpg', '/photos/diwali22.jpg']);
    expect(paths(searchDocuments('दिवाली 2022'))).toEqual(['/photos/diwali22.jpg']);
  });

  test('other words are looked for only in that time', () => {
    expect(paths(searchDocuments('diwali bill'))).toEqual(['/photos/bill-nov.jpg']);
    expect(paths(searchDocuments('bill'))).toEqual(expect.arrayContaining(['/photos/bill-nov.jpg', '/photos/bill-jun.jpg']));
  });

  test('rows without a date are left out of date searches', () => {
    expect(paths(searchDocuments('june 2023'))).toEqual(['/photos/bill-jun.jpg']);
    expect(paths(searchDocuments('2023'))).not.toContain('/photos/no-date.jpg');
  });

  test('the async search does the same', async () => {
    expect(paths(await searchDocumentsAsync('diwali bill'))).toEqual(['/photos/bill-nov.jpg']);
  });
});

describe('searchDocuments — newest first ("latest electricity bill", "pichla bill")', () => {
  const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12).getTime();
  const bill = (text: string, filePath: string, takenAt: number | null = null) =>
    indexDocument(null, text, filePath, 'DOCUMENT', 'TEXT', takenAt);
  const LATEST = ['/docs/bses-oct.pdf', '/docs/shop-sep.pdf', '/docs/bses-sep.pdf', '/docs/bses-aug.pdf'];

  beforeEach(() => {
    // Not indexed in date order, so word order isn't date order.
    bill('BSES electricity bill Consumer No: 150123456 Bill Date: 05/08/2025', '/docs/bses-aug.pdf');
    bill('BSES electricity bill Consumer No: 150123456 Bill Date: 05/10/2025', '/docs/bses-oct.pdf');
    bill('BSES electricity bill Consumer No: 150123456 Bill Date: 05/09/2025', '/docs/bses-sep.pdf');
    bill('Shop electricity bill Consumer No: 999888777 Bill Date: 07/09/2025', '/docs/shop-sep.pdf');
    bill('The New India Assurance policy schedule', '/docs/nia.pdf', at(2024, 3, 1));
  });

  test('"latest" is an order, not a word: each connection\'s newest bill first, then the older ones', () => {
    expect(paths(searchDocuments('latest electricity bill'))).toEqual(LATEST);
    // "bill" also finds the March invoice (a synonym): the newest of its own kind, so among the first.
    expect(paths(searchDocuments('pichla bill'))).toEqual([
      '/docs/bses-oct.pdf', '/docs/shop-sep.pdf', '/docs/invoice.pdf', '/docs/bses-sep.pdf', '/docs/bses-aug.pdf',
    ]);
    expect(paths(searchDocuments('सबसे नया electricity bill'))).toEqual(LATEST);
  });

  test('without "latest" the words keep their own order', () => {
    expect(paths(searchDocuments('electricity bill'))).toEqual([
      '/docs/bses-aug.pdf', '/docs/bses-oct.pdf', '/docs/bses-sep.pdf', '/docs/shop-sep.pdf',
    ]);
  });

  test('"new" stays a word when a paper says it ("New India Assurance")', () => {
    expect(understandQuery('new india assurance').recency).toBeNull();
    expect(paths(searchDocuments('new india assurance'))).toEqual(['/docs/nia.pdf']);
    // No paper says "naya": newest first.
    expect(understandQuery('naya electricity bill').recency).not.toBeNull();
    expect(paths(searchDocuments('naya electricity bill'))).toEqual(LATEST);
  });

  test('"latest photos" and "naye papers" list the newest of that kind', () => {
    expect(paths(searchDocuments('latest photos'))).toEqual(['/photos/goa.jpg']);
    // By the printed dates, not the order the PDFs arrived in.
    const papers = paths(searchDocuments('naye papers'));
    expect(papers.slice(0, 2)).toEqual(['/docs/bses-oct.pdf', '/docs/shop-sep.pdf']);
    expect(papers.slice(-2)).toEqual(['/docs/bses-sep.pdf', '/docs/bses-aug.pdf']);
    expect(papers).not.toContain('/photos/goa.jpg');
  });

  test('look-alike photos come after the word matches, newest first too', async () => {
    for (let i = 0; i < MIN_PHOTOS_FOR_STAND_OUT + 4; i++) addPhoto(`far${i}`, 0.05, 2 + i);
    const lookOnly = addPhoto('lookonly', 0.4, 100);
    expect(paths(await searchDocumentsAsync('latest electricity bill', QUERY))).toEqual([...LATEST, lookOnly]);
  });
});

describe('searchDocuments — byte-identical copies', () => {
  test('shows a photo once however many copies the phone keeps, and keeps look-alike bills', () => {
    indexDocument(null, 'gas cylinder booking receipt', '/whatsapp/a.jpg', 'IMAGE', 'TEXT');
    indexDocument(null, 'gas cylinder booking receipt', '/sent/a.jpg', 'IMAGE', 'TEXT');
    indexDocument(null, 'gas cylinder booking receipt', '/camera/other.jpg', 'IMAGE', 'TEXT');
    setFingerprint('/whatsapp/a.jpg', 'same:100');
    setFingerprint('/sent/a.jpg', 'same:100');
    setFingerprint('/camera/other.jpg', 'other:100');
    expect(paths(searchDocuments('cylinder'))).toEqual(['/whatsapp/a.jpg', '/camera/other.jpg']);
  });
});

describe('searchDocuments — filler words', () => {
  test('"photo of goa" searches for goa, not for "photo" and "of"', () => {
    expect(paths(searchDocuments('photo of goa'))).toEqual(['/photos/goa.jpg']);
    expect(paths(searchDocuments('the goa'))).toEqual(['/photos/goa.jpg']);
  });

  test('"of" does not match documents that merely contain it', () => {
    // "proof" (aadhaar.pdf) contains "of"; with a real word in the query it must not count.
    expect(paths(searchDocuments('photo of zzzqq'))).toEqual([]);
  });
});

describe('mergeByRank', () => {
  const doc = (name: string): DocumentRecord => ({ filePath: `/${name}` } as DocumentRecord);
  const names = (docs: DocumentRecord[]) => docs.map(d => d.filePath.slice(1));

  test('word matches lead, and the best look-alike still makes the first screens', () => {
    const text = Array.from({ length: 50 }, (_, i) => doc(`t${i + 1}`));
    const merged = names(mergeByRank(text, [doc('look1'), doc('look2')]));
    expect(merged).toHaveLength(52);
    expect(merged[0]).toBe('t1');
    // 1 / (RANK_K + 1) ties with word match number RANK_K + 2; the word match stays ahead.
    expect(merged.indexOf('look1')).toBe(RANK_K + 2);
    expect(merged.indexOf('look1')).toBeLessThan(15);
    expect(merged.indexOf('look2')).toBeGreaterThan(merged.indexOf('look1'));
  });

  test('a file in both lists outranks files in one', () => {
    const merged = names(mergeByRank([doc('t1'), doc('t2'), doc('both')], [doc('look1'), doc('both')]));
    expect(merged[0]).toBe('both');
    expect(merged).toHaveLength(4);
  });

  test('each file appears once, and words weigh more than looks', () => {
    expect(names(mergeByRank([doc('a'), doc('a')], [doc('b')]))).toEqual(['a', 'b']);
    expect(TEXT_WEIGHT).toBeGreaterThan(1);
  });
});

describe('searchDocuments — error resilience', () => {
  test('returns [] when getDb throws', () => {
    jest.spyOn(connection, 'getDb').mockImplementation(() => {
      throw new Error('db down');
    });
    expect(searchDocuments('aadhaar')).toEqual([]);
  });

  test('returns [] when a query throws mid-search', () => {
    const failingDb = {
      executeSync: () => {
        throw new Error('sql down');
      },
    };
    jest
      .spyOn(connection, 'getDb')
      .mockReturnValue(failingDb as unknown as ReturnType<typeof connection.getDb>);
    expect(searchDocuments('aadhaar')).toEqual([]);
  });
});

describe('test isolation — mock state resets between tests', () => {
  test('stores an embedding (count becomes 1 within this test)', () => {
    indexEmbedding(4242, new Float32Array(512));
    expect(getEmbeddingCount()).toBe(1);
  });

  test('sees zero embeddings: state from the previous test did not leak', () => {
    // Would fail if __resetAll() cleared a different mock instance than the
    // one the database modules use (the jest.requireMock double-eval trap).
    expect(getEmbeddingCount()).toBe(0);
  });
});

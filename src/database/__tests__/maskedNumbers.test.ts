/**
 * Personal numbers end to end: account, card, PNR, phone and PAN numbers are
 * stored hidden (utils/DataMasking), yet a search typed with the full number
 * still finds the paper, and rows stored by an older build are re-masked by
 * migration 7. Runs on the real database modules over the in-memory
 * op-sqlite mock, like search.test.ts.
 */
import * as connection from '../connection';
import { getDocumentByPath, indexDocument } from '../documents';
import { searchDocuments } from '../search';
import { SEARCH_TAIL_MARK, withSearchTail } from '../../utils/SearchKeys';
import type { DocumentRecord } from '../types';
// __resetAll is declared on the module by search.test.ts's augmentation
import { __resetAll, open } from '@op-engineering/op-sqlite';

interface MockDoc { id: number; title: string | null; content: string; filePath: string }
interface MockDb { documents: MockDoc[]; userVersion: number }
const mockDb = (): MockDb => open({ name: 'pinpoint.db' }) as unknown as MockDb;

const paths = (docs: DocumentRecord[]): string[] => docs.map(d => d.filePath);
const stored = (path: string): MockDoc | undefined => mockDb().documents.find(d => d.filePath === path);

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  __resetAll();
  connection.closeDatabase();
  connection.setupDatabase();
  indexDocument(null, 'SBI Passbook A/c No. 30123456789 Ramesh Kumar IFSC SBIN0001234', '/photos/passbook.jpg', 'IMAGE', 'TEXT');
  indexDocument(null, 'IRCTC e-ticket PNR No: 4521367890 Train 12951 Rajdhani', '/photos/ticket.jpg', 'IMAGE', 'TEXT');
  indexDocument(null, 'Call Ramesh on 98765 43210 tomorrow', '/photos/chat.jpg', 'IMAGE', 'TEXT');
  indexDocument(null, 'Income Tax Department PAN ABCDE1234F', '/photos/pan.jpg', 'IMAGE', 'TEXT');
  indexDocument(null, 'Grocery bill total Rs 6789 paid', '/photos/grocery.jpg', 'IMAGE', 'TEXT');
  indexDocument(null, 'Amazon order 40123456789 delivered', '/photos/order.jpg', 'IMAGE', 'TEXT');
});

describe('stored hidden', () => {
  test('the words keep only the last digits, the tail holds no number', () => {
    const passbook = stored('/photos/passbook.jpg')!;
    expect(passbook.content).toContain('A/c No. *******6789');
    expect(passbook.content).not.toMatch(/012345|123456/); // not in the words, nor in a key of the tail
    expect(stored('/photos/ticket.jpg')!.content).toContain('PNR No: ******7890 Train 12951');
    // Numbers that name nothing personal stay: the order can be searched for.
    expect(stored('/photos/order.jpg')!.content).toContain('40123456789');
  });

  test('a title is masked too (a PDF title can be its file name)', () => {
    indexDocument('Statement A/c 50100123456789', 'HDFC statement', '/docs/statement.pdf', 'DOCUMENT', 'TEXT');
    expect(stored('/docs/statement.pdf')!.title).toBe('Statement A/c **********6789');
    expect(getDocumentByPath('/docs/statement.pdf')?.title).toBe('Statement A/c **********6789');
  });
});

describe('a search with the full number still finds the paper', () => {
  test('an account number, alone or with words', () => {
    expect(paths(searchDocuments('30123456789'))).toEqual(['/photos/passbook.jpg']);
    expect(paths(searchDocuments('account 30123456789'))).toContain('/photos/passbook.jpg');
    expect(paths(searchDocuments('passbook 6789'))).toContain('/photos/passbook.jpg');
  });

  test('only papers holding that number: "Rs 6789" shares the last four digits, not the number', () => {
    expect(paths(searchDocuments('30123456789'))).not.toContain('/photos/grocery.jpg');
  });

  test('a PNR, with or without "PNR"', () => {
    expect(paths(searchDocuments('4521367890'))).toEqual(['/photos/ticket.jpg']);
    expect(paths(searchDocuments('PNR 4521367890'))).toEqual(['/photos/ticket.jpg']);
  });

  test('a phone number typed together or spaced (stored "******3210")', () => {
    expect(paths(searchDocuments('9876543210'))).toEqual(['/photos/chat.jpg']);
    expect(paths(searchDocuments('+91 98765 43210'))).toEqual(['/photos/chat.jpg']);
  });

  test('a full PAN number (stored "ABCDE****F")', () => {
    expect(paths(searchDocuments('ABCDE1234F'))).toContain('/photos/pan.jpg');
  });

  test('a number stored in full is still found by it, before a masked number that ends the same', () => {
    // 40123456789 and the passbook's 30123456789 both read "*******6789" masked: the passbook may be it.
    expect(paths(searchDocuments('40123456789'))).toEqual(['/photos/order.jpg', '/photos/passbook.jpg']);
  });

  test('on the LIKE fallback too', () => {
    const fts = jest.spyOn(connection, 'isFtsAvailable').mockReturnValue(false);
    try {
      expect(paths(searchDocuments('30123456789'))).toEqual(['/photos/passbook.jpg']);
      expect(paths(searchDocuments('40123456789'))[0]).toBe('/photos/order.jpg');
      expect(paths(searchDocuments('40123456789'))).not.toContain('/photos/grocery.jpg');
    } finally {
      fts.mockRestore();
    }
  });
});

describe('migration 7 (rows stored before account and PNR masking)', () => {
  const upgrade = (rows: MockDoc[]) => {
    const db = mockDb();
    db.documents.push(...rows);
    db.userVersion = 6;
    connection.closeDatabase();
    connection.setupDatabase();
  };

  test('masks the words and the title, and rebuilds the search keys made from the number', () => {
    // An old row as indexDocument wrote it: words, then a tail with a shape key of the OCR-misread number.
    const words = 'Passbook A/c No 3O12345678l IFSC SBIN0001234';
    const old = withSearchTail(words, null);
    expect(old).toContain('qv3ol234s678l');
    upgrade([{ id: 900, title: 'PNR 4521367890', content: old, filePath: '/old/passbook.jpg' }]);

    const row = stored('/old/passbook.jpg')!;
    expect(row.content.split(SEARCH_TAIL_MARK)[0].trim()).toBe('Passbook A/c No *******6781 IFSC SBIN0001234');
    expect(row.content).not.toMatch(/2345678|234s678/);
    expect(row.content).toContain(SEARCH_TAIL_MARK); // still has a tail, rebuilt
    expect(row.title).toBe('PNR ******7890');
    expect(connection.getSchemaVersion()).toBe(connection.SCHEMA_VERSION);
    expect(paths(searchDocuments('passbook'))).toContain('/old/passbook.jpg');
  });

  test('leaves rows with nothing to hide exactly as they were', () => {
    const before = withSearchTail('Grocery bill total Rs 6789 paid on 01-04-2025', null);
    upgrade([{ id: 901, title: 'Bill', content: before, filePath: '/old/bill.jpg' }]);
    expect(stored('/old/bill.jpg')).toMatchObject({ title: 'Bill', content: before });
  });

  test('reads the rows a page at a time and reaches every one', () => {
    const rows = Array.from({ length: 1203 }, (_, i) => ({
      id: 1000 + i, title: null, content: `Account No ${3012345000 + i} card`, filePath: `/old/${i}.jpg`,
    }));
    upgrade(rows);
    const left = mockDb().documents.filter(d => d.filePath.startsWith('/old/') && /\d{6,}/.test(d.content));
    expect(left).toEqual([]);
    expect(stored('/old/1202.jpg')!.content).toBe('Account No ******6202 card');
  });
});

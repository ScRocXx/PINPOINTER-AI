/**
 * PaperGroups: the nine Papers tiles built on the classifier's categories.
 * classifyDocument is mocked so each test says what a paper "is"; the rest of
 * the classifier (groupOfCategory, storedPaperWords) is the real one.
 */
import type { DocumentRecord } from '../../database';
import { classifyDocument } from '../DocumentClassifier';
import {
  PAPER_GROUPS,
  PAPER_GROUP_LOOK,
  classifyPaper,
  countByGroup,
  fileNameOf,
  groupOfCategory,
  matchesQuery,
  toPaper,
} from '../PaperGroups';

jest.mock('../DocumentClassifier', () => ({
  ...jest.requireActual('../DocumentClassifier'),
  classifyDocument: jest.fn(),
}));

const classify = classifyDocument as jest.Mock;

// Sorting is remembered per path, so every made-up paper gets its own folder.
let next = 0;
const doc = (over: Partial<DocumentRecord> = {}): DocumentRecord => {
  next += 1;
  return {
    id: next,
    title: 'Electricity bill',
    content: 'units consumed 120',
    filePath: `/storage/emulated/0/Download/${next}/bill%20march.pdf`,
    type: 'DOCUMENT',
    detection_type: 'TEXT',
    timestamp: 1_700_000_000_000,
    ...over,
  };
};

beforeEach(() => {
  classify.mockReset();
  classify.mockReturnValue({ category: 'GENERAL_DOCUMENT', label: 'Document', emoji: '', confidence: 50 });
});

describe('groupOfCategory', () => {
  it('puts the classifier categories into nine plain groups', () => {
    expect(groupOfCategory('AADHAAR_CARD')).toBe('id');
    expect(groupOfCategory('PASSPORT')).toBe('id');
    expect(groupOfCategory('VEHICLE_PAPER')).toBe('id');
    expect(groupOfCategory('ELECTRICITY_BILL')).toBe('bills');
    expect(groupOfCategory('RECEIPT')).toBe('bills');
    expect(groupOfCategory('BANK_STATEMENT')).toBe('bank');
    expect(groupOfCategory('SALARY_SLIP')).toBe('bank');
    expect(groupOfCategory('MEDICAL_REPORT')).toBe('medical');
    expect(groupOfCategory('PRESCRIPTION')).toBe('medical');
    expect(groupOfCategory('INSURANCE')).toBe('insurance');
    expect(groupOfCategory('TAX_RETURN')).toBe('tax');
    expect(groupOfCategory('TICKET')).toBe('tickets');
    expect(groupOfCategory('MARKSHEET')).toBe('study');
    expect(groupOfCategory('EDUCATION')).toBe('study');
    expect(groupOfCategory('RESUME')).toBe('other');
    expect(groupOfCategory('GENERAL_DOCUMENT')).toBe('other');
  });

  it('has a look (name, tag, icon, tint) for every tile, in tile order', () => {
    expect(PAPER_GROUPS).toEqual(['id', 'bills', 'bank', 'medical', 'insurance', 'tax', 'tickets', 'study', 'other']);
    for (const g of PAPER_GROUPS) {
      expect(PAPER_GROUP_LOOK[g].label).toMatch(/^papers\.cat\./);
      expect(PAPER_GROUP_LOOK[g].kind).toMatch(/^papers\.kind\./);
    }
  });
});

describe('fileNameOf', () => {
  it('takes the last part of a path and decodes it', () => {
    expect(fileNameOf('/a/b/bill%20march.pdf')).toBe('bill march.pdf');
    expect(fileNameOf('content://x/y/z.pdf')).toBe('z.pdf');
  });

  it('keeps a name that is not valid percent-encoding', () => {
    expect(fileNameOf('/a/100%.pdf')).toBe('100%.pdf');
  });
});

describe('classifyPaper', () => {
  it('sorts the words the PDF holds, not the title, old label and file name stored in front of them', () => {
    const d = doc({ title: 'bill march', content: 'bill march Receipt bill march units consumed 120' });
    classifyPaper(d);
    expect(classify).toHaveBeenCalledWith('units consumed 120', d.filePath);
  });

  it('remembers a paper until its words or title change', () => {
    const d = doc();
    classifyPaper(d);
    classifyPaper({ ...d });
    expect(classify).toHaveBeenCalledTimes(1);
    classifyPaper({ ...d, content: 'units consumed 240' });
    classifyPaper({ ...d, content: 'units consumed 240', title: 'Light bill' });
    expect(classify).toHaveBeenCalledTimes(3);
  });
});

describe('toPaper', () => {
  it('uses the stored (masked) title and the classifier group', () => {
    classify.mockReturnValue({ category: 'ELECTRICITY_BILL', label: 'Bill', emoji: '', confidence: 90 });
    const d = doc();
    const p = toPaper(d);
    expect(p.group).toBe('bills');
    expect(p.title).toBe('Electricity bill');
    expect(classify).toHaveBeenCalledWith('units consumed 120', d.filePath);
  });

  it('puts a train ticket on the Tickets tile', () => {
    classify.mockReturnValue({ category: 'TICKET', label: 'Ticket', emoji: '', confidence: 90 });
    expect(toPaper(doc()).group).toBe('tickets');
  });

  it('falls back to the file name without ".pdf" when there is no title', () => {
    expect(toPaper(doc({ title: '  ' })).title).toBe('bill march');
  });
});

describe('countByGroup', () => {
  it('counts papers per tile, with zeros for empty tiles', () => {
    classify
      .mockReturnValueOnce({ category: 'PAN_CARD' })
      .mockReturnValueOnce({ category: 'PAN_CARD' })
      .mockReturnValueOnce({ category: 'INVOICE' })
      .mockReturnValueOnce({ category: 'INSURANCE' });
    const papers = [doc(), doc(), doc(), doc()].map(toPaper);
    expect(countByGroup(papers)).toEqual({
      id: 2, bills: 1, bank: 0, medical: 0, insurance: 1, tax: 0, tickets: 0, study: 0, other: 0,
    });
  });
});

describe('matchesQuery', () => {
  const paper = () => toPaper(doc({ title: 'Light bill', content: 'Consumer number 4411' }));

  it('matches the title, file name or text, in any case', () => {
    expect(matchesQuery(paper(), 'LIGHT')).toBe(true);
    expect(matchesQuery(paper(), 'march')).toBe(true);
    expect(matchesQuery(paper(), '4411')).toBe(true);
    expect(matchesQuery(paper(), 'passport')).toBe(false);
  });

  it('matches everything for an empty query', () => {
    expect(matchesQuery(paper(), '   ')).toBe(true);
  });
});

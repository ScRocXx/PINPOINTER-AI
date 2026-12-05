/**
 * The bar's words: each key fact as a row (label, what it shows, what Copy
 * puts on the clipboard), the paper's kind, and the one line that says why
 * the photo is here.
 */
import { StringKey, StringParams, translate } from '../../../i18n';
import type { KeyFact } from '../../../utils/KeyFacts';
import { KIND_LOOK, factLines, summaryLine } from '../factWords';

const en = (k: StringKey, p?: StringParams) => translate('en', k, p);
const hi = (k: StringKey, p?: StringParams) => translate('hi', k, p);
const NOW = new Date(2026, 11, 5, 10).getTime(); // 5 December 2026

describe('factLines', () => {
  it('shows a PAN card in plain words; a hidden number keeps its dots and what was stored', () => {
    const facts: KeyFact[] = [
      { id: 'name', value: 'ASHA VERMA' },
      { id: 'pan', value: 'ABCPV••••K', masked: 'ABCPV****K' },
      { id: 'dob', value: '15/08/1985' },
    ];
    expect(factLines(en, facts, NOW)).toEqual([
      { id: 'name', label: 'Name', value: 'ASHA VERMA', copy: 'ASHA VERMA' },
      { id: 'pan', label: 'PAN', value: 'ABCPV••••K', copy: 'ABCPV••••K', masked: 'ABCPV****K' },
      { id: 'dob', label: 'Date of birth', value: '15/08/1985', copy: '15/08/1985' },
    ]);
    expect(factLines(hi, facts, NOW).map(l => l.label)).toEqual(['नाम', 'PAN नंबर', 'जन्म तिथि']);
  });

  it('shows an amount in rupees and copies the plain number payment apps take', () => {
    const [whole] = factLines(en, [{ id: 'amount', value: '1240', amount: 1240 }], NOW);
    expect(whole).toMatchObject({ label: 'Amount', value: '₹1,240', copy: '1240' });
    const [paise] = factLines(en, [{ id: 'amount', value: '1240.5', amount: 1240.5 }], NOW);
    expect(paise).toMatchObject({ value: '₹1,240.50', copy: '1240.50' });
  });

  it('says when to pay, and when a date has passed', () => {
    const [due] = factLines(en, [{ id: 'due', value: '', date: { y: 2026, m: 12, d: 18 } }], NOW);
    expect(due).toMatchObject({ label: 'Pay by', value: '18 December', copy: '18 December' });
    const [late] = factLines(en, [{ id: 'due', value: '', date: { y: 2026, m: 11, d: 18 } }], NOW);
    expect(late.label).toBe('Was due');
    const [valid] = factLines(en, [{ id: 'validTill', value: '', date: { y: 2027, m: 3, d: 31 } }], NOW);
    expect(valid).toMatchObject({ label: 'Valid till', value: '31 March 2027' });
    const [expired] = factLines(en, [{ id: 'validTill', value: '', date: { y: 2025, m: 3, d: 31 } }], NOW);
    expect(expired.label).toBe('Expired on');
    const [travel] = factLines(hi, [{ id: 'travelDate', value: '', date: { y: 2026, m: 12, d: 24 } }], NOW);
    expect(travel).toMatchObject({ label: 'यात्रा की तारीख', value: '24 दिसंबर' });
  });

  it('says when to take a medicine', () => {
    const [take] = factLines(
      en,
      [{ id: 'medicine', value: '', medicine: { morning: true, afternoon: false, night: true, food: 'after' } }],
      NOW,
    );
    expect(take).toMatchObject({ label: 'Take', value: 'morning, night, after food' });
  });

  it('copies a matched line without the “…” it was cut with', () => {
    const [line] = factLines(en, [{ id: 'matched', value: 'Consumer No 12345 Electricity bill for…' }], NOW);
    expect(line).toMatchObject({ label: 'Found', copy: 'Consumer No 12345 Electricity bill for' });
  });
});

describe('KIND_LOOK', () => {
  it('gives every kind of paper a tag', () => {
    expect(KIND_LOOK.pan).toEqual({ label: 'viewer.kind.pan', tone: 'id', icon: 'idCard' });
    expect(en(KIND_LOOK.aadhaar.label)).toBe('Aadhaar card');
    expect(en(KIND_LOOK.bill.label)).toBe('Bill');
    // The same tint and icon as the Tickets tile on Papers.
    expect(KIND_LOOK.ticket).toEqual({ label: 'viewer.kind.ticket', tone: 'ticket', icon: 'ticket' });
  });
});

describe('summaryLine', () => {
  const base = { query: '', terms: [] as string[], text: 'Electricity bill amount due 1240', known: true, hasKind: false };

  it('says what the search matched, and how many words the photo has', () => {
    expect(summaryLine(en, { ...base, query: 'bill', terms: ['bill'] })).toBe('Matched “bill” · 5 words');
    // A kind tag sits beside it: the count is left out.
    expect(summaryLine(en, { ...base, query: 'pan card', terms: ['pan'], hasKind: true })).toBe('Matched “pan card”');
    expect(summaryLine(hi, { ...base, query: 'bill', terms: ['bill'] })).toBe('“bill” से मिली · 5 शब्द');
  });

  it('says a photo was found by how it looks', () => {
    expect(summaryLine(en, { ...base, query: 'dog', text: '' })).toBe('Looks like “dog”');
  });

  it('opened from Photos: how many words, none, or not read yet', () => {
    expect(summaryLine(en, base)).toBe('5 words in this photo');
    expect(summaryLine(en, { ...base, text: 'Hello' })).toBe('1 word in this photo');
    expect(summaryLine(en, { ...base, text: '' })).toBe('No words found in this photo.');
    expect(summaryLine(en, { ...base, text: '', known: false })).toBe('Not read yet');
  });
});

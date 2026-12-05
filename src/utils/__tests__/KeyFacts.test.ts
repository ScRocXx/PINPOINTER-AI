/**
 * KeyFacts: the facts the photo viewer's bar shows for a photo of a paper,
 * read from its stored (masked) words, and the real number behind a hidden
 * one, read again from the photo when Copy is tapped.
 */
import {
  billerIn,
  birthDate,
  hasHiddenDigits,
  holdsHiddenNumber,
  keyFactsOf,
  nameAfterLabel,
  revealNumber,
  showHidden,
} from '../KeyFacts';

/** Shaped like what ML Kit read on a PAN card photo in the device test (noise and all), with made-up details, masked as stored. */
const PAN_PHOTO =
  "INCOME TAX DEPARTMENT Permanent Account Number Card ABCPV****K HIE IName ASHA VERMA frr 5THTE Father's Name " +
  'RAMESH VERMA r t rrs |Date of Birth 15/08/1985 Asha Vrma KRTRTT / Signature GOVT. OF INDIA आयकर विभाग';

const ids = (text: string, terms: string[] = []) => keyFactsOf(text, terms).facts.map(f => f.id);

describe('keyFactsOf: PAN card', () => {
  it('reads name, PAN number and date of birth from a real, messy reading', () => {
    const { kind, facts } = keyFactsOf(PAN_PHOTO);
    expect(kind).toBe('pan');
    expect(facts).toEqual([
      { id: 'name', value: 'ASHA VERMA' },
      { id: 'pan', value: 'ABCPV••••K', masked: 'ABCPV****K' },
      { id: 'dob', value: '15/08/1985' },
    ]);
  });

  it('never takes the father’s name for the name', () => {
    const text = "Income Tax Department Father's Name RAM PRASAD ABCDE****K Name SUNITA DEVI";
    expect(keyFactsOf(text).facts[0]).toEqual({ id: 'name', value: 'SUNITA DEVI' });
    expect(nameAfterLabel("पिता का नाम / Father's Name RAM PRASAD")).toBeNull();
  });

  it('takes the only date of an old card without labels as the date of birth', () => {
    const old = 'INCOME TAX DEPARTMENT GOVT. OF INDIA ASHA VERMA RAMESH VERMA 15/08/1985 Permanent Account Number ABCPV****K Signature';
    const { kind, facts } = keyFactsOf(old);
    expect(kind).toBe('pan');
    // No "Name" label: the two names run together, so no name is guessed.
    expect(facts.map(f => f.id)).toEqual(['pan', 'dob']);
    expect(facts[1].value).toBe('15/08/1985');
  });

  it('needs PAN words, not just a number shaped like one', () => {
    expect(keyFactsOf('Order ABCDE1234F shipped').kind).toBe('other');
  });

  it('keeps a PAN shown in full (not masked) copyable as it is', () => {
    const { facts } = keyFactsOf('Permanent Account Number ABCDE1234F');
    expect(facts).toEqual([{ id: 'pan', value: 'ABCDE1234F' }]);
  });
});

describe('keyFactsOf: Aadhaar card', () => {
  it('reads the name under "Government of India", the number and the date of birth', () => {
    const text = 'भारत सरकार Government of India Asha Verma आशा वर्मा जन्म तिथि/DOB: 15/08/1985 महिला/ FEMALE ****-****-0123 मेरा आधार, मेरी पहचान';
    const { kind, facts } = keyFactsOf(text);
    expect(kind).toBe('aadhaar');
    expect(facts).toEqual([
      { id: 'name', value: 'Asha Verma' },
      { id: 'aadhaar', value: '•••• •••• 0123', masked: '****-****-0123' },
      { id: 'dob', value: '15/08/1985' },
    ]);
  });

  it('reads a labelled name and the older "XXXX" mask', () => {
    const text = 'Government of India\nAadhaar\nName: Sunita Devi\nXXXX XXXX 4821\nDOB: 12/03/1961';
    expect(keyFactsOf(text).facts).toEqual([
      { id: 'name', value: 'Sunita Devi' },
      { id: 'aadhaar', value: '•••• •••• 4821', masked: 'XXXX XXXX 4821' },
      { id: 'dob', value: '12/03/1961' },
    ]);
  });

  it('gives the year of birth when that is all the card prints', () => {
    const text = 'Government of India Ramesh Kumar रमेश कुमार Year of Birth : 1958 Male ****-****-1234 Aadhaar';
    expect(ids(text)).toEqual(['name', 'aadhaar', 'birthYear']);
    expect(keyFactsOf(text).facts[2].value).toBe('1958');
  });

  it('needs Aadhaar words: any 12 digits are masked like Aadhaar', () => {
    expect(keyFactsOf('Order no ****-****-5521 delivered').kind).toBe('other');
  });
});

describe('keyFactsOf: bills', () => {
  it('reads amount, pay-by date and the company', () => {
    const text = 'BSES Rajdhani Power Limited Electricity Bill Consumer No 1234567 Amount Payable Rs. 1,240.00 Due Date 18/11/2026';
    const { kind, facts } = keyFactsOf(text);
    expect(kind).toBe('bill');
    expect(facts).toEqual([
      { id: 'amount', value: '', amount: 1240 },
      { id: 'due', value: '', date: { y: 2026, m: 11, d: 18 } },
      { id: 'biller', value: 'BSES Rajdhani' },
    ]);
  });

  it('reads Hindi bills', () => {
    const text = 'बिजली बिल कुल देय राशि ₹ 860 अंतिम तिथि 05/12/2026 UPPCL';
    expect(keyFactsOf(text)).toMatchObject({ kind: 'bill', facts: [{ id: 'amount', amount: 860 }, { id: 'due' }, { id: 'biller', value: 'UPPCL' }] });
  });

  it('names the first company the bill prints', () => {
    expect(billerIn('Airtel Postpaid bill, pay with Jio? no')).toBe('Airtel');
    expect(billerIn('JioMart order')).toBeNull();
  });

  it('is not a bill without bill words', () => {
    expect(keyFactsOf('Sale! Everything ₹499').kind).toBe('other');
  });
});

describe('keyFactsOf: tickets', () => {
  it('reads a rail e-ticket: PNR, travel date, from and to', () => {
    const text =
      'IRCTC Electronic Reservation Slip PNR No: 2345678901 Train No./Name 12951/MUMBAI RAJDHANI Booked From NEW DELHI (NDLS) ' +
      'Start Date 05-Dec-2026 To MUMBAI CENTRAL (MMCT) Date of Journey 05-Dec-2026 Total Fare ₹ 3,245';
    const { kind, facts } = keyFactsOf(text);
    expect(kind).toBe('ticket');
    expect(facts).toEqual([
      { id: 'pnr', value: '2345678901' },
      { id: 'travelDate', value: '', date: { y: 2026, m: 12, d: 5 } },
      { id: 'route', value: 'New Delhi → Mumbai Central' },
    ]);
  });

  it('keeps a PNR hidden as a phone number hidden, and copyable from the photo', () => {
    const { facts } = keyFactsOf('PNR ******7890 Date of Journey 12-Jan-2027 From DELHI (DLI) To AGRA CANTT (AGC)');
    expect(facts[0]).toEqual({ id: 'pnr', value: '••••••7890', masked: '******7890' });
  });

  it('reads a boarding pass: airport codes', () => {
    const text = 'BOARDING PASS IndiGo Flight 6E 2131 PNR X7K2PQ DEL → BOM Departure 14 Jan 2027';
    expect(keyFactsOf(text).facts).toEqual([
      { id: 'pnr', value: 'X7K2PQ' },
      { id: 'travelDate', value: '', date: { y: 2027, m: 1, d: 14 } },
      { id: 'route', value: 'DEL → BOM' },
    ]);
  });

  it('uses station codes when the names are long', () => {
    const text = 'PNR 4512345678 From CHHATRAPATI SHIVAJI MAHARAJ TERMINUS (CSMT) To HAZRAT NIZAMUDDIN (NZM)';
    expect(keyFactsOf(text).facts.find(f => f.id === 'route')?.value).toBe('CSMT → NZM');
  });

  it('keeps an airline PNR hidden as the privacy masking leaves it', () => {
    const { facts } = keyFactsOf('BOARDING PASS IndiGo Flight 6E 2131 PNR ****PQ DEL → BOM Departure 14 Jan 2027');
    expect(facts[0]).toEqual({ id: 'pnr', value: '••••PQ', masked: '****PQ' });
  });

  it('a "PNR status" screen without a number is not a ticket', () => {
    expect(keyFactsOf('Check PNR STATUS here').kind).toBe('other');
  });
});

describe('keyFactsOf: anything else', () => {
  it('shows the line the search matched', () => {
    const text = 'Dear Sir, your parcel from Amazon will reach the post office on Monday.';
    expect(keyFactsOf(text, ['parcel']).facts).toEqual([
      { id: 'matched', value: 'parcel from Amazon will reach the post office on Monday.' },
    ]);
  });

  it('shows validity and medicine times from AnswerCards, then the matched line', () => {
    const text = 'Tab Dolo 650 1-0-1 after food for 5 days Dr. Sharma';
    const { kind, facts } = keyFactsOf(text, ['dolo']);
    expect(kind).toBe('other');
    expect(facts.map(f => f.id)).toEqual(['medicine', 'matched']);
    expect(facts[0].medicine).toMatchObject({ morning: true, afternoon: false, night: true, food: 'after' });
  });

  it('has nothing to say without words or a match', () => {
    expect(keyFactsOf('')).toEqual({ kind: 'other', facts: [] });
    expect(keyFactsOf(null)).toEqual({ kind: 'other', facts: [] });
    expect(ids('Happy birthday to you')).toEqual([]);
    // Matched by how it sounds, not by a word in it: no line that only looks like a match.
    expect(keyFactsOf('Happy birthday to you', ['bday']).facts).toEqual([]);
  });

  it('never shows more than three facts', () => {
    const text = 'Invoice amount payable Rs 500 due date 01/01/2027 valid till 31/12/2027 Tab Crocin 1-1-1';
    expect(keyFactsOf(text, ['invoice']).facts.length).toBeLessThanOrEqual(3);
  });
});

describe('birthDate', () => {
  it('reads Hindi and English labels, and rejects impossible dates', () => {
    expect(birthDate('जन्म तिथि 03-04-1955')).toBe('03-04-1955');
    expect(birthDate('D.O.B. 31/02/1980')).toBeNull();
    expect(birthDate('DOB 12/01/2999')).toBeNull();
    // "dob" inside a word isn't a label.
    expect(birthDate('adobe 15/08/1985')).toBeNull();
  });
});

describe('hidden numbers', () => {
  it('knows hidden digits and shows them as dots', () => {
    expect(hasHiddenDigits('ABCPV****K')).toBe(true);
    expect(hasHiddenDigits('XXXX XXXX 4821')).toBe(true);
    expect(hasHiddenDigits('ASHA VERMA')).toBe(false);
    expect(hasHiddenDigits('MAXXXX')).toBe(false);
    expect(showHidden('ABCPV****K')).toBe('ABCPV••••K');
    expect(showHidden('XXXXXX4821')).toBe('••••••4821');
  });

  it('knows text that holds a hidden number, and not a bullet or a footnote star', () => {
    expect(holdsHiddenNumber('Aadhaar ****-****-4821')).toBe(true);
    expect(holdsHiddenNumber('SBI A/c No. *******6789')).toBe(true);
    expect(holdsHiddenNumber('Card ABCPV****K')).toBe(true);
    expect(holdsHiddenNumber('Card No XXXXXX4821')).toBe(true);
    expect(holdsHiddenNumber('• Energy charges • Fixed charges *T&C apply')).toBe(false);
    expect(holdsHiddenNumber('Rated *** hotel')).toBe(false);
    expect(holdsHiddenNumber('MAXXXX')).toBe(false);
  });
});

describe('revealNumber', () => {
  it('finds the PAN number in a fresh reading of the photo', () => {
    expect(revealNumber('ABCPV****K', 'INCOME TAX DEPARTMENT Permanent Account Number Card ABCPV1234K HIE')).toBe('ABCPV1234K');
  });

  it('finds an Aadhaar number, spaced or not, and copies digits only', () => {
    expect(revealNumber('****-****-0123', 'DOB 15/08/1985 FEMALE 2345 6789 0123 मेरा आधार')).toBe('234567890123');
    expect(revealNumber('XXXX XXXX 4821', 'Aadhaar 123456784821')).toBe('123456784821');
  });

  it('reads OCR slips in the hidden digits as digits', () => {
    expect(revealNumber('****-****-0123', '2345 67B9 0123')).toBe('234567890123');
    expect(revealNumber('ABCPV****K', 'ABCPV12O4K')).toBe('ABCPV1204K');
  });

  it('reads Hindi digits', () => {
    expect(revealNumber('******7890', 'PNR २३४५६७७८९०')).toBe('2345677890');
  });

  it('gives up when the number is not there, or two numbers fit', () => {
    expect(revealNumber('ABCPV****K', 'nothing here')).toBeNull();
    expect(revealNumber('******7890', '9876547890 and 9123457890')).toBeNull();
    // The same number read twice is still one number.
    expect(revealNumber('ABCPV****K', 'ABCPV1234K … ABCPV1234K')).toBe('ABCPV1234K');
  });

  it('only reveals numbers that had something hidden', () => {
    expect(revealNumber('ABCDE1234F', 'ABCDE1234F')).toBeNull();
  });

  it('reads letters in the hidden part of an airline PNR, and only there', () => {
    expect(revealNumber('****PQ', 'BOARDING PASS IndiGo Flight 6E 2131 PNR X7K2PQ DEL → BOM')).toBe('X7K2PQ');
    expect(revealNumber('****LM', 'pnr xkqplm')).toBe('XKQPLM');
    // A number with only digits shown still reads its hidden part as digits.
    expect(revealNumber('******7890', 'PNR 23456O7890')).toBe('2345607890');
    expect(revealNumber('ABCPV****K', 'ABCPVWXYZK')).toBeNull();
  });
});

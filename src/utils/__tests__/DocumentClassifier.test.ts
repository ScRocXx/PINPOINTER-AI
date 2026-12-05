/**
 * Unit tests for src/utils/DocumentClassifier.ts
 *
 * classifyDocument(content, filePath?) sorts a paper into a Papers tile
 * (`group`) and names its kind (`category`, `label`) from weighted words and
 * phrases (English, Hindi, Hinglish), its file name and folders, and a few
 * number shapes. The samples in ./paperSamples.ts are realistic Indian PDFs:
 * every one must land in its tile (or a tile listed as also fine).
 */

import {
    ALL_LABELS,
    MIN_SCORE,
    classifyDocument,
    explainDocument,
    extractSmartTitle,
    groupOfCategory,
    storedPaperWords,
    type ClassificationResult,
    type DocumentCategory,
    type PaperGroup,
} from '../DocumentClassifier';
import { maskSensitiveData } from '../DataMasking';
import { HELD_OUT_SAMPLES, PAPER_SAMPLES, type PaperSample } from './paperSamples';

const tilesFor = (s: PaperSample): string[] => [s.group, ...(s.alsoOk ?? [])];

/** Fabricate a classification result (for extractSmartTitle boundary tests). */
const fakeClassification = (
    category: DocumentCategory,
    label: string,
    confidence: number,
): ClassificationResult => ({
    category,
    group: groupOfCategory(category),
    emoji: '🧾',
    label,
    confidence,
});

/** What DocumentPipeline stores: "<title> <label> <file name> <masked words>". */
const storedContent = (title: string, label: string, name: string, words: string) =>
    [title, label, name.replace(/\.pdf$/i, ''), maskSensitiveData(words)].join(' ');

// ═══════════════════════════════════════════════════════════════════════════
// Real papers
// ═══════════════════════════════════════════════════════════════════════════

describe('real Indian papers land in their tile', () => {
    it.each(PAPER_SAMPLES.map(s => [s.name, s] as const))('%s', (_name, s) => {
        expect(tilesFor(s)).toContain(classifyDocument(s.text, s.name).group);
    });
});

describe('papers written after the rules were tuned land in their tile', () => {
    it.each(HELD_OUT_SAMPLES.map(s => [s.name, s] as const))('%s', (_name, s) => {
        expect(tilesFor(s)).toContain(classifyDocument(s.text, s.name).group);
    });
});

describe('the same papers as the Papers tab reads them back', () => {
    // Stored with the label an older version gave them, which must not vote.
    it.each([...PAPER_SAMPLES, ...HELD_OUT_SAMPLES].map(s => [s.name, s] as const))('%s', (_name, s) => {
        const title = s.name.replace(/\.pdf$/i, '');
        const content = storedContent(title, 'Receipt', s.name, s.text);
        expect(tilesFor(s)).toContain(classifyDocument(storedPaperWords(content, title, s.name), s.name).group);
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// How it decides
// ═══════════════════════════════════════════════════════════════════════════

describe('classifyDocument: words and phrases', () => {
    test('a bill in Hindi', () => {
        const r = classifyDocument('उत्तर प्रदेश पावर कॉर्पोरेशन लिमिटेड बिजली बिल उपभोक्ता संख्या 123 कुल देय राशि 845 देय तिथि 15/11/2025', 'x.pdf');
        expect(r.group).toBe('bills');
        expect(r.category).toBe('ELECTRICITY_BILL');
    });

    test('a ticket, an insurance policy and a lab report have their own tiles', () => {
        expect(classifyDocument('Electronic Reservation Slip PNR 2345678901 Train No 12230 Coach S7 Berth 42 CNF').group).toBe('tickets');
        expect(classifyDocument('Policy Schedule Policy No 123 Sum Insured 5,00,000 Premium 12,345 Nominee').group).toBe('insurance');
        expect(classifyDocument('Dr Lal PathLabs Test Report Haemoglobin 13.2 g/dL Biological Reference Interval 12-15').group).toBe('medical');
    });

    test('a short mention is not a paper of that kind', () => {
        expect(classifyDocument('Aadhar card ki copy bhej do').group).toBe('other');
        expect(classifyDocument('Please bring your PAN').group).toBe('other');
    });

    test('a phrase counts once, not again for each of its words', () => {
        const { notes } = explainDocument('Train ticket');
        expect(notes).toEqual(['train ticket → tickets +6']);
    });

    test('short words must match exactly: "vi" in "Class VI" is not Vodafone Idea, "lic" not "llc"', () => {
        expect(classifyDocument('Class VI Chapter 3 Exercise Questions').group).toBe('study');
        expect(explainDocument('Acme LLC').notes).toEqual([]);
        expect(explainDocument('', 'review_civil.pdf').notes.filter(n => /^file (vi|lic) /.test(n))).toEqual([]);
    });

    test('OCR slips are forgiven when the plain words leave a paper undecided', () => {
        const r = classifyDocument('E1ectricity 8ill Consurner No 1234 Units Consurned 120 Arnount Payab1e 845');
        expect(r.group).toBe('bills');
        expect(explainDocument('E1ectricity 8ill Consurner No 1234').notes.some(n => n.startsWith('~'))).toBe(true);
    });

    test('number shapes: the passport machine line, a dose, IFSC', () => {
        expect(classifyDocument('P<INDKUMAR<<RAMESH<<<<<<<<<<<<<<<<<<<<<<<<<<< Z1234567').group).toBe('id');
        expect(explainDocument('Tab Dolo 650 1-0-1').notes).toContain('pattern (?<![\\d./-]) → medical +6');
        expect(explainDocument('IFSC SBIN0001234').scores.bank).toBeGreaterThan(0);
    });

    test('a form that asks for "Aadhaar / PAN / Passport / Voter ID" is not an ID card', () => {
        const form = 'KYC documents accepted: Passport, Voter ID card, Driving Licence, Aadhaar number, PAN card. Savings account opening form, branch, nominee, IFSC';
        expect(classifyDocument(form).group).toBe('bank');
        expect(explainDocument(form).notes.some(n => n.includes('kinds of ID named'))).toBe(true);
    });

    test('a newspaper page that touches many tiles stays in Other', () => {
        const news = 'बिजली बिल माफी योजना शुरू आधार कार्ड अपडेट की आखिरी तारीख बैंक खाता ब्याज दर बढ़ी अस्पताल में डॉक्टर नहीं आयकर रिटर्न की तारीख बढ़ी परीक्षा प्रश्न पत्र लीक';
        expect(classifyDocument(news).group).toBe('other');
    });

    test('a tie between a paper tile and Other stays in Other', () => {
        // "notice" + "circular" (Other, 12) against four bill words (Bills, 12).
        const r = explainDocument('Notice Circular bill due date late fee arrears');
        expect(r.scores.bills).toBe(12);
        expect(r.scores.bills).toBe(r.scores.other);
        expect(r.result.group).toBe('other');
    });

    test('kinds with no tile (resume, rent agreement, invitation) go to Other with their own label', () => {
        expect(classifyDocument('Curriculum Vitae Career Objective Technical Skills Work Experience Education B.Tech').category).toBe('RESUME');
        expect(classifyDocument('Rent Agreement This agreement is made between the Landlord and the Tenant monthly rent security deposit witnesses').category).toBe('PROPERTY_DOC');
        expect(classifyDocument('शुभ विवाह सादर आमंत्रित निमंत्रण').group).toBe('other');
    });

    test('nothing to go on is a plain document', () => {
        expect(classifyDocument('')).toEqual({ category: 'GENERAL_DOCUMENT', group: 'other', emoji: '📄', label: 'Document', confidence: 0 });
        expect(classifyDocument('lorem ipsum dolor sit amet').group).toBe('other');
    });
});

describe('classifyDocument: file names and folders', () => {
    it.each<[string, PaperGroup]>([
        ['EAadhaar_0000XXXX7788_15092025112233_123456.pdf', 'id'],
        ['ePAN_card.pdf', 'id'],
        ['aadhar sunita.pdf', 'id'],
        ['Payslip_Oct2025.pdf', 'bank'],
        ['Acct_Statement_XXXXXXXX1234_05122025.pdf', 'bank'],
        ['OpTransactionHistory01-10-2025.pdf', 'bank'],
        ['Form16_2024-25.pdf', 'tax'],
        ['Form16A_SBI.pdf', 'tax'],
        ['IRCTC_eticket.pdf', 'tickets'],
        ['LIC_PremiumReceipt.pdf', 'insurance'],
        ['FD_Receipt.pdf', 'bank'],
        ['बिजली बिल अक्टूबर.pdf', 'bills'],
        ['keac108.pdf', 'study'],
        ['1706.03762v7.pdf', 'study'],
        ['hall ticket.pdf', 'study'],
        ['CN_Lab_Manual.pdf', 'study'],
        ['rent agreement.pdf', 'other'],
        ['CamScanner 03-12-2024 10.15.pdf', 'other'],
        ['DOC-20251012-WA0005.pdf', 'other'],
    ])('%s with no readable words → %s', (name, group) => {
        // DocumentPipeline stores "Document: <file name>" for a PDF it could not read.
        expect(classifyDocument(`Document: ${name}`, name).group).toBe(group);
        expect(classifyDocument('', `/storage/emulated/0/Download/${name}`).group).toBe(group);
    });

    test('folders count at half weight', () => {
        const words = 'Bill No 4567';
        expect(classifyDocument(words, '/storage/emulated/0/Download/scan_01.pdf').group).toBe('other');
        expect(classifyDocument(words, '/storage/emulated/0/Bills/scan_01.pdf').group).toBe('bills');
        expect(explainDocument('', '/storage/emulated/0/Bills/scan_01.pdf').notes).toEqual(['folder bill → bills +4']);
        expect(classifyDocument('', 'file:///storage/emulated/0/My%20Bills/scan_01.pdf').group).toBe('other');
    });
});

describe('classifyDocument: result', () => {
    test('confidence is the tile score × 5; sorted papers have at least 40', () => {
        expect(MIN_SCORE * 5).toBe(40);
        const r = classifyDocument('Electronic Reservation Slip');
        expect(r).toMatchObject({ category: 'TICKET', group: 'tickets', label: 'Ticket', confidence: 50 });
        expect(classifyDocument('Ticket').confidence).toBeLessThan(40);
    });

    test('every kind belongs to a tile; an unknown kind to Other', () => {
        const kinds: DocumentCategory[] = ['AADHAAR_CARD', 'RATION_CARD', 'BILL', 'BANK_PAPER', 'PRESCRIPTION', 'INSURANCE', 'TAX_RETURN', 'TICKET', 'ADMIT_CARD', 'RESUME'];
        expect(kinds.map(groupOfCategory)).toEqual(['id', 'id', 'bills', 'bank', 'medical', 'insurance', 'tax', 'tickets', 'study', 'other']);
        expect(groupOfCategory('OTHER' as DocumentCategory)).toBe('other');
    });

    test('explainDocument lists what scored', () => {
        const e = explainDocument('Boarding Pass IndiGo 6E 2341', 'BoardingPass.pdf');
        expect(e.result.group).toBe('tickets');
        expect(e.notes).toEqual(expect.arrayContaining(['boarding pass → tickets +10', 'file boardingpass → tickets +8']));
        expect(e.scores.tickets).toBeGreaterThan(20);
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// storedPaperWords
// ═══════════════════════════════════════════════════════════════════════════

describe('storedPaperWords', () => {
    test('drops the title, the old label and the file name the pipeline put first', () => {
        const content = storedContent('scan_01', 'Receipt', 'scan_01.pdf', 'Policy Schedule Sum Insured');
        expect(storedPaperWords(content, 'scan_01', 'scan_01.pdf')).toBe('Policy Schedule Sum Insured');
    });

    test('knows every label, old and new, longest first', () => {
        expect(ALL_LABELS).toEqual(expect.arrayContaining(['Tax Return', 'Phone / Internet Bill', 'Insurance Policy', 'Insurance', 'Ticket', 'Document']));
        expect(ALL_LABELS.indexOf('Insurance Policy')).toBeLessThan(ALL_LABELS.indexOf('Insurance'));
        const content = storedContent('Bill Oct', 'Phone / Internet Bill', 'Bill Oct.pdf', 'Airtel');
        expect(storedPaperWords(content, 'Bill Oct', 'Bill Oct.pdf')).toBe('Airtel');
    });

    test('a title stored masked still matches', () => {
        const title = 'PAN ABCDE1234F';
        const content = storedContent(title, 'Document', 'scan.pdf', 'Permanent Account Number');
        expect(storedPaperWords(content, title, 'scan.pdf')).toBe('Permanent Account Number');
    });

    test('a row in another layout is read as it is', () => {
        expect(storedPaperWords('Electricity Bill units consumed', 'Light bill', 'x.pdf')).toBe('Electricity Bill units consumed');
        expect(storedPaperWords('Light billing words', 'Light bill', 'x.pdf')).toBe('Light billing words');
        expect(storedPaperWords('', null, 'x.pdf')).toBe('');
    });

    test('an unreadable PDF keeps its "Document: <file name>" for the classifier', () => {
        const content = storedContent('Document: a.pdf', 'Document', 'a.pdf', 'Document: a.pdf');
        expect(storedPaperWords(content, 'Document: a.pdf', 'a.pdf')).toBe('Document: a.pdf');
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// extractSmartTitle
// ═══════════════════════════════════════════════════════════════════════════

describe('extractSmartTitle — generic filenames get identifier-based titles', () => {
    test('"scan_20240215.pdf" + bank content -> "Bank Statement — SBI"', () => {
        const content = ['SBI savings account statement.', 'IFSC SBIN001.', 'Opening balance 5000.', 'Closing balance 6000.', 'Branch Mumbai.'].join('\n');
        const classification = classifyDocument(content);
        expect(classification.category).toBe('BANK_STATEMENT');
        expect(classification.confidence).toBeGreaterThan(40);
        expect(extractSmartTitle(content, 'scan_20240215.pdf', classification)).toBe('Bank Statement — SBI');
    });

    test('"download(3).pdf" + Aadhaar content -> "Aadhaar Card — ****-****-9012"', () => {
        const content = ['Government of India', 'Aadhaar card', 'Enrolment no 1234/56789/01234', 'UIDAI', 'DOB 01/01/90', '1234 5678 9012'].join('\n');
        const classification = classifyDocument(content);
        expect(classification.category).toBe('AADHAAR_CARD');
        expect(classification.confidence).toBeGreaterThan(40);
        expect(extractSmartTitle(content, 'download(3).pdf', classification)).toBe('Aadhaar Card — ****-****-9012');
    });

    test('generic "IMG_001.jpg" + invoice content -> "Invoice — #INV-2024-001"', () => {
        const content = 'Tax Invoice INV-2024-001 dated 12/01/2024. GSTIN 27ABCDE1234F1Z5. Total 59000.';
        const classification = classifyDocument(content);
        expect(classification.category).toBe('INVOICE');
        expect(classification.confidence).toBeGreaterThan(40);
        expect(extractSmartTitle(content, 'IMG_001.jpg', classification)).toBe('Invoice — #INV-2024-001');
    });

    test('an invoice number needs a digit: "Invoice No: 4567", not "Invoice Invoice"', () => {
        const classification = fakeClassification('INVOICE', 'Invoice', 60);
        expect(extractSmartTitle('Tax Invoice Invoice No: 4567', 'scan.pdf', classification)).toBe('Invoice — #4567');
        expect(extractSmartTitle('Invoice details below\nThank you', 'scan.pdf', classification)).toBe('Invoice details below');
    });

    test('generic name + salary slip content -> "Salary Slip — March 2024"', () => {
        const content = 'Salary Slip March 2024. Basic pay 60000. Gross salary 110000. Net salary 98000. HRA 24000.';
        const classification = classifyDocument(content);
        expect(classification.category).toBe('SALARY_SLIP');
        expect(classification.confidence).toBeGreaterThan(40);
        expect(extractSmartTitle(content, 'scan2.pdf', classification)).toBe('Salary Slip — March 2024');
    });

    test('a bank name inside another word is not a bank ("Bobby", "Sbis")', () => {
        const classification = fakeClassification('BANK_STATEMENT', 'Bank Statement', 65);
        expect(extractSmartTitle('Statement for Bobby Union Street', 'scan.pdf', classification)).toBe('Statement for Bobby Union Street');
    });

    test('bank content with NO recognizable bank name falls back to first line', () => {
        const classification = fakeClassification('BANK_STATEMENT', 'Bank Statement', 65);
        expect(extractSmartTitle('Account statement.\nIFSC code here.', 'scan.pdf', classification)).toBe('Account statement.');
    });

    test('dashed Aadhaar number (1234-5678-9012) falls back to the first line, masked', () => {
        const classification = fakeClassification('AADHAAR_CARD', 'Aadhaar Card', 60);
        expect(extractSmartTitle('Aadhaar 1234-5678-9012 details', 'scan.pdf', classification)).toBe('Aadhaar ****-****-9012 details');
    });

    test('first-line title masks a PAN number and a phone number', () => {
        const classification = fakeClassification('GENERAL_DOCUMENT', 'Document', 0);
        expect(extractSmartTitle('PAN ABCDE1234F', 'scan.pdf', classification)).toBe('PAN ABCDE****F');
        expect(extractSmartTitle('Call 9876543210 now', 'scan.pdf', classification)).toBe('Call ******3210 now');
    });

    test('confidence exactly 40 does NOT use the identifier path (needs > 40)', () => {
        expect(extractSmartTitle('Invoice INV-9', 'download.pdf', fakeClassification('INVOICE', 'Invoice', 40))).toBe('Invoice INV-9');
    });

    test('confidence 41 uses the identifier path', () => {
        expect(extractSmartTitle('Invoice INV-9', 'download.pdf', fakeClassification('INVOICE', 'Invoice', 41))).toBe('Invoice — #INV-9');
    });

    test('GENERAL_DOCUMENT with high confidence still uses the first-line path', () => {
        expect(extractSmartTitle('Hello world document\nline two', 'scan.pdf', fakeClassification('GENERAL_DOCUMENT', 'Document', 90))).toBe('Hello world document');
    });

    test('"whatsapp_doc.pdf" counts as a generic name', () => {
        const classification = fakeClassification('GENERAL_DOCUMENT', 'Document', 10);
        expect(extractSmartTitle('Meeting notes from yesterday\nDiscussed the quarterly plan', 'whatsapp_doc.pdf', classification)).toBe('Meeting notes from yesterday');
    });

    test('uppercase "SCAN_001.PDF" is generic (.pdf stripped case-insensitively)', () => {
        const classification = fakeClassification('INVOICE', 'Invoice', 50);
        expect(extractSmartTitle('Just some scanned notes here\nSecond line', 'SCAN_001.PDF', classification)).toBe('Just some scanned notes here');
    });
});

describe('extractSmartTitle — first-line selection rules', () => {
    const low = fakeClassification('GENERAL_DOCUMENT', 'Document', 10);

    test('skips lines shorter than 9 chars, picks the next valid one', () => {
        expect(extractSmartTitle('Hi\nThis is a proper document title', 'img_5.jpg', low)).toBe('This is a proper document title');
    });

    test('skips lines 60+ chars', () => {
        expect(extractSmartTitle('x'.repeat(100), 'scan_x.pdf', low)).toBe('scan_x');
    });

    test('content of 5 chars or fewer skips first-line extraction entirely', () => {
        expect(extractSmartTitle('abc', 'scan.pdf', low)).toBe('scan');
    });

    test('trims whitespace-only lines before measuring', () => {
        expect(extractSmartTitle('   \nA clean title line here', 'download.pdf', low)).toBe('A clean title line here');
    });
});

describe('extractSmartTitle — non-generic filenames', () => {
    const high = fakeClassification('RESUME', 'Resume / CV', 90);

    test('"My_Resume_2024.pdf" is returned cleaned but not prettified', () => {
        expect(extractSmartTitle('whatever content', 'My_Resume_2024.pdf', high)).toBe('My_Resume_2024');
    });

    test('non-generic name wins even with a high-confidence classification', () => {
        expect(extractSmartTitle('Invoice INV-1', 'march-bills.pdf', high)).toBe('march-bills');
    });

    test('filename without .pdf extension passes through', () => {
        expect(extractSmartTitle('x', 'statement', high)).toBe('statement');
    });

    test('surrounding whitespace: .pdf is stripped BEFORE trim, so "  padded.pdf  " keeps ".pdf"', () => {
        expect(extractSmartTitle('x', '  padded.pdf  ', high)).toBe('padded.pdf');
    });

    test('empty filename -> "Untitled Document"', () => {
        expect(extractSmartTitle('some content here', '', high)).toBe('Untitled Document');
    });
});

import { maskQuery, maskSensitiveData, passesLuhn } from '../DataMasking';

describe('maskSensitiveData — Aadhaar (12 digits)', () => {
    it('masks a spaced Aadhaar: 1234 5678 9012 → ****-****-9012', () => {
        expect(maskSensitiveData('1234 5678 9012')).toBe('****-****-9012');
    });

    it('masks a dashed Aadhaar: 1234-5678-9012 → ****-****-9012', () => {
        expect(maskSensitiveData('1234-5678-9012')).toBe('****-****-9012');
    });

    it('masks an unspaced Aadhaar: 123456789012 → ****-****-9012', () => {
        expect(maskSensitiveData('123456789012')).toBe('****-****-9012');
    });

    it('masks an Aadhaar with mixed separators', () => {
        expect(maskSensitiveData('1234 5678-9012')).toBe('****-****-9012');
    });

    it('masks Aadhaar inside a sentence, preserving context', () => {
        expect(maskSensitiveData('My Aadhaar number is 1234 5678 9012. Please verify.')).toBe(
            'My Aadhaar number is ****-****-9012. Please verify.',
        );
    });

    it('masks multiple Aadhaar numbers in one string', () => {
        expect(maskSensitiveData('A: 1234 5678 9012, B: 9876-5432-1098')).toBe(
            'A: ****-****-9012, B: ****-****-1098',
        );
    });

    it('does NOT mask 11 digits (partial match)', () => {
        expect(maskSensitiveData('12345678901')).toBe('12345678901');
    });

    it('does NOT mask 13 digits (partial match)', () => {
        expect(maskSensitiveData('1234567890123')).toBe('1234567890123');
    });

    it('does NOT mask 12 digits embedded in a word (word boundary)', () => {
        expect(maskSensitiveData('abc123456789012def')).toBe('abc123456789012def');
    });
});

describe('maskSensitiveData — PAN (ABCDE1234F)', () => {
    it('masks a PAN: ABCDE1234F → ABCDE****F', () => {
        expect(maskSensitiveData('ABCDE1234F')).toBe('ABCDE****F');
    });

    it('masks PAN inside a sentence', () => {
        expect(maskSensitiveData('PAN card: ABCDE1234F issued.')).toBe(
            'PAN card: ABCDE****F issued.',
        );
    });

    it('does NOT mask lowercase pan numbers', () => {
        expect(maskSensitiveData('abcde1234f')).toBe('abcde1234f');
    });

    it('does NOT mask PAN with 5 digits', () => {
        expect(maskSensitiveData('ABCDE12345F')).toBe('ABCDE12345F');
    });

    it('does NOT mask PAN with 3 digits', () => {
        expect(maskSensitiveData('ABCDE123F')).toBe('ABCDE123F');
    });

    it('does NOT mask PAN with only 4 leading letters', () => {
        expect(maskSensitiveData('ABCD1234F')).toBe('ABCD1234F');
    });
});

describe('maskSensitiveData — phone numbers (10-digit Indian)', () => {
    it('masks a 10-digit mobile: 9876543210 → ******3210', () => {
        expect(maskSensitiveData('9876543210')).toBe('******3210');
    });

    it('masks a mobile starting with 6', () => {
        expect(maskSensitiveData('Call me at 6123456789')).toBe('Call me at ******6789');
    });

    it('masks multiple phone numbers in one string', () => {
        expect(maskSensitiveData('Call 9876543210 or 9123456780')).toBe(
            'Call ******3210 or ******6780',
        );
    });

    it('does NOT mask a 10-digit number starting with 5', () => {
        expect(maskSensitiveData('5123456789')).toBe('5123456789');
    });

    it('does NOT mask an 11-digit number', () => {
        expect(maskSensitiveData('98765432101')).toBe('98765432101');
    });

    it('does NOT mask a 9-digit number', () => {
        expect(maskSensitiveData('987654321')).toBe('987654321');
    });

    it('masks a phone followed by extra digits only as the phone part', () => {
        // Aadhaar regex cannot match "9876543210 99" as 12 digits, so phone wins.
        expect(maskSensitiveData('9876543210 99')).toBe('******3210 99');
    });
});

describe('maskSensitiveData — phone numbers as apps and bills print them', () => {
    // Seen unmasked on a real phone (bench run 2026-11): WhatsApp, contacts,
    // UPI apps and bills space the number or add +91.
    it.each([
        ['98765 43210', '******3210'],
        ['+91 98765 43210', '******3210'],
        ['+91-98765-43210', '******3210'],
        ['91 98765 43210', '******3210'],
        ['+919876543210', '+****-****-3210'], // 12 digits together: the Aadhaar rule hides it first
        ['09876543210', '******3210'],
        ['987 654 3210', '******3210'],
        ['9876 543 210', '******3210'],
        ['987654 3210', '******3210'],
    ])('masks %s', (input, out) => {
        expect(maskSensitiveData(input)).toBe(out);
    });

    it('masks a spaced number inside a sentence', () => {
        expect(maskSensitiveData('Call Ramesh on +91 98765 43210 today')).toBe('Call Ramesh on ******3210 today');
    });

    it('masks a spaced number even with more numbers after it (privacy first)', () => {
        expect(maskSensitiveData('98765 43210 77')).toBe('******3210 77');
    });

    it('does NOT mask a spaced 10-digit number starting with 5, nor landlines', () => {
        expect(maskSensitiveData('51234 56789')).toBe('51234 56789');
        expect(maskSensitiveData('011-2345-6789')).toBe('011-2345-6789');
    });

    it('does NOT join numbers across two spaces or a comma', () => {
        expect(maskSensitiveData('Rs 98,765 and 43210')).toBe('Rs 98,765 and 43210');
        expect(maskSensitiveData('98765  43210')).toBe('98765  43210');
    });
});

describe('maskSensitiveData — a digit OCR read as a letter (FINDINGS 1)', () => {
    // The desk bench stored "4746 9769 1O85" in full: an O for a 0 hid the Aadhaar.
    it.each([
        ['4746 9769 1O85', '****-****-1085'],
        ['4746 9769 1085', '****-****-1085'],
        ['Aadhaar 4746 97G9 1O85', 'Aadhaar 4746 97G9 1O85'], // G is not a digit look-alike: left alone
        ['47l6 9769 1085', '****-****-1085'],
        ['98l23 456S8', '******5658'],
        ['Mobile: 9B765 432I0', 'Mobile: ******3210'],
    ])('%s → %s', (input, out) => {
        expect(maskSensitiveData(input)).toBe(out);
    });

    it('never touches words, or numbers with too few real digits', () => {
        expect(maskSensitiveData('SOLID BOSS lOOl')).toBe('SOLID BOSS lOOl');
        expect(maskSensitiveData('Room 1O1 Block B')).toBe('Room 1O1 Block B');
        expect(maskSensitiveData('Order OD123456')).toBe('Order OD123456');
    });
});

describe('maskSensitiveData — rule ordering', () => {
    it('treats a 12-digit number starting with 9 as Aadhaar, not phone', () => {
        // Aadhaar runs first; the phone rule must not double-mask the result.
        expect(maskSensitiveData('987654321098')).toBe('****-****-1098');
    });

    it('masks Aadhaar + PAN + phone together in mixed content', () => {
        const input = 'Aadhaar 1234 5678 9012, PAN ABCDE1234F, phone 9876543210.';
        expect(maskSensitiveData(input)).toBe(
            'Aadhaar ****-****-9012, PAN ABCDE****F, phone ******3210.',
        );
    });

    it('leaves no raw PII in the output for combined input', () => {
        const out = maskSensitiveData('id 123456789012 pan ABCDE1234F ph 9876543210');
        expect(out).not.toContain('123456789012');
        expect(out).not.toContain('ABCDE1234F');
        expect(out).not.toContain('9876543210');
    });
});

describe('maskSensitiveData — passthrough and false positives', () => {
    it('returns plain text unchanged', () => {
        const text = 'Hello world, this is a test with no sensitive data.';
        expect(maskSensitiveData(text)).toBe(text);
    });

    it('returns empty string unchanged', () => {
        expect(maskSensitiveData('')).toBe('');
    });

    it('does NOT mask dates like 2026-09-29', () => {
        expect(maskSensitiveData('Date: 2026-09-29')).toBe('Date: 2026-09-29');
    });

    it('does NOT mask small amounts like Rs. 5000', () => {
        expect(maskSensitiveData('Total: Rs. 5000')).toBe('Total: Rs. 5000');
    });

    it('does NOT mask 6-digit pincodes like 110001', () => {
        expect(maskSensitiveData('Pincode 110001')).toBe('Pincode 110001');
    });

    it('masks a labelled account number only when it has an account number\'s length', () => {
        // "Account" alone needs 9+ digits (Indian accounts run 9–18); "Account No" takes 6+.
        expect(maskSensitiveData('Account 12345678')).toBe('Account 12345678');
        expect(maskSensitiveData('Account 1234567890123456')).toBe('Account ************3456');
    });
});

describe('maskSensitiveData — bank account numbers the paper labels', () => {
    // The phone bench found a passbook's 16-digit account number in full under
    // "Text in this photo", and ~600 stored texts with account-style numbers.
    it.each([
        ['A/c No. 30123456789', 'A/c No. *******6789'],
        ['A/C NO.: 3012 3456 789', 'A/C NO.: *******6789'],
        ['a/c 30123456789', 'a/c *******6789'],
        ['A.C. No. 1234567890', 'A.C. No. ******7890'],
        ['AC No 1234567', 'AC No ***4567'],
        ['Acc no: 123456789012', 'Acc no: ********9012'],
        ['Acct # 30123456789', 'Acct # *******6789'],
        ['Accnt 301234567890', 'Accnt ********7890'],
        ['Account Number - 50100123456789', 'Account Number - **********6789'],
        ['Savings Account 30123456789', 'Savings Account *******6789'],
        ['Beneficiary Account: 50100123456789', 'Beneficiary Account: **********6789'],
        ['Loan A/c No: 1234567890123', 'Loan A/c No: *********0123'],
        ['SB A/c 000000301234567890', 'SB A/c **************7890'],
        ['CIF No. 85012345678', 'CIF No. *******5678'],
        ['Account Number\n30123456789', 'Account Number\n*******6789'],
        ['My A/c no is 30123456789', 'My A/c no is *******6789'],
        ['account no hai 30123456789', 'account no hai *******6789'],
        ['Bank Account Number 0 0 0 0 3 0 1 2 3 4 5 6 7 8 9', 'Bank Account Number ***********6789'],
    ])('%s → %s', (input, out) => {
        expect(maskSensitiveData(input)).toBe(out);
    });

    it.each([
        ['खाता संख्या: 30123456789', 'खाता संख्या: *******6789'],
        ['खाता सं. 30123456789', 'खाता सं. *******6789'],
        ['खाता नं 3012345678', 'खाता नं ******5678'],
        ['बचत खाता 30123456789', 'बचत खाता *******6789'],
        ['खाता संख्या: ३०१२३४५६७८९', 'खाता संख्या: *******6789'], // Hindi digits
    ])('Hindi: %s → %s', (input, out) => {
        expect(maskSensitiveData(input)).toBe(out);
    });

    it('reads OCR\'s look-alike letters inside and at the ends of the number', () => {
        expect(maskSensitiveData('A/c No 3O12345678l')).toBe('A/c No *******6781');
        expect(maskSensitiveData('A/c No. O0000301234567890')).toBe('A/c No. *************7890');
    });

    it('never takes in a word glued after the number, nor a number after a space', () => {
        expect(maskSensitiveData('A/c No 30123456789SBI')).toBe('A/c No *******6789SBI');
        expect(maskSensitiveData('A/c No 30123456789 2026')).toBe('A/c No *******6789 2026');
        expect(maskSensitiveData('A/c No 30123456789 is mine')).toBe('A/c No *******6789 is mine');
    });

    it('masks a 10-digit account starting 6–9 whole, like a phone number', () => {
        expect(maskSensitiveData('A/c No 9123456789')).toBe('A/c No ******6789');
    });
});

describe('maskSensitiveData — an account number next to an IFSC code', () => {
    it('masks a lone 9–18 digit number near the IFSC (bank details sent without labels)', () => {
        expect(maskSensitiveData('Ramesh Kumar\n30123456789\nSBIN0001234')).toBe('Ramesh Kumar\n*******6789\nSBIN0001234');
        expect(maskSensitiveData('IFSC HDFC0001234 50100123456789')).toBe('IFSC HDFC0001234 **********6789');
        // OCR reads the IFSC's zero as O sometimes.
        expect(maskSensitiveData('SBINO001234 30123456789')).toBe('SBINO001234 *******6789');
    });

    it('keeps the IFSC, the MICR code and amounts beside it', () => {
        const text = 'IFSC: SBIN0001234 MICR: 110002005 Balance 1250000000.00 Paid ₹ 150000000';
        expect(maskSensitiveData(text)).toBe(text);
    });

    it('leaves lone numbers alone when no IFSC is near', () => {
        const far = `IFSC SBIN0001234 ${'x'.repeat(200)} Ref 30123456789`;
        expect(maskSensitiveData(far)).toBe(far);
        expect(maskSensitiveData('Ref 30123456789')).toBe('Ref 30123456789');
    });

    it('never masks digits inside a longer code (UTR, order IDs)', () => {
        const text = 'IFSC SBIN0001234 UTR SBINR52026090512345678';
        expect(maskSensitiveData(text)).toBe(text);
    });
});

describe('maskSensitiveData — card numbers and the Aadhaar VID', () => {
    it('masks 16 digits in fours whole (the Aadhaar rule hid only the first twelve)', () => {
        expect(maskSensitiveData('Card 4111 1111 1111 1111')).toBe('Card ****-****-****-1111');
        expect(maskSensitiveData('5500-0000-0000-0004')).toBe('****-****-****-0004');
        expect(maskSensitiveData('VID : 9123 4567 8901 2345')).toBe('VID : ****-****-****-2345');
    });

    it('masks a card number written together when it passes the Luhn check', () => {
        expect(maskSensitiveData('Card 4111111111111111')).toBe('Card ************1111');
        expect(maskSensitiveData('RuPay 6521234567890126')).toBe('RuPay ************0126');
        expect(maskSensitiveData('IMEI 356789012345672')).toBe('IMEI ***********5672'); // IMEIs pass Luhn too: hidden, harmless
        expect(maskSensitiveData('Amex 3782 822463 10005')).toBe('Amex ***********0005');
    });

    it('leaves long numbers that are not cards', () => {
        expect(maskSensitiveData('Ref 4111111111111112')).toBe('Ref 4111111111111112'); // fails Luhn
        expect(maskSensitiveData('Txn 1000045678912345')).toBe('Txn 1000045678912345'); // starts like no card
    });

    it('checks Luhn like card networks do', () => {
        expect(passesLuhn('4111111111111111')).toBe(true);
        expect(passesLuhn('378282246310005')).toBe(true);
        expect(passesLuhn('4111111111111112')).toBe(false);
    });
});

describe('maskSensitiveData — PNRs', () => {
    it.each([
        ['PNR No.: 4521367890 Train No: 12951', 'PNR No.: ******7890 Train No: 12951'],
        ['PNR: 452-1367890', 'PNR: ******7890'],
        ['PNR 452 136 7890', 'PNR ******7890'],
        ['PNR:4521367890,TRN:12951,DOJ:25-12-26', 'PNR:******7890,TRN:12951,DOJ:25-12-26'],
        ['P.N.R. No. 2451367890', 'P.N.R. No. ******7890'],
        ['पीएनआर 4521367890', 'पीएनआर ******7890'],
        ['PNR: X7K2LM', 'PNR: ****LM'],
        ['PNR/Booking Ref: ABCDEF', 'PNR/Booking Ref: ****EF'],
        ['Booking Reference: ABC123', 'Booking Reference: ****23'],
    ])('%s → %s', (input, out) => {
        expect(maskSensitiveData(input)).toBe(out);
    });

    it('a PNR starting 6–9 is masked whole as before (it was taken for a phone number)', () => {
        expect(maskSensitiveData('PNR 8123456789')).toBe('PNR ******6789');
    });

    it.each([
        'PNR STATUS Confirmed',
        'PNR Status: CNF',
        'PNR ENQUIRY',
        'PNR 12951',
        'Booking Ref No: 45213',
    ])('leaves %s alone', (text) => {
        expect(maskSensitiveData(text)).toBe(text);
    });
});

describe('maskSensitiveData — numbers people search for stay', () => {
    it.each([
        'Date: 29-09-2026 Total: Rs. 1,25,000.00 Pin 110001',
        'Bill date 01/04/2025 Due 15.04.2025 Amount ₹ 2,340.50',
        'Train No: 12951 Coach B1 Seat 45 AC 3 Tier',
        'Invoice No: 2026/0045 GSTIN 07AABCU9603R1ZM',
        'Order ID 402-1234567-1234567',
        'Consumer No 150123456 BSES',
        'Account 2025-26',
        'Final A/c 2024-25',
        'A/c Balance 1,25,000.00',
        'Account opened on 12 Jan 2020',
        'Accountant 1234567890',
        'Accounts 2024 25',
        'A/c No. 01-04-2025',
    ])('%s', (text) => {
        expect(maskSensitiveData(text)).toBe(text);
    });
});

describe('maskSensitiveData — idempotency', () => {
    it('is stable when applied twice', () => {
        const input = 'Aadhaar 1234 5678 9012, PAN ABCDE1234F, phone 9876543210, plain text.';
        const once = maskSensitiveData(input);
        expect(maskSensitiveData(once)).toBe(once);
    });

    it('leaves already-masked Aadhaar unchanged', () => {
        expect(maskSensitiveData('****-****-9012')).toBe('****-****-9012');
    });

    it('leaves already-masked PAN unchanged', () => {
        expect(maskSensitiveData('ABCDE****F')).toBe('ABCDE****F');
    });

    it('leaves already-masked phone unchanged', () => {
        expect(maskSensitiveData('******3210')).toBe('******3210');
    });

    it('is stable on accounts, cards and PNRs, and on masks banking apps print', () => {
        const input = 'A/c No 30123456789 IFSC SBIN0001234 Card 4111 1111 1111 1111 PNR X7K2LM PNR 4521367890 Ramesh 50100123456789';
        const once = maskSensitiveData(input);
        expect(maskSensitiveData(once)).toBe(once);
        expect(maskSensitiveData('A/c No: XXXXXXXX1234')).toBe('A/c No: XXXXXXXX1234');
        expect(maskSensitiveData('A/c ****1234')).toBe('A/c ****1234');
    });
});

describe('maskQuery — a search typed with a full number', () => {
    // Stored text keeps only the last digits ("*******6789"), so a full number typed
    // in search is masked the same way, and the stars dropped, before matching.
    it.each([
        ['9876543210', ' 3210'],
        ['98765 43210', ' 3210'],
        ['1234 5678 9012', ' 9012'],
        ['ABCDE1234F', 'ABCDE F'],
        ['PNR 4521367890', 'PNR  7890'],
        ['account no 30123456789', 'account no  6789'],
        ['4111 1111 1111 1111', ' 1111'],
    ])('%s → %s', (input, out) => {
        expect(maskQuery(input)).toBe(out);
    });

    it('leaves a query without such numbers as it is', () => {
        expect(maskQuery('bijli bill 2026')).toBe('bijli bill 2026');
        expect(maskQuery('pan card')).toBe('pan card');
    });

    it('a query that is already masked (a saved search) means the same search', () => {
        expect(maskQuery('******3210')).toBe(maskQuery('9876543210'));
        expect(maskQuery('PNR ******7890')).toBe(maskQuery('PNR 4521367890'));
    });
});

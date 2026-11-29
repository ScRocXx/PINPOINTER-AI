import { maskSensitiveData } from '../DataMasking';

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

    it('does NOT mask bank-account-like numbers (bank rule intentionally disabled)', () => {
        // maskBankAccount is commented out in the pipeline to avoid false positives.
        expect(maskSensitiveData('Account 12345678')).toBe('Account 12345678');
        expect(maskSensitiveData('Account 1234567890123456')).toBe(
            'Account 1234567890123456',
        );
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
});

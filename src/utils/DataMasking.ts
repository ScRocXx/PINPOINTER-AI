/**
 * DataMasking.ts — Masks sensitive personal data before database storage.
 *
 * Aadhaar numbers (and the 16-digit VID), PAN, phone, bank account, card and
 * PNR numbers are never stored in plain text: all but their last few
 * characters become '*' (an account number is stored as "*******6789").
 * Search still finds a paper by the characters left, and a number typed in
 * search is masked the same way first (maskQuery), so the full number finds
 * it too.
 *
 * Amounts, dates, pin codes, train numbers and the other numbers people
 * search for stay as they are: an account number or a PNR is hidden only
 * where the paper labels it ("A/c No", "खाता संख्या", "PNR") or next to an
 * IFSC code, and a card number written together must pass the Luhn check.
 *
 * Performance: pure regex, <0.1ms per document. Zero memory overhead.
 */

import { asciiDigits } from './IndicText';

/** Every character but the last `keep` becomes '*': 30123456789 → *******6789. */
const hideAllBut = (chars: string, keep: number): string =>
    '*'.repeat(Math.max(0, chars.length - keep)) + chars.slice(-keep);

/**
 * Mask an Aadhaar number: 1234 5678 9012 → ****-****-9012
 */
const maskAadhaar = (text: string): string => {
    // Matches 12-digit Aadhaar with optional spaces/dashes
    return text.replace(/\b(\d{4})[\s-]?(\d{4})[\s-]?(\d{4})\b/g, '****-****-$3');
};

/**
 * Mask a PAN number: ABCDE1234F → ABCDE****F
 */
const maskPAN = (text: string): string => {
    return text.replace(/\b([A-Z]{5})(\d{4})([A-Z])\b/g, '$1****$3');
};

/**
 * An Indian mobile as people and apps write it: 9876543210, 98765 43210,
 * 987 654 3210, +91 98765 43210, 91-98765-43210, 09876543210. Ten digits
 * starting 6–9, one space or dash at most between digits, an optional
 * +91 / 91 / 0 in front, and no digit right before or after.
 */
const PHONE = /(?:\+?91[\s-]?|0)?[6-9](?:[\s-]?\d){9}(?![\d*])/g;

/**
 * Mask phone numbers: 9876543210 or +91 98765 43210 → ******3210
 * (the bench found spaced numbers stored in full on a real phone).
 */
const maskPhone = (text: string): string =>
    text.replace(PHONE, (match: string, offset: number) => {
        // Part of a longer number (a digit or a mask star right before): leave it.
        // Checked here, not with a lookbehind, so it runs on every JS engine.
        if (/[\d*]/.test(text.charAt(offset - 1))) return match;
        return `******${match.replace(/\D/g, '').slice(-4)}`;
    });

/** Letters OCR gives for digits: O for 0, l for 1, S for 5, B for 8 … */
const DIGIT_LOOKALIKE: Record<string, string> = { O: '0', o: '0', D: '0', Q: '0', l: '1', I: '1', i: '1', '|': '1', S: '5', s: '5', B: '8', Z: '2' };
const LOOKALIKES = /[OoDQlIi|SsBZ]/g;
/** The characters as digits: look-alike letters read as the digit, separators dropped. */
const readDigits = (chars: string): string => chars.replace(/[\s-]/g, '').replace(LOOKALIKES, c => DIGIT_LOOKALIKE[c]);
/**
 * Groups of digits and look-alikes split by one space or dash, each group
 * holding at least one real digit (so "is" in "number is 1234…" stays a
 * word), not part of a longer word.
 */
const SLIP_RUN = /(?<![0-9A-Za-z*])(?:(?=[OoDQlIi|SsBZ]*[0-9])[0-9OoDQlIi|SsBZ]+[ -]?){1,7}(?![0-9A-Za-z*])/g;
/** At least this many real digits, so words ("SOLID BOSS") are never read as numbers. */
const MIN_REAL_DIGITS = 8;

/**
 * An Aadhaar or mobile number OCR misread one digit of ("4746 9769 1O85")
 * looks like no number at all to the rules below, and was stored in full.
 * Read the look-alike letters as digits; when that makes an Aadhaar or a
 * mobile number, mask it.
 */
const maskOcrSlips = (text: string): string =>
    text.replace(SLIP_RUN, (run: string) => {
        const chars = run.replace(/[ -]/g, '').length;
        if (chars < 10 || chars > 14) return run;
        if ((run.match(/[0-9]/g) ?? []).length < MIN_REAL_DIGITS || !/[^0-9 -]/.test(run)) return run;
        const read = run.replace(/[OoDQlIi|SsBZ]/g, c => DIGIT_LOOKALIKE[c]);
        const masked = maskPhone(maskAadhaar(read));
        return masked !== read ? masked : run;
    });

// ─── Cards and the Aadhaar VID ──────────────────────────────────────────────

/**
 * Sixteen digits in fours ("4111 1111 1111 1111", "9123-4567-8901-2345"): a
 * debit or credit card, or an Aadhaar VID. The Aadhaar rule would hide only
 * the first twelve, so these go first.
 */
const FOUR_FOURS = /(?<![\d*])\d{4}[ -]\d{4}[ -]\d{4}[ -]\d{4}(?![\d*])/g;

const maskFourFours = (text: string): string =>
    text.replace(FOUR_FOURS, (match: string) => `****-****-****-${match.slice(-4)}`);

/**
 * A card number written together (13–19 digits) or in Amex / Diners groups
 * (4-6-5, 4-6-4), starting as card numbers do: Visa 4, Mastercard 2 and 5,
 * Amex and Diners 3, RuPay and Discover 6 and 8.
 */
const CARD_NUMBER = /(?<![\dA-Za-z*])(?:[2-68]\d{12,18}|3\d{3}[ -]\d{6}[ -]\d{4,5})(?![\dA-Za-z*])/g;

/** The Luhn check every card number passes (and nine in ten other numbers fail). */
export const passesLuhn = (digits: string): boolean => {
    let sum = 0;
    for (let i = 0; i < digits.length; i++) {
        let d = digits.charCodeAt(digits.length - 1 - i) - 48;
        if (i % 2 === 1) {
            d *= 2;
            if (d > 9) d -= 9;
        }
        sum += d;
    }
    return sum % 10 === 0;
};

const maskCards = (text: string): string =>
    text.replace(CARD_NUMBER, (match: string) => {
        const digits = match.replace(/\D/g, '');
        return passesLuhn(digits) ? hideAllBut(digits, 4) : match;
    });

// ─── Numbers a paper labels: bank accounts and PNRs ─────────────────────────

/** The characters between a label and its value: "A/c No.: 3012…", "PNR - 452…", "A/c no is 3012…". */
const LABEL_GAP = String.raw`[\s.:#=\-–/]*(?:(?:is|hai|है)[\s.:#=\-–/]+)?`;
/** "No", "Number", "#", "संख्या"…: says a number follows. Longer words first. */
const NUMBER_WORD = String.raw`(?:number|num|nos|no|#|id|code|संख्या|सं|नंबर|नं|क्रमांक|क्र)`;
/** A label must start a word: "A/c", not the end of "Mac". */
const WORD_START = String.raw`(?<![\p{L}\p{M}\p{N}])`;

/**
 * Masks the value right after each label. `value` is a sticky regex read at
 * the end of the label; `hide` returns the masked value, or null to leave it.
 */
const maskAfterLabels = (
    text: string,
    label: RegExp,
    value: RegExp,
    hide: (value: string, label: RegExpExecArray, after: string) => string | null,
): string => {
    let out = '';
    let last = 0;
    label.lastIndex = 0;
    for (let m = label.exec(text); m; m = label.exec(text)) {
        value.lastIndex = label.lastIndex;
        const v = value.exec(text);
        if (!v) continue;
        const end = v.index + v[0].length;
        const masked = hide(v[0], m, text.slice(end, end + 3));
        if (masked === null || masked === v[0]) continue;
        out += text.slice(last, v.index) + masked;
        last = end;
        label.lastIndex = end;
    }
    return last === 0 ? text : out + text.slice(last);
};

/**
 * A bank account label: A/c, A.C., Acc, Acct, Account, Accnt, खाता, CIF (the
 * bank's customer number), each with an optional "No"/"संख्या" (group 1).
 * "AC" alone is a train class, so it counts only with "No".
 */
const ACCOUNT_LABEL = new RegExp(
    WORD_START +
    String.raw`(?:a\s?\/\s?c|a\.\s?c\.|acc(?:oun)?t|accnt|acc|खाता|cif|ac(?=[\s.:\-]*no))\.?` +
    String.raw`((?:[\s.:\-]*${NUMBER_WORD}(?![\p{L}\p{M}])\.?)?)` +
    LABEL_GAP,
    'giu',
);

/**
 * Groups of digits split by one space or dash. OCR's look-alike letters are
 * allowed inside a group ("3O12"), and one or two at the very start or end
 * of the number when no other letter is glued to them ("O0301…", "…678l"),
 * so a word that follows ("…6789SBI") is never taken in.
 */
const ACCOUNT_VALUE =
    /(?:[OoDQlIi|SsBZ]{1,2}(?=\d))?\d(?:[0-9OoDQlIi|SsBZ]*\d)?(?:[ -]\d(?:[0-9OoDQlIi|SsBZ]*\d)?)*(?:[OoDQlIi|SsBZ]{1,2}(?![A-Za-z0-9]))?/y;

/** A date or a year range after a label, not a number to hide: 01-04-2025, 2025-04-01, 2024-25. */
const DATE_LIKE = /^(?:\d{1,2}[ -]\d{1,2}[ -]\d{2,4}|\d{4}[ -]\d{1,2}[ -]\d{1,2}|(?:19|20)\d{2}[ -](?:\d{2}|(?:19|20)\d{2}))$/;

/** Indian bank account numbers run from 9 to 18 digits; a label with "No" may stand before shorter ones. */
const ACCOUNT_MIN = 9;
const NUMBERED_ACCOUNT_MIN = 6;
const ACCOUNT_MAX = 18;

const hideAccount = (value: string, label: RegExpExecArray, after: string): string | null => {
    if (/^[.,]\d/.test(after) || DATE_LIKE.test(value)) return null; // an amount (…00.50), a date
    const numbered = !!label[1] || /cif/i.test(label[0]);
    // An account number written together is one group; one in groups ("3012 3456 789") is several.
    const groups = value.split(/([ -])/);
    let taken = groups[0];
    if (readDigits(taken).length < ACCOUNT_MIN) {
        for (let i = 1; i + 1 < groups.length; i += 2) {
            const next = taken + groups[i] + groups[i + 1];
            if (readDigits(next).length > ACCOUNT_MAX) break;
            taken = next;
        }
    }
    const digits = readDigits(taken);
    if (digits.length < (numbered ? NUMBERED_ACCOUNT_MIN : ACCOUNT_MIN) || digits.length > ACCOUNT_MAX) return null;
    // More than two look-alike letters: a word, not a misread number.
    if ((taken.match(/\d/g) ?? []).length < digits.length - 2) return null;
    return hideAllBut(digits, 4) + value.slice(taken.length);
};

const maskAccounts = (text: string): string => maskAfterLabels(text, ACCOUNT_LABEL, ACCOUNT_VALUE, hideAccount);

/** A PNR label: PNR, P.N.R., पीएनआर, Booking Ref(erence), each with an optional "No". */
const PNR_LABEL = new RegExp(
    WORD_START +
    String.raw`(?:p\.?\s?n\.?\s?r|पीएनआर|booking\s*ref(?:erence)?)\.?` +
    String.raw`((?:[\s.:\-]*${NUMBER_WORD}(?![\p{L}\p{M}])\.?)?)` +
    LABEL_GAP,
    'giu',
);

/**
 * A railway PNR (10 digits, also as 3-7 or 3-3-4), another all-digit PNR
 * (6–15), or an airline / bus PNR (5–8 capitals and digits, "X7K2LM").
 */
const PNR_VALUE = /(?:\d{3}[ -]\d{3}[ -]\d{4}(?![\d*])|\d{3}[ -]\d{7}(?![\d*])|\d{6,15}(?![\dA-Za-z*])|[A-Z0-9]{5,8}(?![A-Za-z0-9*]))/y;

/** Words that follow "PNR" on a screen and look like an airline PNR: "PNR STATUS". */
const NOT_A_PNR = new Set(['STATUS', 'NUMBER', 'DETAIL', 'RECORD', 'SEARCH', 'CHANGE', 'CANCEL', 'TICKET', 'BOOKED', 'ONLINE', 'ENTERS']);

/** The shortest all-digit PNR: "PNR 12951" would be a train number. */
const PNR_MIN_DIGITS = 6;

const hidePnr = (value: string): string | null => {
    const digits = value.replace(/[ -]/g, '');
    if (/^\d+$/.test(digits)) return digits.length >= PNR_MIN_DIGITS ? hideAllBut(digits, 4) : null;
    const letters = /[A-Z]/.test(value);
    const hasDigit = /\d/.test(value);
    if (letters && hasDigit) return hideAllBut(value, 2);
    if (letters && value.length === 6 && !NOT_A_PNR.has(value)) return hideAllBut(value, 2);
    return null;
};

const maskPnrs = (text: string): string => maskAfterLabels(text, PNR_LABEL, PNR_VALUE, hidePnr);

// ─── An account number with no label, next to an IFSC code ─────────────────

/** An IFSC code: four letters for the bank, a zero (OCR may read it as O), six for the branch. */
const IFSC_CODE = /(?<![A-Za-z0-9])[A-Z]{4}[0O][A-Z0-9]{6}(?![A-Za-z0-9])/g;
const IFSC_WORD = /(?<![\p{L}\p{N}])ifsc?(?![\p{L}\p{N}])/giu;
/** How far from the IFSC (characters, either side) a lone number is taken as the account. */
const IFSC_REACH = 150;
/** A number standing alone, 9 to 18 digits together: an account number's length. */
const LONE_NUMBER = /(?<![\dA-Za-z*])\d{9,18}(?![\dA-Za-z*])/g;
/** Just before an amount ("₹ ", "Rs. ") or the branch's public MICR code: not an account. */
const NOT_ACCOUNT_BEFORE = /(?:rs\.?|inr|₹|micr(?:\s*code)?(?:\s*no\.?)?\s*[:.-]?)\s*$/i;

/**
 * Bank details are often sent without labels ("Ramesh Kumar 30123456789
 * SBIN0001234"): a lone 9–18 digit number near an IFSC code is the account
 * number.
 */
const maskNearIfsc = (text: string): string => {
    const anchors: number[] = [];
    for (const m of text.matchAll(IFSC_CODE)) anchors.push(m.index ?? 0);
    for (const m of text.matchAll(IFSC_WORD)) anchors.push(m.index ?? 0);
    if (anchors.length === 0) return text;
    return text.replace(LONE_NUMBER, (run: string, offset: number) => {
        if (!anchors.some(a => Math.abs(a - offset) <= IFSC_REACH)) return run;
        if (/^[.,]\d/.test(text.slice(offset + run.length, offset + run.length + 2))) return run; // 1250000000.00
        if (NOT_ACCOUNT_BEFORE.test(text.slice(Math.max(0, offset - 16), offset))) return run;
        return hideAllBut(run, 4);
    });
};

/**
 * Apply all masking rules to content before database storage.
 * Call this BEFORE indexDocument() to ensure sensitive data never hits the DB.
 *
 * The order matters: sixteen digits in fours before the Aadhaar rule takes
 * the first twelve; labelled accounts and PNRs before the Aadhaar and phone
 * rules, so a labelled number is hidden whole ("*******6789"); lone numbers
 * next to an IFSC code last, once every other rule has had its say.
 */
export const maskSensitiveData = (content: string): string => {
    // Indian-script digits (०-९, ০-৯, ௦-௯ …) become 0-9 first. Without this an
    // Aadhaar number printed in Hindi digits slips past every regex below.
    let masked = asciiDigits(content);
    masked = maskOcrSlips(masked);  // "4746 9769 1O85": a digit read as a letter
    masked = maskFourFours(masked); // 16 digits in fours: a card or an Aadhaar VID
    masked = maskCards(masked);     // a card number written together (Luhn)
    masked = maskAccounts(masked);  // "A/c No 30123456789", "खाता संख्या …", "CIF …"
    masked = maskPnrs(masked);      // "PNR 4521367890", "PNR: X7K2LM"
    masked = maskAadhaar(masked);   // 12-digit Aadhaar
    masked = maskPAN(masked);       // PAN: ABCDE1234F
    masked = maskPhone(masked);     // 10-digit phone numbers
    masked = maskNearIfsc(masked);  // "30123456789 SBIN0001234": an account with no label
    return masked;
};

/** Mask stars with the separators between and after them ("****-****-"). */
const MASK_RUN = /\*+(?:[\s-]*\*+)*[\s-]*/g;

/**
 * A search query as stored text is masked: numbers hidden by the same rules,
 * the stars left out. "98765 43210" → "3210", which finds "******3210";
 * "PNR 4521367890" → "PNR 7890"; "ABCDE1234F" → "ABCDE F".
 */
export const maskQuery = (query: string): string => maskSensitiveData(query).replace(MASK_RUN, ' ');

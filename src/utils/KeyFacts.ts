/**
 * KeyFacts.ts — what matters on a photo of a paper, read from its stored words.
 *
 * The photo viewer's bar shows these instead of the raw text, each one a tap
 * to copy:
 *   PAN card      name, PAN number, date of birth
 *   Aadhaar card  name, Aadhaar number, date (or year) of birth
 *   Bill          amount, pay-by date, company
 *   Ticket        PNR, travel date, from → to
 *   Anything else amount / validity / medicine times (AnswerCards), and the
 *                 line the search matched
 *
 * Rules only, no model, so it costs nothing on a 2 GB phone. Like
 * AnswerCards, a fact is left out whenever a rule isn't sure.
 *
 * It reads the stored text, which is masked at index time, so ID numbers
 * stay hidden ("ABCPV****K"): such a fact keeps its `masked` form, and
 * `revealNumber` finds the real number in a fresh reading of the photo, in
 * memory only, when the person taps Copy. Nothing unmasked is ever stored.
 */
import { asciiDigits } from './IndicText';
import {
    DUE_LABELS,
    amountToPay,
    answerFacts,
    dateAfter,
    type FactDate,
    type MedicineTimes,
} from './AnswerCards';
import { firstMatchIndex, snippetFrom } from './MatchTerms';

/** What kind of paper the photo shows. */
export type PaperKind = 'pan' | 'aadhaar' | 'bill' | 'ticket' | 'other';

export type FactId =
    | 'name'
    | 'pan'
    | 'aadhaar'
    | 'dob'
    | 'birthYear'
    | 'amount'
    | 'due'
    | 'biller'
    | 'pnr'
    | 'travelDate'
    | 'route'
    | 'validTill'
    | 'medicine'
    | 'matched';

export interface KeyFact {
    id: FactId;
    /** The words as printed. Hidden digits stay hidden. */
    value: string;
    /** The stored, masked form of a hidden number, for `revealNumber`. */
    masked?: string;
    /** due, travelDate, validTill: the day, for the screen to word. */
    date?: FactDate;
    /** amount: rupees. */
    amount?: number;
    medicine?: MedicineTimes;
}

export interface KeyFacts {
    kind: PaperKind;
    facts: KeyFact[];
}

/** At most this many facts: the bar stays small, the photo stays big. */
export const MAX_FACTS = 3;

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** "name" → "[Nn][Aa][Mm][Ee]": one word, any case, inside a case-sensitive pattern. */
const anyCase = (word: string): string =>
    word.replace(/[a-z]/gi, c => `[${c.toUpperCase()}${c.toLowerCase()}]`);

const flatten = (text: string): string => asciiDigits(text).replace(/\s+/g, ' ').trim();

const DEVANAGARI_WORD = /^[\u0900-\u097F]+[^\s]*$/;

/** Masks DataMasking writes ("****"), and "XXXX" groups older text and samples use. */
const MASK_CHAR = /[*•]/;
const MASK_X = /(?<![A-Za-z])X{4,}(?![A-Za-z])/; // XXXX on its own, not in a word like MAXXXX
/** A value with hidden digits in it: "ABCPV****K", "****LM", "XXXX XXXX 4821". */
export const hasHiddenDigits = (value: string): boolean => MASK_CHAR.test(value) || MASK_X.test(value);

/**
 * Text that holds a number DataMasking hid ("****-****-4821", "*******6789") or
 * one printed hidden ("XXXXXX4821"). Four in a row, so a bullet or a "*T&C"
 * in the words doesn't count.
 */
export const holdsHiddenNumber = (text: string): boolean => /[*•]{4}/.test(text) || MASK_X.test(text);

/** Hidden digits read as dots: "ABCPV••••K". */
export const showHidden = (value: string): string =>
    value.replace(/\*/g, '•').replace(/(?<![A-Za-z])X{4,}(?![A-Za-z])/g, run => '•'.repeat(run.length));

const thisYear = (): number => new Date().getFullYear();

// ─── Names ───────────────────────────────────────────────────────────────────

/** Words that end a name: the card's own labels. */
const NOT_NAME = new Set([
    'INCOME', 'TAX', 'DEPARTMENT', 'GOVT', 'GOVERNMENT', 'INDIA', 'OF', 'PERMANENT', 'ACCOUNT', 'NUMBER',
    'CARD', 'SIGNATURE', 'DATE', 'BIRTH', 'DOB', 'FATHER', 'FATHERS', 'MOTHER', 'MOTHERS', 'HUSBAND',
    'NAME', 'MALE', 'FEMALE', 'ADDRESS', 'PAN', 'AADHAAR', 'AADHAR', 'YEAR', 'YOB', 'TO', 'ENROLMENT',
    'ENROLLMENT', 'NO', 'VID', 'ISSUE', 'GENDER', 'SEX', 'UIDAI', 'S/O', 'D/O', 'W/O', 'C/O',
]);
const NAME_WORD = /^[A-Z][A-Za-z.'’-]*$/;
const NAME_LABEL = new RegExp(`(?<![A-Za-z])[Il|/]?${anyCase('name')}(?![A-Za-z])\\s*[:.\\-/]?\\s*`, 'g');
/** "Father's Name", "पिता का नाम": someone else's name. */
const OTHER_PERSON = /(father|mother|husband|spouse|guardian|पिता|माता|पति)(?:['’]?s)?[^A-Za-z\u0900-\u097F]{0,4}(?:का\s*)?$/i;

/** Up to four capitalised words from the start of `rest` ("ASHA VERMA frr" → "ASHA VERMA"). */
const leadingName = (rest: string): string | null => {
    const words: string[] = [];
    for (const raw of rest.split(' ').slice(0, 5)) {
        const word = raw.replace(/[,;:]+$/, '');
        const key = word.toUpperCase().replace(/[’']/g, '').replace(/S$/, '');
        if (!NAME_WORD.test(word) || /[\d*•]/.test(word) || /^X{3,}$/.test(word)) break;
        if (NOT_NAME.has(word.toUpperCase().replace(/[’']/g, '')) || NOT_NAME.has(key)) break;
        words.push(word);
        if (words.length === 4) break;
    }
    const letters = words.join('').replace(/[^A-Za-z]/g, '').length;
    return letters >= 3 && words.some(w => w.replace(/[^A-Za-z]/g, '').length >= 2) ? words.join(' ') : null;
};

/** The name after a "Name" label that isn't the father's (PAN and Aadhaar both print one). */
export const nameAfterLabel = (text: string): string | null => {
    for (const m of text.matchAll(NAME_LABEL)) {
        const at = m.index ?? 0;
        if (OTHER_PERSON.test(text.slice(Math.max(0, at - 16), at))) continue;
        const name = leadingName(text.slice(at + m[0].length));
        if (name) return name;
    }
    return null;
};

const GOVT_OF_INDIA = /(?:government|govt\.?)\s*of\s*india\s*/gi;

/**
 * An Aadhaar card prints the name under "Government of India" with no label,
 * the Hindi spelling after it: "Government of India Asha Verma आशा वर्मा
 * जन्म तिथि/DOB". Only taken when Hindi words or a birth label follow it.
 */
const nameUnderGovernment = (text: string): string | null => {
    for (const m of text.matchAll(GOVT_OF_INDIA)) {
        const tokens = text.slice((m.index ?? 0) + m[0].length).split(' ');
        let i = 0;
        while (i < tokens.length && DEVANAGARI_WORD.test(tokens[i])) i++;
        const name = leadingName(tokens.slice(i).join(' '));
        if (!name) continue;
        const next = tokens[i + name.split(' ').length] ?? '';
        if (DEVANAGARI_WORD.test(next) || /^(dob|d\.o\.b|date|year|yob)/i.test(next)) return name;
    }
    return null;
};

// ─── Birth ───────────────────────────────────────────────────────────────────

const DOB_LABELS = /(date\s*of\s*birth|birth\s*date|(?<![a-z])d\.?\s?o\.?\s?b(?![a-z])\.?|जन्म\s*(?:की\s*)?(?:तिथि|तारीख|दिनांक))/giu;
const NUMERIC_DATE = /(?<!\d)(\d{1,2})\s*([/.-])\s*(\d{1,2})\s*\2\s*(\d{4})(?!\d)/g;

/** A printed birth date ("15/08/1985"), as printed: forms want it that way. */
const birthDateIn = (stretch: string): string | null => {
    for (const m of stretch.matchAll(NUMERIC_DATE)) {
        const [d, mo, y] = [Number(m[1]), Number(m[3]), Number(m[4])];
        if (y < 1900 || y > thisYear() || mo < 1 || mo > 12 || d < 1) continue;
        if (new Date(y, mo - 1, d).getMonth() !== mo - 1) continue;
        return `${m[1]}${m[2]}${m[3]}${m[2]}${m[4]}`;
    }
    return null;
};

export const birthDate = (text: string): string | null => {
    for (const m of text.matchAll(DOB_LABELS)) {
        const at = (m.index ?? 0) + m[0].length;
        const found = birthDateIn(text.slice(at, at + 30));
        if (found) return found;
    }
    return null;
};

const BIRTH_YEAR = /(year\s*of\s*birth|(?<![a-z])yob(?![a-z])|जन्म\s*वर्ष)\s*[:\-/]?\s*(\d{4})(?!\d)/iu;

const birthYear = (text: string): string | null => {
    const m = text.match(BIRTH_YEAR);
    const y = m ? Number(m[2]) : 0;
    return y >= 1900 && y <= thisYear() ? m![2] : null;
};

// ─── ID cards ────────────────────────────────────────────────────────────────

const PAN_NUMBER = /(?<![A-Za-z0-9])([A-Z]{5})([0-9]{4}|[*•]{4})([A-Z])(?![A-Za-z0-9])/;
const PAN_WORDS = /income\s*tax|permanent\s*account|(?<![a-z])pan(?![a-z])|आयकर|स्थायी\s*लेखा/i;

const panFacts = (text: string): KeyFact[] | null => {
    const number = text.match(PAN_NUMBER);
    if (!number || !PAN_WORDS.test(text)) return null;
    const facts: KeyFact[] = [];
    const name = nameAfterLabel(text);
    if (name) facts.push({ id: 'name', value: name });
    const hidden = hasHiddenDigits(number[0]);
    facts.push({ id: 'pan', value: showHidden(number[0]), ...(hidden ? { masked: number[0] } : {}) });
    // Older cards print no labels: their one date is the date of birth.
    const dob = birthDate(text) ?? birthDateIn(text);
    if (dob) facts.push({ id: 'dob', value: dob });
    return facts;
};

/** "****-****-0123" (DataMasking) or "XXXX XXXX 9012". */
const AADHAAR_MASKED = /(?<![0-9*•X])(?:[*•]{4}|XXXX)[\s-]?(?:[*•]{4}|XXXX)[\s-]?(\d{4})(?!\d)/;
const AADHAAR_WORDS = /aadhaa?r|uidai|unique\s*identification|आधार|enrol?ment\s*no/i;

const aadhaarFacts = (text: string): KeyFact[] | null => {
    const number = text.match(AADHAAR_MASKED);
    if (!number || !AADHAAR_WORDS.test(text)) return null;
    const facts: KeyFact[] = [];
    const name = nameAfterLabel(text) ?? nameUnderGovernment(text);
    if (name) facts.push({ id: 'name', value: name });
    facts.push({ id: 'aadhaar', value: `•••• •••• ${number[1]}`, masked: number[0] });
    const dob = birthDate(text);
    const year = dob ? null : birthYear(text);
    if (dob) facts.push({ id: 'dob', value: dob });
    else if (year) facts.push({ id: 'birthYear', value: year });
    return facts;
};

// ─── Tickets ─────────────────────────────────────────────────────────────────

const TICKET_WORDS = /(?<![a-z])pnr(?![a-z])|boarding\s*pass|e-?\s?ticket|electronic\s*reservation|train\s*(?:no|number|name)|flight|irctc|date\s*of\s*journey|journey\s*date|यात्रा|टिकट/i;
const PNR = /(?<![a-z])pnr(?:\s*(?:no|number|num))?\.?\s*[:#-]?\s*([A-Z0-9*•]{5,12})(?![A-Za-z0-9*•])/i;
const TRAVEL_LABELS = /(date\s*of\s*journey|journey\s*date|(?<![a-z])doj(?![a-z])|date\s*of\s*travel|travel\s*date|departure(?:\s*date)?|boarding\s*date|start\s*date|यात्रा\s*(?:की\s*)?(?:तिथि|तारीख|दिनांक))/giu;
/** "From: NEW DELHI (NDLS) … To: MUMBAI CENTRAL (MMCT)", as rail tickets print it. */
const STATIONS = /(?<![a-z])from\s*[:-]?\s*([A-Za-z][A-Za-z .]{1,44}?)\s*\(\s*([A-Z]{2,5})\s*\)[\s\S]{0,90}?(?<![a-z])to\s*[:-]?\s*([A-Za-z][A-Za-z .]{1,44}?)\s*\(\s*([A-Z]{2,5})\s*\)/i;
/** "DEL → BOM", "From DEL To BOM", as boarding passes print it. */
const AIRPORTS = /(?<![A-Za-z])([A-Z]{3})\s*(?:→|->|–|—|-|to|TO)\s*([A-Z]{3})(?![A-Za-z])|(?<![a-z])[Ff]rom\s*[:-]?\s*([A-Z]{3})(?![A-Za-z])[\s\S]{0,40}?(?<![a-z])[Tt]o\s*[:-]?\s*([A-Z]{3})(?![A-Za-z])/;

/** "NEW DELHI" → "New Delhi". */
const titleCase = (s: string): string =>
    s.trim().toLowerCase().replace(/(^|[\s.-])([a-z])/g, (_, sep: string, c: string) => sep + c.toUpperCase());

const routeIn = (text: string): string | null => {
    const st = text.match(STATIONS);
    if (st) {
        const [from, to] = [st[1].trim(), st[3].trim()];
        // Long names (over 18 letters) would wrap: the codes say it in short.
        return from.length <= 18 && to.length <= 18 ? `${titleCase(from)} → ${titleCase(to)}` : `${st[2]} → ${st[4]}`;
    }
    const air = text.match(AIRPORTS);
    if (air) {
        const [from, to] = air[1] ? [air[1], air[2]] : [air[3], air[4]];
        if (from !== to) return `${from} → ${to}`;
    }
    return null;
};

const ticketFacts = (text: string): KeyFact[] | null => {
    if (!TICKET_WORDS.test(text)) return null;
    const facts: KeyFact[] = [];
    const pnr = text.match(PNR);
    // A PNR has digits (rail: 10, flights: 6 letters and digits), or hidden ones.
    if (pnr && /[\d*•]/.test(pnr[1])) {
        const value = pnr[1].toUpperCase();
        facts.push({ id: 'pnr', value: showHidden(value), ...(hasHiddenDigits(value) ? { masked: value } : {}) });
    }
    const route = routeIn(text);
    if (!facts.length && !route) return null;
    const day = dateAfter(text, TRAVEL_LABELS, 40);
    if (day) facts.push({ id: 'travelDate', value: '', date: day });
    if (route) facts.push({ id: 'route', value: route });
    return facts;
};

// ─── Bills ───────────────────────────────────────────────────────────────────

const BILL_WORDS = /(?<![a-z])bill(?![a-z])|invoice|payable|amount\s*due|due\s*date|consumer\s*(?:no|number)|electricity|recharge|बिल|बिजली|बकाया|देय/i;

/** Who sends Indian households bills, as people call them. First in the text wins. */
const BILLERS: ReadonlyArray<readonly [RegExp, string]> = [
    [/bses\s*rajdhani/i, 'BSES Rajdhani'], [/bses\s*yamuna/i, 'BSES Yamuna'], [/(?<![a-z])bses(?![a-z])/i, 'BSES'],
    [/tata\s*power/i, 'Tata Power'], [/adani\s*electricity/i, 'Adani Electricity'], [/(?<![a-z])msedcl(?![a-z])|mahavitaran/i, 'MSEDCL'],
    [/(?<![a-z])bescom(?![a-z])/i, 'BESCOM'], [/tangedco|(?<![a-z])tneb(?![a-z])/i, 'TANGEDCO'], [/(?<![a-z])uppcl(?![a-z])/i, 'UPPCL'],
    [/(?<![a-z])pspcl(?![a-z])/i, 'PSPCL'], [/(?<![a-z])kseb(?![a-z])/i, 'KSEB'], [/(?<![a-z])cesc(?![a-z])/i, 'CESC'],
    [/(?<![a-z])wbsedcl(?![a-z])/i, 'WBSEDCL'], [/torrent\s*power/i, 'Torrent Power'], [/(?<![a-z])[du]hbvn(?![a-z])/i, 'Haryana Bijli'],
    [/(?<![a-z])(?:jd|j|a)vvnl(?![a-z])/i, 'Rajasthan Bijli'], [/(?<![a-z])(?:tg|ts|ap)spdcl(?![a-z])/i, 'Telangana / AP Bijli'],
    [/(?<![a-z])(?:pv|dv|mv|pu)vnl(?![a-z])/i, 'UP Bijli'], [/(?<![a-z])mppkvvcl(?![a-z])/i, 'MP Bijli'], [/(?<![a-z])cspdcl(?![a-z])/i, 'CSPDCL'],
    [/(?<![a-z])(?:sb|nb)pdcl(?![a-z])/i, 'Bihar Bijli'], [/delhi\s*jal\s*board/i, 'Delhi Jal Board'],
    [/(?<![a-z])airtel(?![a-z])/i, 'Airtel'], [/(?<![a-z])jio(?![a-z])/i, 'Jio'], [/vodafone\s*idea|(?<![a-z])vi\s*postpaid/i, 'Vi'],
    [/(?<![a-z])bsnl(?![a-z])/i, 'BSNL'], [/(?<![a-z])mtnl(?![a-z])/i, 'MTNL'],
    [/(?<![a-z])indane(?![a-z])/i, 'Indane'], [/(?<![a-z])hp\s*gas(?![a-z])/i, 'HP Gas'], [/bharat\s*gas/i, 'Bharat Gas'],
    [/indraprastha\s*gas|(?<![a-z])igl(?![a-z])/i, 'IGL'], [/mahanagar\s*gas|(?<![a-z])mgl(?![a-z])/i, 'MGL'], [/gujarat\s*gas/i, 'Gujarat Gas'],
    [/tata\s*(?:play|sky)/i, 'Tata Play'], [/dish\s*tv/i, 'Dish TV'], [/sun\s*direct/i, 'Sun Direct'],
    [/act\s*fibernet/i, 'ACT Fibernet'], [/(?<![a-z])hathway(?![a-z])/i, 'Hathway'],
    [/life\s*insurance\s*corporation|(?<![a-z])lic(?![a-z])/i, 'LIC'],
];

export const billerIn = (text: string): string | null => {
    let best: { at: number; name: string } | null = null;
    for (const [re, name] of BILLERS) {
        const m = text.match(re);
        if (m && (best === null || (m.index ?? 0) < best.at)) best = { at: m.index ?? 0, name };
    }
    return best?.name ?? null;
};

const billFacts = (text: string): KeyFact[] | null => {
    if (!BILL_WORDS.test(text)) return null;
    const amount = amountToPay(text);
    const due = dateAfter(text, DUE_LABELS);
    if (amount === null && !due) return null;
    const facts: KeyFact[] = [];
    if (amount !== null) facts.push({ id: 'amount', value: '', amount });
    if (due) facts.push({ id: 'due', value: '', date: due });
    const biller = billerIn(text);
    if (biller) facts.push({ id: 'biller', value: biller });
    return facts;
};

// ─── Anything else ───────────────────────────────────────────────────────────

const otherFacts = (text: string, terms: ReadonlyArray<string>): KeyFact[] => {
    const answer = answerFacts(text);
    const facts: KeyFact[] = [];
    if (answer.amount !== undefined) facts.push({ id: 'amount', value: '', amount: answer.amount });
    if (answer.due) facts.push({ id: 'due', value: '', date: answer.due });
    if (answer.validTill) facts.push({ id: 'validTill', value: '', date: answer.validTill });
    if (answer.medicine) facts.push({ id: 'medicine', value: '', medicine: answer.medicine });
    const kept = facts.slice(0, MAX_FACTS - 1);
    // Only a line that really holds a searched word: without one, snippetFrom gives the text's start.
    if (firstMatchIndex(text, terms.filter(term => term.trim())) >= 0) {
        const line = snippetFrom(text, terms, 90);
        if (line) kept.push({ id: 'matched', value: line });
    }
    return kept;
};

/**
 * The key facts of a photo's words. `terms` are the words the search matched
 * in it (MatchTerms), for the "matched line" of a paper no rule knows.
 */
export const keyFactsOf = (text: string | null | undefined, terms: ReadonlyArray<string> = []): KeyFacts => {
    const flat = flatten(text ?? '');
    if (!flat) return { kind: 'other', facts: [] };
    const pan = panFacts(flat);
    if (pan) return { kind: 'pan', facts: pan.slice(0, MAX_FACTS) };
    const aadhaar = aadhaarFacts(flat);
    if (aadhaar) return { kind: 'aadhaar', facts: aadhaar.slice(0, MAX_FACTS) };
    const ticket = ticketFacts(flat);
    if (ticket) return { kind: 'ticket', facts: ticket.slice(0, MAX_FACTS) };
    const bill = billFacts(flat);
    if (bill) return { kind: 'bill', facts: bill.slice(0, MAX_FACTS) };
    return { kind: 'other', facts: otherFacts(flat, terms).slice(0, MAX_FACTS) };
};

// ─── Copying a hidden number ─────────────────────────────────────────────────

/** Letters OCR gives for digits (as in DataMasking): O for 0, l for 1, S for 5, B for 8 … */
const SLIPS: Record<string, string> = { O: '0', o: '0', D: '0', Q: '0', l: '1', I: '1', i: '1', '|': '1', S: '5', s: '5', B: '8', Z: '2' };
const DIGIT_OR_SLIP = '[0-9OoDQlIi|SsBZ]';

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The real number behind a hidden one, found in a fresh reading of the photo
 * (`fresh`, never stored): "ABCPV****K" in "… Card ABCPV1234K …" gives
 * "ABCPV1234K", "****-****-0123" gives the 12 digits. The shown characters
 * must match and each hidden one must read as a digit, except in a code that
 * starts hidden and ends in letters, like an airline PNR ("****PQ" for
 * "X7K2PQ"), whose hidden part may hold letters too. null when it isn't
 * there, or two different numbers fit.
 */
export const revealNumber = (masked: string, fresh: string): string | null => {
    // In "XXXX XXXX 9012" the X's are the mask; in a PAN they are letters.
    const xIsMask = /^[Xx\d\s-]+$/.test(masked);
    const isHidden = (c: string): boolean => c === '*' || c === '•' || (xIsMask && (c === 'X' || c === 'x'));
    const chars = [...masked.replace(/[\s-]/g, '')];
    if (chars.length < 4 || !chars.some(isHidden)) return null;
    const lettersToo = isHidden(chars[0]) && chars.some(c => !isHidden(c) && /[A-Za-z]/.test(c));
    const hiddenChar = lettersToo ? '[A-Za-z0-9]' : DIGIT_OR_SLIP;
    const pattern = chars.map(c => (isHidden(c) ? `(${hiddenChar})` : `(${escapeRegExp(c)})`)).join('[ -]?');
    const re = new RegExp(`(?<![A-Za-z0-9])${pattern}(?![A-Za-z0-9])`, 'gi');
    const found = new Set<string>();
    for (const m of asciiDigits(fresh).matchAll(re)) {
        const value = chars
            .map((c, i) => {
                if (!isHidden(c)) return c.toUpperCase();
                const read = m[i + 1];
                return lettersToo ? read.toUpperCase() : SLIPS[read] ?? read;
            })
            .join('');
        found.add(value);
    }
    return found.size === 1 ? [...found][0] : null;
};

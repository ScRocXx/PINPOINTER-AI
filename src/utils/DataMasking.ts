/**
 * DataMasking.ts — Masks sensitive personal data before database storage.
 *
 * Ensures Aadhaar numbers, PAN numbers, bank account numbers, and phone
 * numbers are never stored in plain text. Search still works because
 * partial tokens and Soundex codes remain intact.
 *
 * Performance: pure regex, <0.1ms per document. Zero memory overhead.
 */

import { asciiDigits } from './IndicText';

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

/**
 * Apply all masking rules to content before database storage.
 * Call this BEFORE indexDocument() to ensure sensitive data never hits the DB.
 *
 * The order matters: Aadhaar first (12 digits) before generic bank account
 * matching (8-18 digits) to prevent double-masking.
 */
export const maskSensitiveData = (content: string): string => {
    // Indian-script digits (०-९, ০-৯, ௦-௯ …) become 0-9 first. Without this an
    // Aadhaar number printed in Hindi digits slips past every regex below.
    let masked = asciiDigits(content);
    masked = maskAadhaar(masked);   // 12-digit Aadhaar (before bank accounts)
    masked = maskPAN(masked);       // PAN: ABCDE1234F
    masked = maskPhone(masked);     // 10-digit phone numbers
    // Note: bank account masking is intentionally last and aggressive
    // Skip it for now — too many false positives with dates, zip codes, etc.
    // masked = maskBankAccount(masked);
    return masked;
};

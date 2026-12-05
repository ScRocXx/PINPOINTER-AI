/**
 * Mash.ts — keyboard mash ("jjjjjj", "asdfghjkl", "xqzv") is not a word.
 *
 * On a real gallery 11 of 14 nonsense searches found photos through the loose
 * word layers (sound keys, Soundex, misread letters) and CLIP gave "jjjjjj" 28
 * selfies. A mash query keeps exact word matches only: no fuzzy layers, no
 * look-alikes. Abbreviations without vowels (pnr, gst, lpg) are short and
 * still match exactly, so they are not mash.
 */
const ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];

/** True for a Latin "word" nobody types on purpose. */
export const looksLikeMash = (word: string): boolean => {
    const w = word.toLowerCase();
    if (!/^[a-z]+$/.test(w)) return false;
    // One letter over and over: "zz", "jjjjjj" ("aa" is a word in some places; 3+ only when it's a vowel).
    if (/^([a-z])\1+$/.test(w) && (w.length >= 3 || !/[aeiou]/.test(w))) return true;
    // No vowel in 4+ letters: "xqzv", "wpkj" (pnr, gst, lpg are 3).
    if (w.length >= 4 && !/[aeiouy]/.test(w)) return true;
    // A run along a keyboard row: "asdf", "qwerty", "lkjhg".
    return w.length >= 4 && ROWS.some(r => r.includes(w) || [...r].reverse().join('').includes(w));
};

/** True when every word of the query is mash (an empty query is not). */
export const isMashQuery = (words: readonly string[]): boolean => words.length > 0 && words.every(looksLikeMash);

import { isMashQuery, looksLikeMash } from '../Mash';

describe('looksLikeMash', () => {
    it.each(['jjjjjj', 'zz', 'aaaaaaaaaaaa', 'xqzv', 'wpkj', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm', 'lkjhg', 'poiuy', 'asdf'])(
        '%s is keyboard mash',
        w => expect(looksLikeMash(w)).toBe(true),
    );

    it.each(['bill', 'bijli', 'aadhaar', 'pnr', 'gst', 'lpg', 'rx', 'x', 'upi', 'dog', 'kutta', 'giraffe', 'saxophone', 'type', 'river', '0000', '2024', 'बिजली', 'aa'])(
        '%s is a word (or too short to judge)',
        w => expect(looksLikeMash(w)).toBe(false),
    );
});

describe('isMashQuery', () => {
    it('is true only when every word is mash', () => {
        expect(isMashQuery(['xqzv', 'wpkj'])).toBe(true);
        expect(isMashQuery(['jjjjjj'])).toBe(true);
        expect(isMashQuery(['bijli', 'jjjj'])).toBe(false);
        expect(isMashQuery([])).toBe(false);
    });
});

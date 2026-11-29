import { CONCEPTS, clipTextForQuery, conceptsForText, conceptsForWord } from '../ConceptTable';

describe('CONCEPTS', () => {
    it('has unique lowercase a-z ids', () => {
        const ids = CONCEPTS.map(c => c.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const id of ids) expect(id).toMatch(/^[a-z]+$/);
    });
});

describe('conceptsForWord', () => {
    it.each([
        ['बिजली', 'electricity'],
        ['bijli', 'electricity'],
        ['electricity', 'electricity'],
        ['दवाई', 'medicine'],
        ['dawai', 'medicine'],
        ['dawaai', 'medicine'],       // another common spelling
        ['दवाइयाँ', 'medicine'],       // plural, stemmed
        ['ওষুধ', 'medicine'],          // Bengali
        ['மருந்து', 'medicine'],      // Tamil
        ['आधार', 'aadhaar'],
        ['adhar', 'aadhaar'],
        ['रसीद', 'receipt'],
        ['बिल', 'bill'],
        ['invoice', 'bill'],
    ])('%s → %s', (word, id) => {
        expect(conceptsForWord(word)).toContain(id);
    });

    it('returns nothing for unknown words and numbers', () => {
        expect(conceptsForWord('xyzzy')).toEqual([]);
        expect(conceptsForWord('1234')).toEqual([]);
        expect(conceptsForWord('')).toEqual([]);
    });
});

describe('conceptsForText', () => {
    it('collects unique ids across words', () => {
        expect(conceptsForText(['बिजली', 'बिल', 'bill'])).toEqual(['electricity', 'bill']);
    });
});

describe('clipTextForQuery', () => {
    it('turns Hindi words into English phrases', () => {
        expect(clipTextForQuery('बिजली बिल', ['बिजली', 'बिल'])).toBe('electricity bill');
    });

    it('drops Hindi words it does not know (returns null when nothing is left)', () => {
        expect(clipTextForQuery('नमस्ते', ['नमस्ते'])).toBeNull();
    });

    it('turns Hinglish spellings into English', () => {
        expect(clipTextForQuery('dawai', ['dawai'])).toBe('medicine tablets');
    });

    it('passes English and unknown Latin words through as typed', () => {
        expect(clipTextForQuery('invoice', ['invoice'])).toBe('invoice');
        expect(clipTextForQuery('red car', ['red', 'car'])).toBe('red car');
        expect(clipTextForQuery('sunset beach', ['sunset', 'beach'])).toBe('sunset beach');
    });
});

describe('photo subjects in Hindi and Hinglish (bench: "kutta" reached CLIP as-is and found a shrine)', () => {
    it.each([
        ['kutta', 'dog'], ['कुत्ता', 'dog'], ['dog', 'dog'],
        ['billi', 'cat'], ['बिल्ली', 'cat'],
        ['gaay', 'cow'], ['गाय', 'cow'],
        ['chidiya', 'bird'], ['चिड़िया', 'bird'],
        ['nadi', 'river'], ['नदी', 'river'],
        ['pahad', 'mountain'], ['पहाड़', 'mountain'],
        ['dost', 'friends'], ['दोस्त', 'friends'],
        ['mithai', 'sweets'], ['मिठाई', 'sweets'],
    ])('%s means %s', (word, id) => {
        expect(conceptsForWord(word)).toContain(id);
    });

    it('CLIP sees English for them', () => {
        expect(clipTextForQuery('kutta', ['kutta'])).toBe('dog');
        expect(clipTextForQuery('कुत्ता', ['कुत्ता'])).toBe('dog');
        expect(clipTextForQuery('nadi', ['nadi'])).toBe('river');
    });

    it('no new concept swallows a common paper word by sound', () => {
        for (const w of ['bill', 'bills', 'gas', 'date', 'note', 'post', 'nadi', 'paid', 'pahadganj']) {
            const ids = conceptsForWord(w);
            if (w !== 'nadi') expect(ids).not.toEqual(expect.arrayContaining(['cat']));
            expect(ids.filter(id => ['dog', 'cat', 'cow', 'bird', 'friends', 'sweets'].includes(id) && w !== 'nadi')).toEqual([]);
        }
        expect(conceptsForWord('bill')).not.toContain('cat');
    });
});

describe('what CLIP is shown has no doubled words (phone bench: "electricity bill bill")', () => {
    it('drops a word the concept phrase already says', () => {
        expect(clipTextForQuery('bijli bill', ['bijli', 'bill'])).toBe('electricity bill');
        expect(clipTextForQuery('bijli bill', ['bijli', 'bill'])).not.toMatch(/bill bill/);
    });
});

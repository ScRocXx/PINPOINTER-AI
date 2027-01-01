import { cleanTranscript } from '../SpeechTranscript';

describe('cleanTranscript', () => {
    it('drops tags for sounds that are not speech', () => {
        expect(cleanTranscript('[music]')).toBe('');
        expect(cleanTranscript('[BLANK_AUDIO]')).toBe('');
        expect(cleanTranscript(' (applause) ')).toBe('');
        expect(cleanTranscript('♪♪')).toBe('');
        expect(cleanTranscript('[ Silence ] (wind blowing)')).toBe('');
    });

    it('keeps the words around a tag', () => {
        expect(cleanTranscript('[music] electricity bill')).toBe('electricity bill');
        expect(cleanTranscript('aadhaar (coughs) card')).toBe('aadhaar card');
    });

    it('drops the marks a sentence ends with', () => {
        expect(cleanTranscript('Electricity bill.')).toBe('Electricity bill');
        expect(cleanTranscript('Where is my PAN card?')).toBe('Where is my PAN card');
        expect(cleanTranscript('Show me the photos from... ')).toBe('Show me the photos from');
        expect(cleanTranscript('Passport … !')).toBe('Passport');
        expect(cleanTranscript('बिजली का बिल।')).toBe('बिजली का बिल');
        expect(cleanTranscript('...')).toBe('');
    });

    it('keeps the marks inside, where they are part of the words', () => {
        expect(cleanTranscript('Dr. Sharma, Rs. 1,500.50.')).toBe('Dr. Sharma, Rs. 1,500.50');
        expect(cleanTranscript("Papa's bill. June 15th, 2026.")).toBe("Papa's bill. June 15th, 2026");
    });

    it('leaves plain speech alone, Hindi included', () => {
        expect(cleanTranscript('  bijli bill  ')).toBe('bijli bill');
        expect(cleanTranscript('आधार कार्ड')).toBe('आधार कार्ड');
    });
});

import { cleanTranscript } from '../SpeechTranscript';

describe('cleanTranscript', () => {
    it('drops Whisper tags for sounds that are not speech', () => {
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

    it('leaves plain speech alone, Hindi included', () => {
        expect(cleanTranscript('  bijli bill  ')).toBe('bijli bill');
        expect(cleanTranscript('आधार कार्ड')).toBe('आधार कार्ड');
    });
});

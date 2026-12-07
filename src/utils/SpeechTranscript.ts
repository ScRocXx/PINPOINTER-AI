/**
 * SpeechTranscript.ts — what a recognizer heard, minus what isn't speech.
 *
 * Whisper writes sounds it can't turn into words as tags: "[music]",
 * "[BLANK_AUDIO]", "(applause)", "♪". On the phone a quiet room with a fan
 * came back as "[music]" and the app searched for it. Tags go; if nothing is
 * left, there is nothing to search.
 */
export const cleanTranscript = (text: string): string =>
    text
        .replace(/\[[^\]]*\]|\([^)]*\)|[♪♫]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

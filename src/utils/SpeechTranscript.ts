/**
 * SpeechTranscript.ts — what a recognizer heard, as words to search for.
 *
 * - Sounds that aren't words can come as tags: "[music]", "(applause)", "♪".
 *   On the phone a quiet room with a fan came back as "[music]" (Whisper) and
 *   the app searched for it. Tags go; if nothing is left, there is nothing to
 *   search.
 * - TinyASR writes sentences: "Electricity bill.", or "Electricity..." when the
 *   person stopped half way. Search ignores the marks at the end, but in the
 *   search bar they look like something the person should have said. Marks
 *   inside stay ("Rs. 500", "3.5").
 */
export const cleanTranscript = (text: string): string =>
    text
        .replace(/\[[^\]]*\]|\([^)]*\)|[♪♫]/g, ' ')
        .replace(/\s+/g, ' ')
        .replace(/[ .…,;:!?।]+$/, '')
        .trim();

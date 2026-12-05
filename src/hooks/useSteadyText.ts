import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { TextInput } from 'react-native';

/**
 * Keeps a text field's letters steady while someone types fast.
 *
 * A controlled `<TextInput value={...}>` sends every letter back to Android
 * after JS has re-rendered. On a slow phone that echo can arrive after newer
 * letters were typed and overwrite them, so letters go missing (React
 * Native's new architecture, Android). Here the field is uncontrolled: what
 * the person types stays on the phone's side, and JS only pushes text when
 * the value changes from outside (voice, a past search, clear).
 *
 * Use: `<TextInput ref={inputRef} key={inputKey} defaultValue={defaultValue}
 * onChangeText={handleChangeText} />`, and read `text` for what the field
 * shows now.
 */
export function useSteadyText(value: string, onChangeText?: (text: string) => void) {
  const inputRef = useRef<TextInput | null>(null);
  // What the field shows now, as far as JS knows.
  const [text, setText] = useState(value);
  // Seed for a fresh field when the value changes from outside.
  const [seed, setSeed] = useState({ key: 0, value });
  const shownRef = useRef(value);
  const refocusRef = useRef(false);

  const handleChangeText = useCallback(
    (next: string) => {
      shownRef.current = next;
      setText(next);
      onChangeText?.(next);
    },
    [onChangeText],
  );

  // Text set from outside. Typing never lands here: the field's own change
  // has already set shownRef, so the echoed value matches it.
  useLayoutEffect(() => {
    if (value === shownRef.current) return;
    shownRef.current = value;
    setText(value);
    const input = inputRef.current;
    if (value === '' && typeof input?.clear === 'function') {
      input.clear(); // keeps the keyboard up
      return;
    }
    refocusRef.current = typeof input?.isFocused === 'function' && input.isFocused();
    setSeed(s => ({ key: s.key + 1, value }));
  }, [value]);

  // A fresh field after an outside change: keep the keyboard where it was.
  useLayoutEffect(() => {
    if (!refocusRef.current) return;
    refocusRef.current = false;
    inputRef.current?.focus?.();
  }, [seed.key]);

  /** Clear the field now (no wait for the parent), and tell the parent. */
  const clear = useCallback(() => {
    inputRef.current?.clear?.();
    handleChangeText('');
  }, [handleChangeText]);

  return { inputRef, inputKey: seed.key, defaultValue: seed.value, text, handleChangeText, clear };
}

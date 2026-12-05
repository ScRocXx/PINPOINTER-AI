import React, { useState } from 'react';
import { TextInput } from 'react-native';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react-native';
import { useSteadyText } from '../useSteadyText';

/** A parent that keeps the text in its own state, like the search screen. */
function Field({ start = '', onText }: { start?: string; onText?: (s: string) => void }) {
  const [text, setText] = useState(start);
  const steady = useSteadyText(text, setText);
  onText?.(steady.text);
  return (
    <>
      <TextInput
        ref={steady.inputRef}
        key={steady.inputKey}
        defaultValue={steady.defaultValue}
        onChangeText={steady.handleChangeText}
        testID="field"
      />
      <TextInput testID="outside" onChangeText={setText} />
    </>
  );
}

describe('useSteadyText', () => {
  it('never sends typed letters back to the field', async () => {
    await render(<Field start="bi" />);
    const first = screen.getByTestId('field');
    for (const s of ['bij', 'bijl', 'bijli']) await fireEvent.changeText(screen.getByTestId('field'), s);
    // Same field, same seed: nothing was pushed back while typing.
    expect(screen.getByTestId('field')).toBe(first);
    expect(screen.getByTestId('field').props.defaultValue).toBe('bi');
    expect(screen.getByTestId('field').props.value).toBeUndefined();
  });

  it('shows text set from outside (voice, a past search) in a fresh field', async () => {
    const seen: string[] = [];
    await render(<Field onText={s => seen.push(s)} />);
    await fireEvent.changeText(screen.getByTestId('outside'), 'aadhaar card');
    expect(screen.getByTestId('field').props.defaultValue).toBe('aadhaar card');
    expect(seen[seen.length - 1]).toBe('aadhaar card');
  });

  it('clears the field at once and tells the parent', async () => {
    const onChange = jest.fn();
    const { result } = await renderHook(() => useSteadyText('bill', onChange));
    const clear = jest.fn();
    result.current.inputRef.current = { clear } as unknown as TextInput;
    await act(async () => result.current.clear());
    expect(clear).toHaveBeenCalled();
    expect(onChange).toHaveBeenCalledWith('');
    expect(result.current.text).toBe('');
  });

  it('clears an outside "" without a new field, so the keyboard stays', async () => {
    const clear = jest.fn();
    const { result, rerender } = await renderHook(({ v }: { v: string }) => useSteadyText(v), {
      initialProps: { v: 'bill' },
    });
    result.current.inputRef.current = { clear } as unknown as TextInput;
    const key = result.current.inputKey;
    await rerender({ v: '' });
    expect(clear).toHaveBeenCalled();
    expect(result.current.inputKey).toBe(key);
    expect(result.current.text).toBe('');
  });

  it('keeps focus when a new value replaces the field', async () => {
    const focus = jest.fn();
    const { result, rerender } = await renderHook(({ v }: { v: string }) => useSteadyText(v), {
      initialProps: { v: '' },
    });
    result.current.inputRef.current = { isFocused: () => true, focus } as unknown as TextInput;
    await rerender({ v: 'passport' });
    expect(result.current.defaultValue).toBe('passport');
    expect(focus).toHaveBeenCalled();
  });
});

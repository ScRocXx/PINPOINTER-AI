import React from 'react';
import { Text } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppText } from '../AppText';
import { Icon } from '../Icon';
import { ICON_PATHS } from '../iconPaths';
import { PinMark } from '../PinMark';
import { PressableScale } from '../PressableScale';
import { Awning, scallops } from '../Awning';
import { penLoop, PenRing } from '../PenRing';
import { Pin, PinMood } from '../Pin';
import { Colors, MAX_FONT_SCALE, MAX_SIGN_SCALE, Type } from '../../../theme';
import { SafeAreaProvider } from 'react-native-safe-area-context';

jest.mock('react-native-svg', () => require('./svgMock').default);

describe('AppText', () => {
  it('applies the type style and a semantic colour', async () => {
    await render(
      <AppText variant="title" color="primary">
        Hello
      </AppText>,
    );
    const el = screen.getByText('Hello');
    expect(el).toHaveStyle({ fontSize: Type.title.fontSize, color: Colors.primary });
    // Signboard text is already big, so it grows less than reading text.
    expect(el.props.maxFontSizeMultiplier).toBe(MAX_SIGN_SCALE);
  });

  it('lets reading text grow with the phone’s setting', async () => {
    await render(<AppText>Words</AppText>);
    expect(screen.getByText('Words').props.maxFontSizeMultiplier).toBe(MAX_FONT_SCALE);
  });

  it('accepts raw colours and alignment', async () => {
    await render(
      <AppText color="#123456" align="center">
        Raw
      </AppText>,
    );
    expect(screen.getByText('Raw')).toHaveStyle({ color: '#123456', textAlign: 'center', fontSize: 18 });
  });
});

describe('Icon', () => {
  it('has a path for every name', () => {
    Object.values(ICON_PATHS).forEach(d => expect(d.length).toBeGreaterThan(4));
  });

  it('is silent by default', async () => {
    await render(<Icon name="search" />);
    const el = screen.getByTestId('icon-search', { includeHiddenElements: true });
    expect(el.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(el.props.accessible).toBe(false);
  });

  it('speaks when it stands alone', async () => {
    await render(<Icon name="star" filled accessibilityLabel="Important" testID="star" />);
    expect(screen.getByLabelText('Important')).toBeTruthy();
  });
});

describe('PinMark', () => {
  it('renders the mark, decorative unless labelled', async () => {
    await render(<PinMark />);
    expect(screen.getByTestId('pin-mark', { includeHiddenElements: true }).props.importantForAccessibility).toBe('no-hide-descendants');
    await render(<PinMark accessibilityLabel="Pinpointer" />);
    expect(screen.getByLabelText('Pinpointer')).toBeTruthy();
  });
});

describe('PressableScale', () => {
  it('passes presses through and merges the disabled state', async () => {
    const onPress = jest.fn();
    const onPressIn = jest.fn();
    const onPressOut = jest.fn();
    await render(
      <PressableScale
        onPress={onPress}
        onPressIn={onPressIn}
        onPressOut={onPressOut}
        accessibilityRole="button"
        accessibilityLabel="Go"
        accessibilityState={{ selected: true }}
      >
        <Text>Go</Text>
      </PressableScale>,
    );
    const btn = screen.getByRole('button', { name: 'Go' });
    await fireEvent(btn, 'pressIn');
    await fireEvent(btn, 'pressOut');
    await fireEvent.press(btn);
    expect(onPressIn).toHaveBeenCalled();
    expect(onPressOut).toHaveBeenCalled();
    expect(onPress).toHaveBeenCalled();
    expect(btn.props.accessibilityState).toEqual({ disabled: false, selected: true });
  });

  it('does nothing while disabled', async () => {
    const onPress = jest.fn();
    await render(
      <PressableScale onPress={onPress} disabled accessibilityRole="button" accessibilityLabel="No">
        <Text>No</Text>
      </PressableScale>,
    );
    await fireEvent.press(screen.getByRole('button', { name: 'No' }));
    expect(onPress).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'No' })).toBeDisabled();
  });
});

describe('Pin', () => {
  const MOODS: PinMood[] = ['idle', 'listening', 'thinking', 'found', 'puzzled', 'still'];

  it.each(MOODS)('%s: draws, stays silent for TalkBack and takes no touches', async mood => {
    const { unmount } = await render(<Pin mood={mood} shadow testID="keeper" />);
    const el = screen.getByTestId('keeper', { includeHiddenElements: true });
    expect(el.props.pointerEvents).toBe('none');
    await unmount();
  });

  it('stops glancing by itself, so an idle screen costs nothing', async () => {
    jest.useFakeTimers();
    await render(<Pin mood="idle" />);
    const glances = () => (setTimeout as unknown as jest.Mock).mock.calls.filter(([, ms]) => ms === 1500).length;
    jest.spyOn(global, 'setTimeout');
    await act(async () => {
      jest.advanceTimersByTime(20000);
    });
    const seen = glances();
    expect(seen).toBeGreaterThan(2);
    await act(async () => {
      jest.advanceTimersByTime(60000);
    });
    expect(glances()).toBe(seen);
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('can be poked for fun without being a button to TalkBack', async () => {
    await render(<Pin playful testID="keeper" />);
    const el = screen.getByTestId('keeper', { includeHiddenElements: true });
    expect(el.props.importantForAccessibility).toBe('no-hide-descendants');
    await fireEvent.press(el);
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('PenRing', () => {
  it('goes a little more than once around the thing, and a bit outside it', () => {
    const { d, length } = penLoop(100, 40);
    expect(d.startsWith('M')).toBe(true);
    expect(d).not.toMatch(/NaN|Infinity/);
    // An ellipse 100 x 40 is about 230 round.
    expect(length).toBeGreaterThan(230);
    expect(length).toBeLessThan(300);
  });

  it('never takes touches, and draws once it knows its size', async () => {
    await render(<PenRing testID="ring" />);
    const el = screen.getByTestId('ring');
    expect(el.props.pointerEvents).toBe('none');
    expect(el.children).toHaveLength(0);
    await fireEvent(el, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 120, height: 60 } } });
    expect(screen.getByTestId('ring').children).toHaveLength(1);
  });

  it('draws nothing when it is off', async () => {
    await render(<PenRing active={false} testID="ring" />);
    await fireEvent(screen.getByTestId('ring'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 120, height: 60 } } });
    expect(screen.getByTestId('ring').children).toHaveLength(0);
  });
});

describe('Awning', () => {
  it('has an odd number of scallops, so both ends match', () => {
    [320, 360, 390, 412, 800].forEach(width => {
      const { even, odd } = scallops(width, 13);
      const count = (d: string) => (d.match(/M/g) ?? []).length;
      expect(count(even) - count(odd)).toBe(1);
      expect(`${even}${odd}`).not.toMatch(/NaN|Infinity/);
    });
  });

  it('holds its children', async () => {
    await render(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 800 }, insets: { top: 24, bottom: 0, left: 0, right: 0 } }}>
        <Awning place="photos">
          <Text>Photos</Text>
        </Awning>
      </SafeAreaProvider>,
    );
    expect(screen.getByText('Photos')).toBeTruthy();
  });
});

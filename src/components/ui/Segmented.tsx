import React, { useEffect, useRef, useState } from 'react';
import { Animated, LayoutChangeEvent, StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { Colors, Radius, Spring, Stroke, Touch } from '../../theme';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { AppText } from './AppText';
import { PressableScale } from './PressableScale';

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  accessibilityLabel?: string;
}

export interface SegmentedProps<T extends string> {
  options: ReadonlyArray<SegmentOption<T>>;
  value: T;
  onChange: (value: T) => void;
  /** Spoken name of the whole control ("Language"). */
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/**
 * Two or three choices side by side (English | हिन्दी) in an ink outline.
 * The ink block slides to the chosen one.
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  accessibilityLabel,
  style,
  testID = 'segmented',
}: SegmentedProps<T>): React.ReactElement {
  const reduceMotion = useReducedMotion();
  const index = Math.max(0, options.findIndex(o => o.value === value));
  const [width, setWidth] = useState(0);
  const at = useRef(new Animated.Value(index)).current;
  const segment = width / options.length;

  useEffect(() => {
    if (reduceMotion) {
      at.setValue(index);
      return;
    }
    const anim = Animated.spring(at, { toValue: index, ...Spring.gentle, useNativeDriver: true });
    anim.start();
    return () => anim.stop();
  }, [at, index, reduceMotion]);

  return (
    <View style={[styles.frame, style]} accessibilityRole="radiogroup" accessibilityLabel={accessibilityLabel} testID={testID}>
      <View style={styles.track} onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}>
        {width > 0 ? (
          <Animated.View
            pointerEvents="none"
            style={[styles.thumb, { width: segment, transform: [{ translateX: Animated.multiply(at, segment) }] }]}
          />
        ) : null}
        {options.map(opt => {
          const selected = opt.value === value;
          return (
            <PressableScale
              key={opt.value}
              onPress={() => {
                if (!selected) {
                  onChange(opt.value);
                }
              }}
              accessibilityRole="radio"
              accessibilityLabel={opt.accessibilityLabel ?? opt.label}
              accessibilityState={{ selected, checked: selected }}
              // Until the width is known, the chosen one paints itself.
              style={[styles.segment, selected && width === 0 ? styles.selected : null]}
              testID={`${testID}-${opt.value}`}
            >
              <AppText variant="bodyStrong" color={selected ? 'onPrimary' : 'text'} numberOfLines={1}>
                {opt.label}
              </AppText>
            </PressableScale>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    borderRadius: Radius.md,
    borderWidth: Stroke.ink,
    borderColor: Colors.outline,
    backgroundColor: Colors.surface,
    overflow: 'hidden',
  },
  track: { flexDirection: 'row' },
  thumb: { position: 'absolute', top: 0, bottom: 0, left: 0, backgroundColor: Colors.primary },
  segment: { flex: 1, minHeight: Touch.min + 2, alignItems: 'center', justifyContent: 'center' },
  selected: { backgroundColor: Colors.primary },
});

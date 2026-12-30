import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, LayoutChangeEvent, StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Colors, Duration, Ease } from '../../theme';
import { useReducedMotion } from '../../hooks/useReducedMotion';

const AnimatedPath = Animated.createAnimatedComponent(Path);

/** Room around the loop for the line's own width and its wobble. */
const BLEED = 8;
const POINTS = 36;
/** A little more than once around, so the ends cross like a real pen loop. */
const SWEEP = Math.PI * 2 * 1.09;
const START = -Math.PI * 0.72;

/**
 * A hand-drawn loop around a `width` x `height` box, and how long the line
 * is. It starts at the upper left, drifts outwards as it goes round and
 * crosses its own start, like someone circling a word on paper.
 */
export const penLoop = (width: number, height: number): { d: string; length: number } => {
  const rx = width / 2;
  const ry = height / 2;
  let d = '';
  let length = 0;
  let px = 0;
  let py = 0;
  for (let i = 0; i <= POINTS; i++) {
    const f = i / POINTS;
    const angle = START + SWEEP * f;
    // Starts slightly inside, ends slightly outside.
    const drift = (f - 0.45) * 5;
    const x = BLEED + rx + Math.cos(angle) * (rx + drift);
    const y = BLEED + ry + Math.sin(angle) * (ry + drift * 0.8) + Math.sin(angle * 2) * 1.2;
    if (i === 0) {
      d = `M${x.toFixed(1)} ${y.toFixed(1)}`;
    } else {
      // Through the midpoints, so the loop is smooth with few points.
      d += `Q${px.toFixed(1)} ${py.toFixed(1)} ${((px + x) / 2).toFixed(1)} ${((py + y) / 2).toFixed(1)}`;
      length += Math.hypot(x - px, y - py);
    }
    px = x;
    py = y;
  }
  return { d, length: Math.ceil(length) + 2 };
};

export interface PenRingProps {
  /** Draws when true; gone when false. */
  active?: boolean;
  /** Space between the ring and the thing it circles. Default 6. */
  inset?: number;
  /** Extra space at the sides, for circling words. Defaults to `inset`. */
  insetX?: number;
  thickness?: number;
  color?: string;
  /** Wait before drawing (ms), e.g. until a row has risen into place. */
  delay?: number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/**
 * Pinpointer's "found it": a red pen circles the thing, the way anyone marks
 * a bill or a newspaper. Lay it over the target; it fills its parent plus
 * `inset`. It draws once (about half a second) and stays. The line can't use
 * the native driver, so put it on one or two things at a time, not a list.
 */
export const PenRing: React.FC<PenRingProps> = ({
  active = true,
  inset = 6,
  insetX = inset,
  thickness = 3.5,
  color = Colors.find,
  delay = 0,
  style,
  testID = 'pen-ring',
}) => {
  const reduceMotion = useReducedMotion();
  const [box, setBox] = useState({ width: 0, height: 0 });
  const drawn = useRef(new Animated.Value(0)).current;
  const ready = box.width > 0 && box.height > 0;
  const loop = useMemo(
    () => (ready ? penLoop(box.width - BLEED * 2, box.height - BLEED * 2) : null),
    [box.height, box.width, ready],
  );

  useEffect(() => {
    if (!active || !ready) {
      drawn.setValue(0);
      return;
    }
    if (reduceMotion) {
      drawn.setValue(1);
      return;
    }
    drawn.setValue(0);
    const anim = Animated.timing(drawn, {
      toValue: 1,
      duration: Duration.pen,
      delay,
      easing: Ease.pen,
      useNativeDriver: false,
    });
    anim.start();
    return () => anim.stop();
  }, [active, delay, drawn, ready, reduceMotion]);

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setBox(prev => (Math.abs(prev.width - width) < 1 && Math.abs(prev.height - height) < 1 ? prev : { width, height }));
  };

  return (
    <View
      pointerEvents="none"
      onLayout={onLayout}
      testID={testID}
      style={[
        StyleSheet.absoluteFill,
        { top: -inset - BLEED, bottom: -inset - BLEED, left: -insetX - BLEED, right: -insetX - BLEED },
        style,
      ]}
    >
      {loop && active ? (
        <Svg width={box.width} height={box.height}>
          <AnimatedPath
            d={loop.d}
            fill="none"
            stroke={color}
            strokeWidth={thickness}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={[loop.length, loop.length]}
            strokeDashoffset={drawn.interpolate({ inputRange: [0, 1], outputRange: [loop.length, 0] })}
          />
        </Svg>
      ) : null}
    </View>
  );
};

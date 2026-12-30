import React, { useEffect, useRef, useState } from 'react';
import { Animated, LayoutChangeEvent, StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { Colors, Duration, Ease, Radius } from '../../theme';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { Pin } from './Pin';

/** Keep a fraction between 0 and 1 (NaN and Infinity become 0). */
export const clampProgress = (value: number): number =>
  Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;

export interface ProgressBarProps {
  /** 0 to 1. Leave undefined while the total isn't known yet. */
  value?: number;
  height?: number;
  /** The pin walks along the bar: `thinking` while working, `still` when paused. */
  rider?: 'thinking' | 'still';
  /** Spoken name, e.g. "Photos ready". TalkBack reads the percent too. */
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

const RIDER = 38;
const RIDER_WIDTH = (RIDER * 64) / 84;

/**
 * A red line that fills from the left, with the pin riding its tip if asked.
 * Both move on the native driver, so they stay smooth while indexing keeps
 * the JS thread busy.
 */
export const ProgressBar: React.FC<ProgressBarProps> = ({
  value,
  height = 12,
  rider,
  accessibilityLabel,
  style,
  testID = 'progress-bar',
}) => {
  const reduceMotion = useReducedMotion();
  const indeterminate = value === undefined;
  const target = indeterminate ? 0.3 : clampProgress(value);
  const progress = useRef(new Animated.Value(target)).current;
  const [width, setWidth] = useState(0);

  useEffect(() => {
    if (reduceMotion) {
      progress.setValue(target);
      return;
    }
    const anim = Animated.timing(progress, {
      toValue: target,
      duration: Duration.slow,
      easing: Ease.standard,
      useNativeDriver: true,
    });
    anim.start();
    return () => anim.stop();
  }, [progress, reduceMotion, target]);

  const percent = Math.round(target * 100);
  return (
    <View
      style={[rider ? styles.withRider : null, style]}
      testID={testID}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={indeterminate ? undefined : { min: 0, max: 100, now: percent }}
      onLayout={rider ? (e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width) : undefined}
    >
      <View style={[styles.track, { height, borderRadius: height / 2 }]}>
        <Animated.View
          testID={`${testID}-fill`}
          style={[
            StyleSheet.absoluteFill,
            styles.fill,
            { borderRadius: height / 2, transform: [{ scaleX: progress }] },
          ]}
        />
      </View>
      {rider && width > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.rider,
            { bottom: height / 2 },
            {
              transform: [
                { translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [-RIDER_WIDTH * 0.2, width - RIDER_WIDTH * 0.8] }) },
              ],
            },
          ]}
        >
          <Pin size={RIDER} mood={rider} />
        </Animated.View>
      ) : null}
    </View>
  );
};

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

export interface ProgressRingProps {
  /** 0 to 1. */
  value: number;
  size?: number;
  thickness?: number;
  /** The unfilled part. Default paper grey; white on paint. */
  trackColor?: string;
  /** What sits in the middle (a count, a tick). */
  children?: React.ReactNode;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/** A red ring that fills clockwise from the top (first run "Getting ready"). */
export const ProgressRing: React.FC<ProgressRingProps> = ({
  value,
  size = 168,
  thickness = 14,
  trackColor = Colors.sunken,
  children,
  accessibilityLabel,
  style,
  testID = 'progress-ring',
}) => {
  const reduceMotion = useReducedMotion();
  const target = clampProgress(value);
  const progress = useRef(new Animated.Value(target)).current;
  const r = (size - thickness) / 2;
  const circumference = 2 * Math.PI * r;

  useEffect(() => {
    if (reduceMotion) {
      progress.setValue(target);
      return;
    }
    // SVG props can't use the native driver; the ring moves rarely, so it's fine.
    const anim = Animated.timing(progress, {
      toValue: target,
      duration: Duration.slow,
      easing: Ease.standard,
      useNativeDriver: false,
    });
    anim.start();
    return () => anim.stop();
  }, [progress, reduceMotion, target]);

  const dashOffset = progress.interpolate({ inputRange: [0, 1], outputRange: [circumference, 0] });

  return (
    <View
      style={[{ width: size, height: size }, styles.ring, style]}
      testID={testID}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(target * 100) }}
    >
      <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={trackColor} strokeWidth={thickness} fill="none" />
        <AnimatedCircle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={Colors.find}
          strokeWidth={thickness}
          strokeLinecap="round"
          fill="none"
          strokeDasharray={`${circumference} ${circumference}`}
          strokeDashoffset={dashOffset}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </Svg>
      {children}
    </View>
  );
};

const styles = StyleSheet.create({
  withRider: { paddingTop: RIDER - 4 },
  track: { backgroundColor: Colors.line, overflow: 'hidden', borderRadius: Radius.pill },
  fill: { backgroundColor: Colors.find, transformOrigin: 'left' },
  rider: { position: 'absolute', left: 0 },
  ring: { alignItems: 'center', justifyContent: 'center' },
});

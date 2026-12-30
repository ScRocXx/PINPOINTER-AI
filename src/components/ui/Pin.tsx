import React, { useCallback, useEffect, useRef } from 'react';
import { Animated, Easing, Pressable, StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Colors, Ease, Spring } from '../../theme';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { useScreenFocus } from '../../hooks/useScreenFocus';

/** The pin's outline, in a 64 x 84 box; the tip is at (32, 82). */
export const PIN_BODY =
  'M32 2C16.5 2 4 14.5 4 30c0 19.5 21 39 25.6 50.2a2.6 2.6 0 0 0 4.8 0C39 69 60 49.5 60 30 60 14.5 47.5 2 32 2z';
/** The side away from the light, one flat shade darker. */
export const PIN_SHADE = 'M44 5C53.5 9.7 60 19 60 30c0 19.5-21 39-25.6 50.2-.5 1-1.4 1.6-2.4 1.6C35 68 52 50 52 30c0-10-3-19-8-25z';
export const PIN_BOX = { width: 64, height: 84 } as const;
/** The eye: centre and radius in the same box. */
export const PIN_EYE = { x: 32, y: 30, r: 17.5 } as const;
const PUPIL = 8.6;

export type PinMood =
  /** Looks around and blinks for a few seconds, then rests. */
  | 'idle'
  /** Leans in; the pupil grows with the voice (`level`). */
  | 'listening'
  /** The eye reads along a line, over and over, while work runs. */
  | 'thinking'
  /** Drops in from above and lands: found it. */
  | 'found'
  /** Head tilted, one lid half down: couldn't find it. */
  | 'puzzled'
  /** Eye open, nothing moves (small sizes, lists). */
  | 'still';

export interface PinProps {
  /** Height in dp; the width follows. Default 84. */
  size?: number;
  mood?: PinMood;
  /** Microphone level, 0 to 1, for `listening`. */
  level?: Animated.Value;
  /** Wait before landing (ms), for `found`. */
  delay?: number;
  /** Hops when tapped. Only a bit of fun, so TalkBack never sees it. */
  playful?: boolean;
  /** Drop shadow under the tip, when it stands on something. */
  shadow?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/** Where the eye goes while idle: down at the search field first, then around. */
const GLANCES: ReadonlyArray<readonly [number, number]> = [
  [0, 1],
  [0, 0],
  [-1, 0.3],
  [0.9, -0.2],
  [0, 0],
  [0.5, 0.9],
  [0, 0],
];
const GLANCE_MS = 1500;

/** Resting pose of each mood: look x/y (-1..1), eyelid (0 open..1 shut), tilt (degrees). */
const POSE: Record<PinMood, { x: number; y: number; lid: number; tilt: number }> = {
  idle: { x: 0, y: 0, lid: 0, tilt: 0 },
  listening: { x: 0, y: -0.15, lid: 0, tilt: 7 },
  thinking: { x: 0, y: 0.35, lid: 0, tilt: 0 },
  found: { x: 0, y: 0.7, lid: 0, tilt: 0 },
  puzzled: { x: 0.65, y: -0.6, lid: 0.36, tilt: -13 },
  still: { x: 0, y: 0, lid: 0, tilt: 0 },
};

/**
 * Pinpointer's keeper: a red pin whose hole is an eye. It looks at what
 * you're about to do, listens when you talk, reads while it searches, and
 * lands on what it found. Two flat shapes and two moving views, all on the
 * native driver, so it costs next to nothing on a slow phone.
 */
export const Pin: React.FC<PinProps> = ({
  size = 84,
  mood = 'still',
  level,
  delay = 0,
  playful = false,
  shadow = false,
  style,
  testID = 'pin',
}) => {
  const reduceMotion = useReducedMotion();
  const focused = useScreenFocus();
  const s = size / PIN_BOX.height;

  const pose = POSE[mood];
  const x = useRef(new Animated.Value(pose.x)).current;
  const y = useRef(new Animated.Value(pose.y)).current;
  const lid = useRef(new Animated.Value(pose.lid)).current;
  const tilt = useRef(new Animated.Value(pose.tilt)).current;
  /** 0 = standing, 1 = one body-height up in the air. */
  const air = useRef(new Animated.Value(0)).current;
  /** 0 = tall, 1 = squashed from landing. */
  const squash = useRef(new Animated.Value(0)).current;

  const land = useCallback(
    (from: number, wait = 0) => {
      air.setValue(from);
      squash.setValue(0);
      return Animated.sequence([
        Animated.delay(wait),
        Animated.timing(air, { toValue: 0, duration: 260, easing: Easing.in(Easing.quad), useNativeDriver: true }),
        Animated.timing(squash, { toValue: 1, duration: 70, easing: Ease.linear, useNativeDriver: true }),
        Animated.spring(squash, { toValue: 0, ...Spring.pop, useNativeDriver: true }),
      ]);
    },
    [air, squash],
  );

  useEffect(() => {
    const rest = POSE[mood];
    if (reduceMotion || !focused || mood === 'still') {
      x.setValue(rest.x);
      y.setValue(rest.y);
      lid.setValue(rest.lid);
      tilt.setValue(rest.tilt);
      air.setValue(0);
      squash.setValue(0);
      return;
    }

    const to = (value: Animated.Value, toValue: number, duration = 220) =>
      Animated.timing(value, { toValue, duration, easing: Ease.standard, useNativeDriver: true });
    const settle = Animated.parallel([to(x, rest.x), to(y, rest.y), to(lid, rest.lid), to(tilt, rest.tilt, 320)]);

    if (mood === 'thinking') {
      // Reading: along the line, then a quick flick back to the next one.
      const read = Animated.loop(
        Animated.sequence([
          Animated.timing(x, { toValue: 1, duration: 620, easing: Ease.linear, useNativeDriver: true }),
          Animated.timing(x, { toValue: -1, duration: 170, easing: Ease.standard, useNativeDriver: true }),
        ]),
      );
      to(y, rest.y).start();
      to(tilt, rest.tilt).start();
      to(lid, 0).start();
      x.setValue(-1);
      read.start();
      return () => read.stop();
    }

    if (mood === 'found') {
      y.setValue(rest.y);
      x.setValue(0);
      const drop = land(1.3, delay);
      drop.start();
      return () => drop.stop();
    }

    settle.start();
    if (mood !== 'idle') {
      return () => settle.stop();
    }

    // Idle: a handful of glances and blinks, then rest (saves battery).
    let beat = 0;
    let timer: ReturnType<typeof setTimeout>;
    const next = () => {
      if (beat >= GLANCES.length) {
        return;
      }
      const [gx, gy] = GLANCES[beat];
      Animated.parallel([to(x, gx), to(y, gy)]).start();
      if (beat % 2 === 1) {
        Animated.sequence([to(lid, 1, 80), to(lid, 0, 120)]).start();
      }
      beat += 1;
      timer = setTimeout(next, GLANCE_MS);
    };
    timer = setTimeout(next, 700);
    return () => {
      clearTimeout(timer);
      settle.stop();
    };
  }, [air, delay, focused, land, lid, mood, reduceMotion, squash, tilt, x, y]);

  const poke = useCallback(() => {
    if (reduceMotion) {
      return;
    }
    Animated.sequence([
      Animated.timing(air, { toValue: 0.32, duration: 170, easing: Easing.out(Easing.quad), useNativeDriver: true }),
      land(0.32),
    ]).start();
    Animated.sequence([
      Animated.timing(lid, { toValue: 1, duration: 90, useNativeDriver: true }),
      Animated.delay(120),
      Animated.timing(lid, { toValue: POSE[mood].lid, duration: 130, useNativeDriver: true }),
    ]).start();
  }, [air, land, lid, mood, reduceMotion]);

  const eye = PIN_EYE.r * 2 * s;
  const pupil = PUPIL * 2 * s;
  const reach = (PIN_EYE.r - PUPIL - 2) * s;
  const travel = { inputRange: [-1, 1], outputRange: [-reach, reach] };

  const body = (
    <View
      pointerEvents="none"
      style={{ width: PIN_BOX.width * s, height: size }}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
    >
      {shadow ? (
        <Animated.View
          style={[
            styles.shadow,
            { left: 18 * s, width: 28 * s, height: 7 * s, bottom: -3.5 * s, borderRadius: 14 * s },
            {
              opacity: air.interpolate({ inputRange: [0, 1], outputRange: [0.2, 0.05], extrapolate: 'clamp' }),
              transform: [{ scaleX: air.interpolate({ inputRange: [0, 1], outputRange: [1, 0.5], extrapolate: 'clamp' }) }],
            },
          ]}
        />
      ) : null}
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          styles.body,
          {
            transform: [
              { translateY: air.interpolate({ inputRange: [0, 1], outputRange: [0, -size] }) },
              { rotate: tilt.interpolate({ inputRange: [-90, 90], outputRange: ['-90deg', '90deg'] }) },
              { scaleX: squash.interpolate({ inputRange: [0, 1], outputRange: [1, 1.12] }) },
              { scaleY: squash.interpolate({ inputRange: [0, 1], outputRange: [1, 0.84] }) },
            ],
          },
        ]}
      >
        <Svg width={PIN_BOX.width * s} height={size} viewBox={`0 0 ${PIN_BOX.width} ${PIN_BOX.height}`}>
          <Path d={PIN_BODY} fill={Colors.find} />
          <Path d={PIN_SHADE} fill={Colors.findDeep} />
        </Svg>
        <View
          style={[
            styles.eye,
            { left: (PIN_EYE.x - PIN_EYE.r) * s, top: (PIN_EYE.y - PIN_EYE.r) * s, width: eye, height: eye, borderRadius: eye / 2 },
          ]}
        >
          <Animated.View
            style={[
              styles.pupil,
              { width: pupil, height: pupil, borderRadius: pupil / 2 },
              {
                transform: [
                  { translateX: x.interpolate(travel) },
                  { translateY: y.interpolate(travel) },
                  { scale: level ? level.interpolate({ inputRange: [0, 1], outputRange: [1, 1.45], extrapolate: 'clamp' }) : 1 },
                ],
              },
            ]}
          >
            <View style={[styles.glint, { width: 5 * s, height: 5 * s, borderRadius: 2.5 * s, top: 3 * s, right: 3 * s }]} />
          </Animated.View>
          <Animated.View
            style={[
              StyleSheet.absoluteFill,
              styles.lid,
              { transform: [{ translateY: lid.interpolate({ inputRange: [0, 1], outputRange: [-eye - 1, 0] }) }] },
            ]}
          />
        </View>
      </Animated.View>
    </View>
  );

  if (!playful) {
    return (
      <View style={style} testID={testID} pointerEvents="none">
        {body}
      </View>
    );
  }
  return (
    <Pressable
      onPress={poke}
      style={style}
      testID={testID}
      accessible={false}
      importantForAccessibility="no-hide-descendants"
    >
      {body}
    </Pressable>
  );
};

const styles = StyleSheet.create({
  body: { transformOrigin: 'bottom' },
  shadow: { position: 'absolute', backgroundColor: Colors.text },
  eye: { position: 'absolute', backgroundColor: Colors.surface, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  pupil: { backgroundColor: Colors.text },
  glint: { position: 'absolute', backgroundColor: Colors.surface },
  lid: { backgroundColor: Colors.findDeep },
});

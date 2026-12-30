import React, { useEffect, useMemo, useRef } from 'react';
import { Animated, StyleProp, StyleSheet, useWindowDimensions, View, ViewStyle } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Layout, Paint, PlaceName, Places, Spring } from '../../theme';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { useScreenFocus } from '../../hooks/useScreenFocus';

const SCALLOP_WIDTH = 27;

/** The two sets of scallops (every other one in shade), as SVG paths. */
export const scallops = (width: number, depth: number): { even: string; odd: string } => {
  // An odd number, so both ends match.
  const n = Math.max(1, Math.round(width / SCALLOP_WIDTH / 2) * 2 + 1);
  const w = width / n;
  const drop = depth - w * 0.36;
  const one = (i: number) =>
    `M${(i * w).toFixed(2)} 0h${(w + 0.4).toFixed(2)}v${drop.toFixed(2)}a${(w / 2).toFixed(2)} ${(w * 0.36).toFixed(2)} 0 0 1 ${(-w).toFixed(2)} 0z`;
  const pick = (rest: number) =>
    Array.from({ length: n }, (_, i) => i)
      .filter(i => i % 2 === rest)
      .map(one)
      .join('');
  return { even: pick(0), odd: pick(1) };
};

/** The scalloped edge that hangs from an awning. Decoration only. */
export const ScallopEdge: React.FC<{ paint: Paint; width: number; depth?: number; style?: StyleProp<ViewStyle> }> = ({
  paint,
  width,
  depth = Layout.scallop,
  style,
}) => {
  const paths = useMemo(() => scallops(width, depth), [depth, width]);
  return (
    <View style={style} pointerEvents="none" importantForAccessibility="no-hide-descendants">
      <Svg width={width} height={depth}>
        <Path d={paths.even} fill={paint.bg} />
        <Path d={paths.odd} fill={paint.shade} />
      </Svg>
    </View>
  );
};

/** Paint above the awning, so its bounce never shows a gap. */
const BLEED = 60;

export interface AwningProps {
  /** Which place this is: sets the paint. */
  place: PlaceName;
  children?: React.ReactNode;
  /** Pad for the status bar. Default true. */
  padTop?: boolean;
  /** Drop and settle when the screen comes on show. Default true. */
  drop?: boolean;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  testID?: string;
}

/**
 * The top of every page: a painted shop awning with a scalloped edge that
 * hangs over the page, so what you scroll slides under it. Each place has
 * its own paint. It drops into place when you arrive.
 */
export const Awning: React.FC<AwningProps> = ({
  place,
  children,
  padTop = true,
  drop = true,
  style,
  contentStyle,
  testID = 'awning',
}) => {
  const paint = Places[place];
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const focused = useScreenFocus();
  const reduceMotion = useReducedMotion();
  const y = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!focused || !drop || reduceMotion) {
      y.setValue(0);
      return;
    }
    y.setValue(-22);
    const anim = Animated.spring(y, { toValue: 0, ...Spring.drop, useNativeDriver: true });
    anim.start();
    return () => anim.stop();
  }, [drop, focused, reduceMotion, y]);

  return (
    <View style={[styles.wrap, style]} pointerEvents="box-none" testID={testID}>
      <Animated.View style={{ transform: [{ translateY: y }] }}>
        <View style={[styles.bleed, { backgroundColor: paint.bg }]} />
        <View style={[{ backgroundColor: paint.bg }, padTop ? { paddingTop: insets.top } : null, contentStyle]}>
          {children}
        </View>
        <ScallopEdge paint={paint} width={width} />
      </Animated.View>
    </View>
  );
};

const styles = StyleSheet.create({
  // Over the page; the page starts under the scallops.
  wrap: { zIndex: 2, marginBottom: -Layout.scallop },
  bleed: { position: 'absolute', left: 0, right: 0, top: -BLEED, height: BLEED + 1 },
});

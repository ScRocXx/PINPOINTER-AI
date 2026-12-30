/**
 * The scenes on the first-run awnings. Each plays once, tells one thing and
 * rests: the pin hops along the shelf and circles what it was looking for
 * (welcome), finds the bill among the photos, then a paper in a folder. All
 * drawn from the same boxes and labels as the app, so nothing here is new
 * when people reach Home. Reduce Motion shows the last moment straight away.
 */
import React, { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, useWindowDimensions, View } from 'react-native';
import { PenRing, Pin } from '../../components/ui';
import { BoxArt, Rays } from '../../components/art';
import { Colors, GUTTER, Paints, Spring, Stroke, Tints, TintName } from '../../theme';
import { useReducedMotion } from '../../hooks/useReducedMotion';

/** 0 → 1 with a pop, once, after `delay`; 1 straight away with Reduce Motion. */
const usePop = (delay: number): Animated.Value => {
  const reduceMotion = useReducedMotion();
  const value = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduceMotion) {
      value.setValue(1);
      return;
    }
    const anim = Animated.spring(value, { toValue: 1, delay, ...Spring.pop, useNativeDriver: true });
    anim.start();
    return () => anim.stop();
  }, [delay, reduceMotion, value]);
  return value;
};

/** Fits a fixed-size drawing into the screen (small phones scale it down). */
const Fit: React.FC<{ width: number; height: number; children: React.ReactNode; testID?: string }> = ({
  width,
  height,
  children,
  testID,
}) => {
  const window = useWindowDimensions();
  const room = Math.max(0, (window.width || width) - 2 * GUTTER);
  // The words come first: a third of the screen at most, a fifth on short phones.
  const tall = window.height || 800;
  const scale = Math.min(1, room / width, (tall * (tall < 700 ? 0.2 : 0.32)) / height);
  return (
    <View
      style={[styles.fitBox, { width: width * scale, height: height * scale }]}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      testID={testID}
    >
      <View style={[styles.fitInner, { width, height, transform: [{ scale }] }]}>{children}</View>
    </View>
  );
};

// ─── Welcome ────────────────────────────────────────────────────────────────

const W = 350;
const H = 252;
const BOX = 102;
const GAP = (W - BOX * 3) / 4;
const boxLeft = (i: number) => GAP + i * (BOX + GAP);
const HOP_START = 700;
const HOP_MS = 430;
const HOP_REST = 200;
const FOUND_AT = HOP_START + 2 * (HOP_MS + HOP_REST) + 60;

const MiniBox: React.FC<{ kind: TintName; at: number; card: TintName; found?: boolean }> = ({ kind, at, card, found = false }) => {
  const paint = Tints[kind];
  const pop = usePop(120 + at * 110);
  const rise = usePop(found ? FOUND_AT : 260 + at * 110);
  return (
    <Animated.View
      style={[
        styles.mini,
        { left: boxLeft(at) },
        {
          opacity: pop.interpolate({ inputRange: [0, 0.3], outputRange: [0, 1], extrapolate: 'clamp' }),
          transform: [{ translateY: pop.interpolate({ inputRange: [0, 1], outputRange: [40, 0] }) }],
        },
      ]}
    >
      <View style={[styles.miniBack, { backgroundColor: paint.deep }]} />
      <Animated.View
        style={[
          styles.card,
          {
            transform: [
              { translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [found ? 6 : 40, found ? -44 : 0] }) },
              { rotate: `${at % 2 === 0 ? -5 : 5}deg` },
            ],
          },
        ]}
      >
        <View style={[styles.cardFace, { backgroundColor: Tints[card].bg }]}>
          <BoxArt kind={card} width={58} />
        </View>
        {found ? <PenRing inset={5} thickness={4} delay={FOUND_AT + 260} /> : null}
      </Animated.View>
      <View style={[styles.miniFront, { backgroundColor: paint.bg }]}>
        <View style={StyleSheet.absoluteFill}>
          <Rays kind={kind} />
        </View>
        <BoxArt kind={kind} width={78} />
      </View>
    </Animated.View>
  );
};

/** Step 1: the pin hops along the shelf until it finds the right box. */
export const WelcomeArt: React.FC = () => {
  const reduceMotion = useReducedMotion();
  const hop = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduceMotion) {
      hop.setValue(2);
      return;
    }
    const jump = (toValue: number) =>
      Animated.timing(hop, { toValue, duration: HOP_MS, easing: Easing.inOut(Easing.quad), useNativeDriver: true });
    const anim = Animated.sequence([Animated.delay(HOP_START), jump(1), Animated.delay(HOP_REST), jump(2)]);
    anim.start();
    return () => anim.stop();
  }, [hop, reduceMotion]);

  // Stands on the first two boxes, then beside the last one's photo.
  const x = hop.interpolate({ inputRange: [0, 1, 2], outputRange: [boxLeft(0) + 12, boxLeft(1) + 12, boxLeft(1) + 46] });
  const y = hop.interpolate({ inputRange: [0, 0.5, 1, 1.5, 2], outputRange: [0, -46, 0, -40, 0] });

  return (
    <Fit width={W} height={H} testID="welcome-art">
      <MiniBox kind="medicine" at={0} card="other" />
      <MiniBox kind="bank" at={1} card="other" />
      <MiniBox kind="id" at={2} card="bill" found />
      <View style={styles.board} />
      <Animated.View style={[styles.hopper, { transform: [{ translateX: x }, { translateY: y }] }]}>
        <Pin size={104} mood="idle" shadow playful />
      </Animated.View>
    </Fit>
  );
};

// ─── Photos ─────────────────────────────────────────────────────────────────

const PRINT = 92;
const PRINTS: Array<{ kind: TintName; left: number; top: number; rotate: number }> = [
  { kind: 'family', left: 8, top: 6, rotate: -7 },
  { kind: 'screenshot', left: 116, top: 0, rotate: 4 },
  { kind: 'medicine', left: 224, top: 10, rotate: -3 },
  { kind: 'id', left: 18, top: 104, rotate: 5 },
  { kind: 'bank', left: 232, top: 108, rotate: 7 },
  { kind: 'bill', left: 124, top: 98, rotate: -4 },
];

const Print: React.FC<{ kind: TintName; left: number; top: number; rotate: number; index: number }> = ({ kind, left, top, rotate, index }) => {
  const pop = usePop(120 + index * 80);
  const found = kind === 'bill';
  return (
    <Animated.View
      style={[
        styles.print,
        { left, top },
        {
          opacity: pop.interpolate({ inputRange: [0, 0.3], outputRange: [0, 1], extrapolate: 'clamp' }),
          transform: [
            { scale: pop.interpolate({ inputRange: [0, 1], outputRange: [1.5, 1] }) },
            { rotate: pop.interpolate({ inputRange: [0, 1], outputRange: [`${rotate * 4}deg`, `${rotate}deg`] }) },
          ],
        },
      ]}
    >
      <View style={[styles.printFace, { backgroundColor: Tints[kind].bg }]}>
        <BoxArt kind={kind} width={PRINT - 22} />
      </View>
      {found ? <PenRing inset={7} thickness={4.5} delay={1250} /> : null}
    </Animated.View>
  );
};

/** Step 2: photos fall on the table, and the pin finds the bill among them. */
export const PhotosArt: React.FC = () => (
  <Fit width={324} height={214} testID="photos-art">
    {PRINTS.map((p, i) => (
      <Print key={p.kind} {...p} index={i} />
    ))}
    <Pin size={92} mood="found" delay={820} style={styles.photosPin} />
  </Fit>
);

// ─── Papers ─────────────────────────────────────────────────────────────────

const SHEETS = [
  { left: 34, up: 74, rotate: '-9deg', delay: 260 },
  { left: 158, up: 80, rotate: '8deg', delay: 340 },
  { left: 96, up: 96, rotate: '-1deg', delay: 440 },
];

const Sheet: React.FC<{ left: number; up: number; rotate: string; delay: number; front: boolean }> = ({ left, up, rotate, delay, front }) => {
  const rise = usePop(delay);
  return (
    <Animated.View
      style={[
        styles.sheet,
        { left },
        { transform: [{ translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [70, -up + 74] }) }, { rotate }] },
      ]}
    >
      <View style={[styles.sheetHead, { backgroundColor: front ? Paints.neel.deep : Colors.lineStrong }]} />
      {(['100%', '100%', '72%'] as const).map((w, i) => (
        <View key={i} style={[styles.sheetLine, { width: w }]} />
      ))}
      {front ? <PenRing inset={6} thickness={4.5} delay={1300} style={styles.sheetRing} /> : null}
    </Animated.View>
  );
};

/** Step 3: papers rise out of a folder, and the pin lands on the right one. */
export const PapersArt: React.FC = () => (
  <Fit width={300} height={214} testID="papers-art">
    <View style={styles.folderTab} />
    <View style={styles.folderBack} />
    {SHEETS.map((s, i) => (
      <Sheet key={s.left} {...s} front={i === SHEETS.length - 1} />
    ))}
    <View style={styles.folderFront}>
      <View style={styles.folderLabel} />
    </View>
    <Pin size={92} mood="found" delay={820} style={styles.papersPin} />
  </Fit>
);

const styles = StyleSheet.create({
  fitBox: { alignSelf: 'center', overflow: 'visible' },
  fitInner: { transformOrigin: 'top left' },

  // Welcome
  mini: { position: 'absolute', bottom: 14, width: BOX, height: 152 },
  miniBack: { position: 'absolute', left: 4, right: 4, bottom: 82, height: 18, borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  miniFront: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 90,
    borderRadius: 5,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: { position: 'absolute', bottom: 42, left: 15, padding: 4, backgroundColor: Colors.surface, borderRadius: 3 },
  cardFace: { width: 64, height: 60, alignItems: 'center', justifyContent: 'center' },
  board: {
    position: 'absolute',
    left: -60,
    right: -60,
    bottom: 2,
    height: 12,
    backgroundColor: Colors.surface,
    borderTopWidth: Stroke.ink,
    borderBottomWidth: Stroke.ink,
    borderColor: Colors.outline,
  },
  hopper: { position: 'absolute', left: 0, bottom: 14 + 88 },

  // Photos
  print: { position: 'absolute', width: PRINT, padding: 5, paddingBottom: 12, backgroundColor: Colors.surface, borderRadius: 3 },
  printFace: { height: PRINT - 12, alignItems: 'center', justifyContent: 'center' },
  photosPin: { position: 'absolute', left: 178, top: 32 },

  // Papers
  folderTab: { position: 'absolute', left: 22, top: 88, width: 104, height: 24, borderRadius: 7, backgroundColor: Paints.haldi.shade },
  folderBack: { position: 'absolute', left: 22, right: 22, top: 102, bottom: 0, borderRadius: 7, backgroundColor: Paints.haldi.shade },
  sheet: {
    position: 'absolute',
    top: 28,
    width: 108,
    height: 134,
    padding: 13,
    gap: 9,
    backgroundColor: Colors.surface,
    borderRadius: 3,
    borderWidth: 1,
    borderColor: Colors.line,
  },
  sheetHead: { width: '62%', height: 11, borderRadius: 3 },
  sheetLine: { height: 6, borderRadius: 3, backgroundColor: Colors.line },
  // Round the part of the paper that shows above the folder.
  sheetRing: { bottom: 40 },
  folderFront: {
    position: 'absolute',
    left: 12,
    right: 12,
    top: 126,
    bottom: 0,
    borderRadius: 9,
    backgroundColor: Paints.haldi.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  folderLabel: { width: 96, height: 30, borderRadius: 4, backgroundColor: Colors.surface, borderWidth: Stroke.ink, borderColor: Colors.outline },
  papersPin: { position: 'absolute', left: 172, top: -26 },
});

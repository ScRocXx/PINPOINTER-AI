/**
 * The label drawings on Pinpointer's painted boxes, in the manner of Indian
 * matchbox labels: one plain object, flat colours, sun rays behind. Drawn as
 * vectors (no image files), and each Svg is painted once and then only
 * moved, so they stay cheap on slow phones. Decoration only: the box's name
 * says what it is.
 */
import React from 'react';
import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import Svg, { Circle, G, Path, Rect } from 'react-native-svg';
import { Art, Colors, Paints, Radius, TintName, Tints } from '../../theme';

const INK = Colors.text;
const WHITE = Colors.surface;

/** ₹, drawn with a brush in a 20 x 24 box. */
const RUPEE = 'M3 3h15M3 9h15M4 3c8 0 10 2.6 10 6s-3 6-10 6l10 8';

const IdCard = () => (
  <G transform="rotate(-6 60 46)">
    <Rect x={14} y={14} width={92} height={62} rx={6} fill={WHITE} />
    <Path d="M20 14h80a6 6 0 0 1 6 6v5H14v-5a6 6 0 0 1 6-6z" fill={Art.saffron} />
    <Path d="M14 69h92v1a6 6 0 0 1-6 6H20a6 6 0 0 1-6-6z" fill={Art.leaf} />
    <Rect x={21} y={32} width={27} height={30} rx={2} fill={Paints.neel.bg} />
    <Path d="M23 62c0-8 5-11 11.5-11S46 54 46 62z" fill={Paints.neel.deep} />
    <Circle cx={34.5} cy={44} r={7} fill={Art.skin[1]} />
    <Path d="M27 43c-.5-6 3-9 7.5-9s8 3 7.5 9c-2-3-4-4-7.5-4s-5.5 1-7.5 4z" fill={Art.hair} />
    <Path d="M56 38h40M56 47h28" stroke={INK} strokeWidth={5} strokeLinecap="round" />
    <Path d="M56 58h10M71 58h10M86 58h10" stroke={Paints.tota.deep} strokeWidth={5} strokeLinecap="round" />
  </G>
);

const Bill = () => (
  <G>
    <G transform="rotate(5 46 46)">
      <Path d="M22 6h48v74l-6-6-6 6-6-6-6 6-6-6-6 6-6-6-6 6z" fill={WHITE} />
      <G transform="translate(30 13)">
        <Path d={RUPEE} fill="none" stroke={INK} strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" />
      </G>
      <Path d="M30 47h32M30 55h32M30 63h18" stroke={INK} strokeWidth={4} strokeLinecap="round" />
    </G>
    {/* Bijli bill: the light bulb */}
    <Path d="M92 12v-7M107 19l5-5M77 19l-5-5M113 34h6M71 34h-3" stroke={INK} strokeWidth={3.5} strokeLinecap="round" />
    <Path d="M92 18c-10 0-17 7-17 16 0 7 4 10 7 14 2 3 2 6 2 8h16c0-2 0-5 2-8 3-4 7-7 7-14 0-9-7-16-17-16z" fill={WHITE} stroke={INK} strokeWidth={3} />
    <Path d="M86 38l4 5 4-8 4 6" fill="none" stroke={INK} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
    <Path d="M84 60h16v7a5 5 0 0 1-5 5h-6a5 5 0 0 1-5-5z" fill={INK} />
  </G>
);

const Medicine = () => (
  <G>
    <Rect x={26} y={8} width={30} height={15} rx={3} fill={WHITE} />
    <Path d="M30 23h22v5c6 2 10 6 10 12v36a6 6 0 0 1-6 6H26a6 6 0 0 1-6-6V40c0-6 4-10 10-12z" fill={Paints.neel.deep} />
    <Rect x={20} y={42} width={42} height={28} fill={WHITE} />
    <Path d="M41 47v18M32 56h18" stroke={Paints.tota.shade} strokeWidth={7} />
    <G transform="rotate(-32 88 36)">
      <Path d="M80 24h8v24h-8a12 12 0 0 1 0-24z" fill={Paints.gulabi.shade} />
      <Path d="M88 24h8a12 12 0 0 1 0 24h-8z" fill={WHITE} />
    </G>
    <Circle cx={80} cy={71} r={11} fill={WHITE} />
    <Path d="M73 75l14-8" stroke={Paints.neel.deep} strokeWidth={3} strokeLinecap="round" />
    <Circle cx={103} cy={72} r={9} fill={Paints.haldi.bg} />
  </G>
);

/** A gullak, the clay money pot. */
const Bank = () => (
  <G>
    <Circle cx={60} cy={20} r={16} fill={Paints.haldi.bg} stroke={INK} strokeWidth={3} />
    <G transform="translate(52 10) scale(0.8)">
      <Path d={RUPEE} fill="none" stroke={INK} strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" />
    </G>
    <Path d="M60 26c28 0 46 12 46 30 0 17-17 28-46 28S14 73 14 56c0-18 18-30 46-30z" fill={Art.clay} />
    <Path d="M92 34c9 5 14 12 14 22 0 17-17 28-46 28-6 0-11-.4-16-1.3C72 82 92 72 96 56c2-8 0-16-4-22z" fill={Art.clayDark} />
    <Rect x={42} y={34} width={36} height={6} rx={3} fill={INK} />
    <Path d="M20 60l7-7 7 7 7-7 7 7 7-7 7 7 7-7 7 7 7-7 7 7 7-7" fill="none" stroke={WHITE} strokeWidth={3} strokeLinejoin="round" strokeLinecap="round" />
    <Path d="M28 70h.1M40 73h.1M53 74h.1M66 74h.1M79 73h.1M91 70h.1" stroke={Paints.haldi.bg} strokeWidth={5} strokeLinecap="round" />
  </G>
);

const Screenshot = () => (
  <G>
    <Path d="M20 26V12h14M100 26V12H86M20 66v14h14M100 66v14H86" fill="none" stroke={Paints.nimbu.deep} strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" />
    <G transform="rotate(4 60 46)">
      <Rect x={37} y={4} width={46} height={84} rx={9} fill={INK} />
      <Rect x={42} y={12} width={36} height={66} rx={3} fill={WHITE} />
      <Path d="M46 17h21a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3H52l-6 4z" fill={Paints.gulabi.bg} />
      <Path d="M74 37H54a3 3 0 0 0-3 3v7a3 3 0 0 0 3 3h14l6 4z" fill={Paints.neel.bg} />
      <Rect x={46} y={57} width={22} height={16} rx={2} fill={Paints.haldi.bg} />
      <Path d="M46 73l8-8 5 4 4-3 5 5v2z" fill={Paints.tota.shade} />
    </G>
  </G>
);

const Family = () => (
  <G transform="rotate(3 60 46)">
    <Rect x={10} y={8} width={100} height={76} rx={3} fill={WHITE} />
    <Rect x={16} y={14} width={88} height={56} fill={Paints.neel.bg} />
    {/* Dada */}
    <Path d="M20 70c0-13 7-19 16-19s16 6 16 19z" fill={Paints.kagaz.bg} />
    <Circle cx={36} cy={39} r={11} fill={Art.skin[1]} />
    <Path d="M25 38c-1-9 5-13 11-13s12 4 11 13c-2-5-5-7-11-7s-9 2-11 7z" fill={Art.greyHair} />
    <Path d="M30 45c2-2 4-2 6-1 2-1 4-1 6 1-2 2-10 2-12 0z" fill={Art.greyHair} />
    <Path d="M28 38a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0M37 38a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0" fill="none" stroke={INK} strokeWidth={1.8} />
    {/* Dadi */}
    <Path d="M66 70c-1-10 0-20 3-30 2-10 8-14 15-14s13 4 15 14c3 10 3 20 3 30z" fill={Paints.gulabi.deep} />
    <Circle cx={84} cy={41} r={10} fill={Art.skin[0]} />
    <Path d="M74 39c0-7 4-10 10-10s10 3 10 10c-3-4-6-6-10-7-4 1-7 3-10 7z" fill={Art.greyHair} />
    <Circle cx={84} cy={36.5} r={1.9} fill={Paints.gulabi.bg} />
    <Path d="M80 46c2 2 6 2 8 0M80 41h.1M88 41h.1" fill="none" stroke={INK} strokeWidth={2.2} strokeLinecap="round" />
    {/* The grandchild */}
    <Path d="M46 70c0-9 6-13 14-13s14 4 14 13z" fill={Paints.haldi.bg} />
    <Circle cx={60} cy={51} r={9} fill={Art.skin[2]} />
    <Path d="M51 50c-1-8 4-11 9-11s10 3 9 11c-2-4-5-5-9-5s-7 1-9 5z" fill={Art.hair} />
    <Path d="M56 55c2 3 6 3 8 0z" fill={WHITE} />
  </G>
);

const Tax = () => (
  <G>
    <G transform="rotate(-4 52 46)">
      <Rect x={22} y={6} width={60} height={80} rx={3} fill={WHITE} />
      <Path d="M32 18h40M32 28h40M32 38h26M32 68h18" stroke={INK} strokeWidth={4.5} strokeLinecap="round" />
    </G>
    {/* The office stamp */}
    <G transform="rotate(-14 82 60)" fill="none" stroke={Paints.neel.deep}>
      <Circle cx={82} cy={60} r={21} strokeWidth={4} fill={WHITE} />
      <Circle cx={82} cy={60} r={14} strokeWidth={2} />
      <Path d="M75 60l5 5 9-10" strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" />
    </G>
  </G>
);

const Other = () => (
  <G>
    <Path d="M16 24a4 4 0 0 1 4-4h24l8 9h48a4 4 0 0 1 4 4v8H16z" fill={Paints.neel.deep} />
    <Rect x={26} y={12} width={62} height={50} rx={2} fill={WHITE} transform="rotate(-3 57 37)" />
    <Path d="M36 24h34M36 33h40" stroke={INK} strokeWidth={4} strokeLinecap="round" />
    <Path d="M14 42h92a3 3 0 0 1 3 3.5l-5 33a4 4 0 0 1-4 3.5H20a4 4 0 0 1-4-3.5l-5-33a3 3 0 0 1 3-3.5z" fill={Paints.neel.shade} />
    <Path d="M46 62h28" stroke={INK} strokeWidth={5} strokeLinecap="round" />
  </G>
);

const DRAWINGS: Record<TintName, React.FC> = {
  id: IdCard,
  bill: Bill,
  medicine: Medicine,
  bank: Bank,
  screenshot: Screenshot,
  family: Family,
  tax: Tax,
  other: Other,
};

export interface BoxArtProps {
  kind: TintName;
  /** Width in dp; the height is 0.77 of it. */
  width?: number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/** One label drawing. */
export const BoxArt: React.FC<BoxArtProps> = ({ kind, width = 112, style, testID }) => {
  const Drawing = DRAWINGS[kind];
  return (
    <Svg
      width={width}
      height={(width * 92) / 120}
      viewBox="0 0 120 92"
      style={[styles.above, style]}
      testID={testID ?? `box-art-${kind}`}
      importantForAccessibility="no-hide-descendants"
    >
      <Drawing />
    </Svg>
  );
};

// Above the rays behind it (Android goes by order; the browser preview needs this).
const styles = StyleSheet.create({
  above: { position: 'relative' },
  tile: { borderRadius: Radius.sm, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
});

const RAY_COUNT = 14;

/** Sun rays from (100, 62) out past a 200 x 140 box. */
const RAYS = Array.from({ length: RAY_COUNT }, (_, i) => {
  const at = (k: number) => {
    const a = (k / (RAY_COUNT * 2)) * Math.PI * 2;
    return `${(100 + Math.cos(a) * 190).toFixed(1)} ${(62 + Math.sin(a) * 190).toFixed(1)}`;
  };
  return `M100 62L${at(i * 2)}L${at(i * 2 + 1)}z`;
}).join('');

/** The rays behind a label drawing. Fills its parent. */
export const Rays: React.FC<{ kind: TintName; opacity?: number }> = ({ kind, opacity = 0.42 }) => (
  <Svg
    width="100%"
    height="100%"
    viewBox="0 0 200 140"
    preserveAspectRatio="xMidYMid slice"
    importantForAccessibility="no-hide-descendants"
  >
    <Path d={RAYS} fill={Tints[kind].shade} opacity={opacity} />
  </Svg>
);

/** A 14-point price-sticker star in a 60 x 60 box. */
const BURST = (() => {
  const n = 14;
  const p: string[] = [];
  for (let i = 0; i < n * 2; i++) {
    const r = i % 2 === 0 ? 29.5 : 24.5;
    const a = (i / (n * 2)) * Math.PI * 2;
    p.push(`${(30 + r * Math.cos(a)).toFixed(1)} ${(30 + r * Math.sin(a)).toFixed(1)}`);
  }
  return `M${p.join('L')}z`;
})();

/** The star-shaped price sticker that carries a box's count. */
export const Burst: React.FC<{ size: number; color?: string }> = ({ size, color = WHITE }) => (
  <Svg width={size} height={size} viewBox="0 0 60 60" importantForAccessibility="no-hide-descendants">
    <Path d={BURST} fill={color} stroke={INK} strokeWidth={2} strokeLinejoin="round" />
  </Svg>
);

export interface PaperTileProps {
  kind: TintName;
  size?: number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/** A PDF has no picture of its own: it gets its kind's paint and drawing. */
export const PaperTile: React.FC<PaperTileProps> = ({ kind, size = 104, style, testID }) => (
  <View style={[styles.tile, { width: size, height: size, backgroundColor: Tints[kind].bg }, style]} testID={testID}>
    <BoxArt kind={kind} width={size * 0.8} />
  </View>
);

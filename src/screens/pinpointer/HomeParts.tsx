/**
 * The pieces of Home: the painted boxes on their shelves ("Find quickly"),
 * the string of Important photos and the recently opened row.
 * Presentational only (no database, no context), so they render in the
 * browser preview.
 */
import React, { useEffect, useRef } from 'react';
import { Animated, ScrollView, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { AppText, Icon, IconName, PressableScale, Thumbnail } from '../../components/ui';
import { BoxArt, Burst, Rays } from '../../components/art';
import { useStrings, translate } from '../../i18n';
import type { StringKey } from '../../i18n';
import { Colors, GUTTER, Paints, Radius, Space, Spring, staggerDelay, Stroke, Tints, TintName } from '../../theme';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import type { CollectionId } from '../../utils/Collections';
import type { PinnedItem } from '../../utils/PinnedItems';

// ─── Find quickly ───────────────────────────────────────────────────────────

/** How each collection looks on Home. */
export const TILE_LOOK: Record<CollectionId, { icon: IconName; tint: TintName; labelKey: StringKey; hintKey: StringKey }> = {
  id: { icon: 'idCard', tint: 'id', labelKey: 'collection.id', hintKey: 'collection.idHint' },
  bill: { icon: 'bill', tint: 'bill', labelKey: 'collection.bills', hintKey: 'collection.billsHint' },
  medicine: { icon: 'medicine', tint: 'medicine', labelKey: 'collection.medicine', hintKey: 'collection.medicineHint' },
  bank: { icon: 'bank', tint: 'bank', labelKey: 'collection.bank', hintKey: 'collection.bankHint' },
  screenshot: {
    icon: 'screenshot',
    tint: 'screenshot',
    labelKey: 'collection.screenshots',
    hintKey: 'collection.screenshotsHint',
  },
  family: { icon: 'family', tint: 'family', labelKey: 'collection.family', hintKey: 'collection.familyHint' },
};

/** The order of the boxes: papers people hunt for first, then photos. */
export const TILE_ORDER: CollectionId[] = ['id', 'bill', 'medicine', 'bank', 'screenshot', 'family'];

const PHOTO = 74;
/** How much of the photos shows above the box. */
const PEEK = 46;
const BOX_HEIGHT = 136;

export interface CollectionTileProps {
  id: CollectionId;
  /** Up to three of the person's photos in this collection. */
  photos: string[];
  /** Files found; null while counting or when it can't be counted. */
  count: number | null;
  capped?: boolean;
  /** Position on the shelves, for the entrance stagger. */
  index: number;
  onPress: (id: CollectionId) => void;
}

/** How 1, 2 or 3 photos stand in the box: [x offset, rotation, lift]. */
const FAN: Record<number, Array<[number, number, number]>> = {
  1: [[-6, -5, 0]],
  2: [
    [-30, -8, -4],
    [22, 6, 0],
  ],
  3: [
    [-42, -10, -8],
    [38, 9, -6],
    [-3, -2, 2],
  ],
};

/** A photo standing in the box. It pops up from behind the label. */
const PeekPhoto: React.FC<{ uri: string; at: [number, number, number]; delay: number; lift: Animated.Value; icon: IconName; testID: string }> = ({
  uri,
  at: [dx, rotate, up],
  delay,
  lift,
  icon,
  testID,
}) => {
  const reduceMotion = useReducedMotion();
  const pop = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduceMotion) {
      pop.setValue(1);
      return;
    }
    const anim = Animated.spring(pop, { toValue: 1, delay, ...Spring.pop, useNativeDriver: true });
    anim.start();
    return () => anim.stop();
  }, [delay, pop, reduceMotion]);
  return (
    <Animated.View
      style={[
        styles.photo,
        {
          transform: [
            { translateX: dx },
            { translateY: pop.interpolate({ inputRange: [0, 1], outputRange: [PEEK + 14, -up] }) },
            { translateY: lift },
            { rotate: pop.interpolate({ inputRange: [0, 1], outputRange: ['0deg', `${rotate}deg`] }) },
          ],
        },
      ]}
    >
      <Thumbnail uri={uri} size={PHOTO} radius={3} fallbackIcon={icon} testID={testID} />
    </Animated.View>
  );
};

/**
 * One "Find quickly" box: a painted box with a drawn label, like the tins
 * and matchboxes on a shop shelf. The person's own photos of that kind stand
 * in it and pop up higher while it's pressed. An empty box is just closed.
 */
export const CollectionTile: React.FC<CollectionTileProps> = ({ id, photos, count, capped, index, onPress }) => {
  const { t } = useStrings();
  const reduceMotion = useReducedMotion();
  const look = TILE_LOOK[id];
  const paint = Tints[look.tint];
  const label = t(look.labelKey);
  const countText =
    count === null ? null : count === 0 ? t('collection.none') : t(capped ? 'collection.countMore' : 'collection.count', { n: count });
  const shown = photos.slice(0, 3);
  const fan = FAN[shown.length] ?? [];
  const lift = useRef(new Animated.Value(0)).current;

  const raise = (to: number) => {
    if (!reduceMotion) {
      Animated.spring(lift, { toValue: to, ...Spring.pop, useNativeDriver: true }).start();
    }
  };

  const countShown = count === null || count === 0 ? null : capped ? `${count}+` : count > 999 ? '999+' : String(count);

  return (
    <PressableScale
      onPress={() => onPress(id)}
      onPressIn={() => raise(-14)}
      onPressOut={() => raise(0)}
      accessibilityRole="button"
      accessibilityLabel={[label, countText, t(look.hintKey)].filter(Boolean).join(', ')}
      style={styles.box}
      testID={`collection-${id}`}
    >
      {shown.length > 0 ? (
        <>
          <View style={[styles.boxBack, { backgroundColor: paint.deep }]} />
          <View style={styles.photos} pointerEvents="none">
            {shown.map((uri, i) => (
              <PeekPhoto
                key={uri}
                uri={uri}
                at={fan[i]}
                delay={staggerDelay(index) + 160 + i * 70}
                lift={lift}
                icon={look.icon}
                testID={`collection-${id}-photo`}
              />
            ))}
          </View>
        </>
      ) : (
        // Nothing in it: the lid is on.
        <View style={[styles.lid, { backgroundColor: paint.shade }]} testID={`collection-${id}-closed`} />
      )}
      <View style={[styles.boxFront, { backgroundColor: paint.bg }]}>
        <View style={StyleSheet.absoluteFill}>
          <Rays kind={look.tint} />
        </View>
        <BoxArt kind={look.tint} width={count === 0 ? 88 : 106} />
        <View style={styles.name}>
          <AppText variant="sign" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
            {label}
          </AppText>
          {count === 0 ? <AppText variant="label">{countText}</AppText> : null}
        </View>
      </View>
      {countShown ? (
        <View style={styles.sticker} testID={`collection-${id}-count`}>
          <Burst size={STICKER} />
          <View style={styles.stickerText}>
            <AppText variant="labelStrong" numberOfLines={1} maxFontSizeMultiplier={1.1}>
              {countShown}
            </AppText>
          </View>
        </View>
      ) : null}
    </PressableScale>
  );
};

/** The board a row of boxes stands on. */
export const Shelf: React.FC = () => (
  <View style={styles.shelf} pointerEvents="none">
    <View style={styles.shelfEdge} />
  </View>
);

// ─── Important / ज़रूरी ──────────────────────────────────────────────────────

const HUNG = 116;
const CELL = HUNG + 20;
const SAG = 13;

export interface ImportantShelfProps {
  items: PinnedItem[];
  onOpen: (item: PinnedItem) => void;
}

/** One length of string: sags in the middle, where the photo hangs. */
const StringCell: React.FC<{ width: number; behind?: boolean }> = ({ width, behind }) => (
  <Svg width={width} height={SAG + 4} style={behind ? styles.string : styles.noShrink}>
    <Path d={`M0 2Q${width / 2} ${SAG * 2} ${width} 2`} fill="none" stroke={Colors.text} strokeWidth={2} />
  </Svg>
);

/** The pegs' paints, in turn. */
const PEGS = [Paints.neel.bg, Paints.haldi.bg, Paints.gulabi.bg, Paints.tota.bg];

/** Something hanging from the string by a peg. It swings once when it appears. */
const Hung: React.FC<{ index: number; children: React.ReactNode }> = ({ index, children }) => {
  const reduceMotion = useReducedMotion();
  const swing = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduceMotion || index > 5) {
      return;
    }
    swing.setValue(index % 2 === 0 ? 9 : -9);
    const anim = Animated.spring(swing, { toValue: 0, delay: staggerDelay(index), ...Spring.swing, useNativeDriver: true });
    anim.start();
    return () => anim.stop();
  }, [index, reduceMotion, swing]);
  return (
    <Animated.View
      style={[
        styles.hung,
        { transform: [{ rotate: swing.interpolate({ inputRange: [-90, 90], outputRange: ['-90deg', '90deg'] }) }] },
      ]}
    >
      {children}
      <View style={[styles.peg, { backgroundColor: PEGS[index % PEGS.length] }]} />
    </Animated.View>
  );
};

/** "Important / ज़रूरी": the photos and papers the person starred, pegged on a string. */
export const ImportantShelf: React.FC<ImportantShelfProps> = ({ items, onOpen }) => {
  const { t, lang } = useStrings();
  return (
    <View testID="important-shelf">
      <View style={styles.shelfHeader}>
        <Icon name="star" size={28} filled fillColor={Colors.star} strokeWidth={2} />
        <AppText variant="heading" accessibilityRole="header">
          {t('home.important')}
        </AppText>
        {lang === 'en' ? (
          // The Hindi word too, for people who read it first.
          <AppText variant="heading" color="textMuted">
            {translate('hi', 'home.important')}
          </AppText>
        ) : null}
      </View>
      {items.length === 0 ? (
        <View testID="important-empty">
          <View style={styles.emptyString}>
            {[0, 1, 2, 3].map(i => (
              <StringCell key={i} width={CELL} />
            ))}
          </View>
          <View style={styles.emptyRow}>
            <Hung index={0}>
              <View style={styles.emptyPhoto}>
                <Icon name="star" size={34} strokeWidth={2} />
              </View>
            </Hung>
            <AppText variant="body" color="textSecondary" style={styles.flex}>
              {t('home.importantEmpty')}
            </AppText>
          </View>
        </View>
      ) : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.line}
          testID="important-list"
        >
          {items.map((item, i) => {
            const title = item.title || t(item.kind === 'DOCUMENT' ? 'search.paper' : 'search.photo');
            const paper = item.kind === 'DOCUMENT';
            return (
              <PressableScale
                key={item.uri}
                onPress={() => onOpen(item)}
                accessibilityRole="button"
                accessibilityLabel={`${title}, ${t('home.importantStar')}`}
                style={styles.cell}
                testID="important-item"
              >
                <StringCell width={CELL} behind />
                <Hung index={i}>
                  <View style={styles.print}>
                    {paper ? (
                      <View style={styles.paperPrint}>
                        <BoxArt kind="other" width={HUNG - 34} />
                      </View>
                    ) : (
                      <Thumbnail uri={item.uri} size={HUNG - 12} radius={2} />
                    )}
                    <AppText variant="label" numberOfLines={1} align="center" style={styles.caption}>
                      {title}
                    </AppText>
                  </View>
                </Hung>
              </PressableScale>
            );
          })}
          {/* The string runs on to the edge of the screen. */}
          {items.length < 4 ? Array.from({ length: 4 - items.length }, (_, i) => <StringCell key={i} width={CELL} />) : null}
        </ScrollView>
      )}
    </View>
  );
};

// ─── Recently opened ────────────────────────────────────────────────────────

const RECENT_SIZE = 104;

export interface RecentRowProps {
  uris: string[];
  onOpen: (uri: string) => void;
}

/** The last photos the person opened, one tap away. */
export const RecentRow: React.FC<RecentRowProps> = ({ uris, onOpen }) => {
  const { t } = useStrings();
  if (uris.length === 0) return null;
  return (
    <View testID="recent-row">
      <AppText variant="heading" accessibilityRole="header" style={styles.sectionTitle}>
        {t('home.recent')}
      </AppText>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.recentRow}>
        {uris.map((uri, i) => (
          <PressableScale
            key={uri}
            onPress={() => onOpen(uri)}
            accessibilityRole="button"
            accessibilityLabel={`${t('viewer.photo')}, ${t('viewer.position', { i: i + 1, n: uris.length })}`}
            testID="recent-photo"
          >
            <Thumbnail uri={uri} size={RECENT_SIZE} />
          </PressableScale>
        ))}
      </ScrollView>
    </View>
  );
};

const STICKER = 54;

const styles = StyleSheet.create({
  flex: { flex: 1 },

  // A box on the shelf
  box: { height: PEEK + BOX_HEIGHT, justifyContent: 'flex-end' },
  boxBack: {
    position: 'absolute',
    left: 5,
    right: 5,
    bottom: BOX_HEIGHT - 12,
    height: 24,
    borderTopLeftRadius: 4,
    borderTopRightRadius: 4,
  },
  photos: { position: 'absolute', left: 0, right: 0, bottom: BOX_HEIGHT - (PHOTO + 6 - PEEK), alignItems: 'center', height: PHOTO + 6 },
  photo: { position: 'absolute', padding: 3, backgroundColor: Colors.surface, borderRadius: 4, borderWidth: 1, borderColor: Colors.line },
  lid: {
    position: 'absolute',
    left: -3,
    right: -3,
    bottom: BOX_HEIGHT - 4,
    height: 16,
    borderRadius: 4,
  },
  boxFront: {
    height: BOX_HEIGHT,
    borderRadius: Radius.xs,
    borderBottomLeftRadius: 3,
    borderBottomRightRadius: 3,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: Space.sm + 2,
  },
  name: { alignSelf: 'stretch', alignItems: 'center', paddingHorizontal: Space.sm, paddingBottom: Space.xs },
  sticker: { position: 'absolute', right: -Space.sm, bottom: BOX_HEIGHT - STICKER + 16, transform: [{ rotate: '8deg' }] },
  stickerText: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
  shelf: { height: 12, backgroundColor: Colors.line, borderTopWidth: Stroke.ink, borderTopColor: Colors.outline },
  shelfEdge: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 4, backgroundColor: Colors.lineStrong, opacity: 0.5 },

  // Important
  shelfHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Space.sm,
    paddingHorizontal: GUTTER,
    marginBottom: Space.sm,
    minHeight: 48,
  },
  line: { paddingRight: GUTTER },
  cell: { width: CELL, alignItems: 'center' },
  string: { position: 'absolute', top: 0, left: 0 },
  noShrink: { flexShrink: 0 },
  hung: { marginTop: SAG - 5, paddingTop: 10, transformOrigin: 'top', alignItems: 'center' },
  peg: { position: 'absolute', top: 0, width: 11, height: 24, borderRadius: 2, borderWidth: 1.5, borderColor: Colors.text },
  print: { width: HUNG, padding: 6, paddingBottom: 3, backgroundColor: Colors.surface, borderWidth: 1.5, borderColor: Colors.line },
  caption: { marginTop: Space.xxs },
  paperPrint: {
    width: HUNG - 12,
    height: HUNG - 12,
    backgroundColor: Paints.khaki.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyString: { flexDirection: 'row', height: SAG + 4 },
  emptyRow: { flexDirection: 'row', alignItems: 'center', gap: Space.lg, paddingLeft: (CELL - 92) / 2, paddingRight: GUTTER, marginTop: -SAG - 4 },
  emptyPhoto: {
    width: 92,
    height: 96,
    borderWidth: 2,
    borderStyle: 'dashed',
    borderColor: Colors.lineStrong,
    backgroundColor: Colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },

  sectionTitle: { paddingHorizontal: GUTTER, marginBottom: Space.sm },
  recentRow: { paddingHorizontal: GUTTER, gap: Space.sm },
});

import React, { useRef, useState } from 'react';
import { Animated, LayoutChangeEvent, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppText, Awning, Button, Icon, Pin, ProgressCard, Reveal, Screen, SearchField } from '../../components/ui';
import { StringKey, useStrings } from '../../i18n';
import { Colors, GUTTER, Layout, Space } from '../../theme';
import type { CollectionId } from '../../utils/Collections';
import type { PinnedItem } from '../../utils/PinnedItems';
import type { CollectionTileState } from '../../hooks/useHomeOverview';
import { CollectionTile, ImportantShelf, RecentRow, Shelf, TILE_ORDER } from './HomeParts';

/** Newest photos a quick check looks at (GallerySync's QUICK_SYNC_LIMIT). */
export const QUICK_CHECK_SIZE = 50;

export interface PhotoIndexing {
  /** A check is running now. */
  running: boolean;
  /** A full check was paused (by the person, or it stopped). */
  paused: boolean;
  /** The running check only looks at the newest photos. */
  quick: boolean;
  /** Photos this run has done so far. */
  processed: number;
  /** Photos looked at so far, ever. null until known. */
  checked: number | null;
  /** Photos on the phone. null until known. */
  total: number | null;
  lastChecked: number | null;
}

export interface PaperIndexing {
  running: boolean;
  done: number;
  total: number;
  lastChecked: number | null;
}

export interface HomeViewProps {
  /** The big search bar was tapped: open search. */
  onOpenSearch: () => void;
  /** The mic: start listening, or stop when already listening. */
  onVoicePress: () => void;
  listening: boolean;
  /** Speech is being turned into words. */
  understanding: boolean;

  photos: PhotoIndexing;
  papers: PaperIndexing;
  /** "Check again": look for new photos and papers. `everything` looks through all photos. */
  onCheck: (everything: boolean) => void;
  onPause: () => void;
  onResume: () => void;

  collections: Record<CollectionId, CollectionTileState>;
  onOpenCollection: (id: CollectionId) => void;

  pinned: PinnedItem[];
  onOpenPinned: (item: PinnedItem) => void;

  recent: string[];
  onOpenPhoto: (uri: string) => void;

  /** For the greeting. Defaults to now (injectable for tests and previews). */
  now?: Date;
}

/** Good morning / afternoon / evening, by the phone's clock. */
export const greetingKey = (hour: number): StringKey =>
  hour >= 4 && hour < 12 ? 'home.greetingMorning' : hour >= 12 && hour < 17 ? 'home.greetingAfternoon' : 'home.greetingEvening';

/** What the "getting ready" area shows. */
export type HomeStatus =
  | { kind: 'photosRunning'; value?: number }
  | { kind: 'photosPaused'; value?: number }
  | { kind: 'photosLeft'; left: number; value: number }
  | { kind: 'papersRunning'; value?: number }
  | { kind: 'checked' };

const fraction = (done: number, total: number): number => (total > 0 ? Math.min(1, done / total) : 0);

/**
 * One calm thing at a time: a running check, a paused one, photos still to
 * look through, or (most of the time) a plain "checked 2 hours ago" line.
 */
export const homeStatus = (photos: PhotoIndexing, papers: PaperIndexing): HomeStatus => {
  const known = photos.total !== null && photos.total > 0 && photos.checked !== null;
  const overall = known ? fraction(photos.checked as number, photos.total as number) : undefined;
  if (photos.running) {
    if (photos.quick) return { kind: 'photosRunning', value: fraction(photos.processed, QUICK_CHECK_SIZE) };
    return { kind: 'photosRunning', value: overall };
  }
  if (photos.paused) return { kind: 'photosPaused', value: overall };
  if (papers.running) {
    return { kind: 'papersRunning', value: papers.total > 0 ? fraction(papers.done, papers.total) : undefined };
  }
  if (known) {
    const left = (photos.total as number) - (photos.checked as number);
    if (left > 0) return { kind: 'photosLeft', left, value: overall as number };
  }
  return { kind: 'checked' };
};

/** The progress card while photos or papers are being read, or the quiet "last checked" line. */
const HomeStatusArea: React.FC<
  Pick<HomeViewProps, 'photos' | 'papers' | 'onCheck' | 'onPause' | 'onResume'>
> = ({ photos, papers, onCheck, onPause, onResume }) => {
  const { t, ago } = useStrings();
  const status = homeStatus(photos, papers);
  const counted = photos.total !== null && photos.checked !== null && photos.total > 0;
  const done = counted ? Math.min(photos.checked as number, photos.total as number) : photos.processed;
  const total = photos.total ?? 0;

  switch (status.kind) {
    case 'photosRunning':
      return (
        <ProgressCard
          state="running"
          title={t('progress.photosTitle')}
          detail={
            counted && !photos.quick
              ? t('progress.count', { done, total })
              : t('progress.countSoFar', { done: photos.processed })
          }
          value={status.value}
          actionLabel={t('progress.pause')}
          onAction={onPause}
          testID="home-progress"
        />
      );
    case 'photosPaused':
      return (
        <ProgressCard
          state="paused"
          title={t('progress.photosTitle')}
          detail={counted ? t('progress.pausedCount', { done, total }) : t('progress.pausedSoFar', { done })}
          value={status.value}
          actionLabel={t('progress.resume')}
          onAction={onResume}
          note={t('progress.keepsGoing')}
          testID="home-progress"
        />
      );
    case 'photosLeft':
      return (
        <ProgressCard
          state="paused"
          title={t('home.photosLeft', { n: status.left })}
          detail={t('progress.count', { done, total })}
          value={status.value}
          actionLabel={t('home.checkNow')}
          onAction={() => onCheck(true)}
          note={t('progress.keepsGoing')}
          testID="home-progress"
        />
      );
    case 'papersRunning':
      return (
        <ProgressCard
          state="running"
          title={t('progress.papersTitle')}
          detail={papers.total > 0 ? t('progress.countShort', { done: papers.done, total: papers.total }) : undefined}
          value={status.value}
          testID="home-progress"
        />
      );
    case 'checked': {
      const photosWhen = photos.lastChecked ? ago(photos.lastChecked) : null;
      const papersWhen = papers.lastChecked ? ago(papers.lastChecked) : null;
      // One line when both say the same thing.
      const lines =
        photosWhen && photosWhen === papersWhen
          ? [t('progress.checked', { when: photosWhen })]
          : [
              photosWhen ? t('home.photosChecked', { when: photosWhen }) : t('home.notCheckedYet'),
              papersWhen ? t('home.papersChecked', { when: papersWhen }) : null,
            ].filter((l): l is string => !!l);
      return (
        <View style={styles.checked} testID="home-checked">
          <Icon
            name={photos.lastChecked ? 'check' : 'clock'}
            size={24}
            color={photos.lastChecked ? Colors.success : Colors.textSecondary}
            strokeWidth={photos.lastChecked ? 3 : 2.2}
          />
          <View style={styles.flex}>
            {lines.map(line => (
              <AppText key={line} variant="small" color="textSecondary">
                {line}
              </AppText>
            ))}
          </View>
          <Button
            label={photos.lastChecked ? t('progress.checkAgain') : t('home.checkNow')}
            onPress={() => onCheck(false)}
            variant="ghost"
            size="compact"
            testID="home-check"
          />
        </View>
      );
    }
  }
};

/** A first guess at the awning's height, until it has been measured. */
const AWNING_GUESS = 296;

/**
 * Home: the shop front. "What are you looking for?" on the awning, with the
 * pin looking down at the search field; then six painted boxes on their
 * shelves, holding the person's own photos; then what they starred, pegged
 * on a string. Scrolling rolls the awning up until only the search field is
 * left, so it can always be reached. Indexing shows as one card while it
 * runs and as a quiet line when it doesn't.
 */
export const HomeView: React.FC<HomeViewProps> = ({
  onOpenSearch,
  onVoicePress,
  listening,
  understanding,
  photos,
  papers,
  onCheck,
  onPause,
  onResume,
  collections,
  onOpenCollection,
  pinned,
  onOpenPinned,
  recent,
  onOpenPhoto,
  now,
}) => {
  const { t } = useStrings();
  const insets = useSafeAreaInsets();
  const hour = (now ?? new Date()).getHours();
  const placeholder = listening
    ? t('search.listening')
    : understanding
      ? t('search.understanding')
      : t('home.searchHint');

  // The awning rolls up by the height of its greeting, natively.
  const scroll = useRef(new Animated.Value(0)).current;
  const [awning, setAwning] = useState(AWNING_GUESS + insets.top);
  const [greeting, setGreeting] = useState(170);
  const rolled = { inputRange: [0, greeting], extrapolate: 'clamp' as const };

  const rows: CollectionId[][] = [];
  for (let i = 0; i < TILE_ORDER.length; i += 2) rows.push(TILE_ORDER.slice(i, i + 2));

  return (
    <Screen testID="home" padTop={false}>
      <Animated.View
        style={[styles.awning, { transform: [{ translateY: scroll.interpolate({ ...rolled, outputRange: [0, -greeting] }) }] }]}
        onLayout={(e: LayoutChangeEvent) => setAwning(e.nativeEvent.layout.height)}
        pointerEvents="box-none"
      >
        <Awning place="home" testID="home-awning">
          <Animated.View
            style={{ opacity: scroll.interpolate({ ...rolled, inputRange: [0, greeting * 0.75], outputRange: [1, 0] }) }}
            onLayout={(e: LayoutChangeEvent) => setGreeting(Math.max(1, e.nativeEvent.layout.height))}
          >
            <View style={styles.plate}>
              <AppText variant="sign" accessibilityRole="header">
                {t('common.appName')}
              </AppText>
              <View style={styles.privacy} accessible accessibilityLabel={t('onboarding.private')} testID="home-private">
                <Icon name="lock" size={18} strokeWidth={2.4} />
                <AppText variant="labelStrong" numberOfLines={1}>
                  {t('common.onThisPhone')}
                </AppText>
              </View>
            </View>
            <View style={styles.hello}>
              <View style={styles.flex}>
                <AppText variant="bodyStrong">{t(greetingKey(hour))}</AppText>
                <AppText variant="hero" numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.75}>
                  {t('home.title')}
                </AppText>
              </View>
              <Pin
                size={104}
                mood={listening ? 'listening' : understanding ? 'thinking' : 'idle'}
                playful
                shadow
                style={styles.pin}
                testID="home-pin"
              />
            </View>
          </Animated.View>
          <SearchField
            placeholder={placeholder}
            onPressFake={onOpenSearch}
            onVoicePress={understanding ? () => {} : onVoicePress}
            listening={listening}
            active={listening || understanding}
            containerStyle={styles.search}
            testID="home-search"
          />
        </Awning>
      </Animated.View>

      <Animated.ScrollView
        contentContainerStyle={[styles.page, { paddingTop: awning + Space.xl }]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={16}
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scroll } } }], { useNativeDriver: true })}
        testID="home-scroll"
      >
        <Reveal index={1} style={styles.gutter}>
          <HomeStatusArea photos={photos} papers={papers} onCheck={onCheck} onPause={onPause} onResume={onResume} />
        </Reveal>

        <View style={styles.quick}>
          <AppText variant="heading" accessibilityRole="header" style={styles.gutter}>
            {t('home.findQuickly')}
          </AppText>
          <View testID="find-quickly">
            {rows.map((row, r) => (
              <View key={row.join()} style={r > 0 ? styles.nextShelf : null}>
                <View style={styles.boxes}>
                  {row.map((id, c) => {
                    const index = 2 + r * 2 + c;
                    const tile = collections[id];
                    return (
                      <Reveal key={id} index={index} distance={36} style={styles.flex}>
                        <CollectionTile
                          id={id}
                          index={index}
                          photos={tile?.photos ?? []}
                          count={tile?.count ?? null}
                          capped={tile?.capped}
                          onPress={onOpenCollection}
                        />
                      </Reveal>
                    );
                  })}
                </View>
                <Shelf />
              </View>
            ))}
          </View>
        </View>

        <ImportantShelf items={pinned} onOpen={onOpenPinned} />

        {recent.length > 0 ? <RecentRow uris={recent} onOpen={onOpenPhoto} /> : null}
      </Animated.ScrollView>
    </Screen>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
  gutter: { paddingHorizontal: GUTTER },
  awning: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 3 },
  plate: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: GUTTER,
    paddingTop: Space.sm,
    gap: Space.md,
  },
  privacy: { flexDirection: 'row', alignItems: 'center', gap: Space.xs + 1, flexShrink: 1 },
  hello: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingLeft: GUTTER,
    paddingRight: GUTTER - Space.xs,
    paddingTop: Space.md,
    paddingBottom: Space.lg,
  },
  // Its tip rests on the search field.
  pin: { marginBottom: -Space.lg + 2 },
  search: { marginHorizontal: GUTTER, marginTop: Space.xs, marginBottom: Space.lg },
  page: { paddingBottom: Space.huge + Layout.scallop, gap: Space.xxl },
  checked: { flexDirection: 'row', alignItems: 'center', gap: Space.md },
  quick: { gap: Space.md },
  boxes: { flexDirection: 'row', gap: Space.xl, paddingHorizontal: GUTTER + Space.xs },
  nextShelf: { marginTop: Space.lg },
});

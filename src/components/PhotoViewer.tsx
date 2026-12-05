import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  FlatList,
  LayoutChangeEvent,
  Linking,
  ListRenderItemInfo,
  Modal,
  NativeModules,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Platform,
  Share,
  StatusBar,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import Clipboard from '@react-native-clipboard/clipboard';
import LinearGradient from 'react-native-linear-gradient';
import { Gesture, GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppText, IconButton, ToastProvider, useToast } from './ui';
import { Colors, Duration, Ease, Radius, Space, Spring, Touch } from '../theme';
import { formatWhen, useStrings } from '../i18n';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { usePinnedItems } from '../hooks/usePinnedItems';
import { getDocumentByPath } from '../database';
import { analyzeImage } from '../utils/VisionPipeline';
import { holdsHiddenNumber, keyFactsOf, revealNumber } from '../utils/KeyFacts';
import { AppLogger } from '../utils/AppLogger';
import { StageSwipe, ZoomablePhoto } from './viewer/ZoomablePhoto';
import { TextPanel, ViewerBar } from './viewer/ViewerSheets';
import { FactLine, KIND_LOOK, factLines, summaryLine } from './viewer/factWords';
import { Band, STAGE_BAR, STAGE_PHOTO, STAGE_TEXT, Size, snapStage, stageAfterDrag, stageAfterTap } from './viewer/geometry';

/** One photo the viewer can show. */
export interface ViewerItem {
  uri: string;
  /** When the photo was taken, in ms. */
  takenAt?: number;
  /**
   * The words already known for this photo (a search result's masked
   * content). Left out, the viewer reads them from the index.
   */
  text?: string;
}

export interface PhotoViewerProps {
  /** The photos to swipe through (newest first, as in the grid). */
  items: ReadonlyArray<ViewerItem>;
  /** Which one to open. null keeps the viewer closed. */
  index: number | null;
  onClose: () => void;
  /** Called with the photo now on screen (after a swipe). */
  onIndexChange?: (index: number) => void;
  /** "Read text": open Scan on this photo. Hidden when not given. */
  onReadText?: (uri: string) => void;
  /** Words to mark in the text (what the person searched for, as found in this photo). */
  highlightTerms?: ReadonlyArray<string>;
  /** What was searched, for the bar's “Matched “pan card””. Left out when opened from Photos or Home. */
  query?: string;
  testID?: string;
}

/** How far up or down a finger moves before the bar follows it. */
const SWIPE_SLOP = 14;
/** The sheets move this much past their own height to hide, so their shadow goes too. */
const HIDE_PAST = Space.xxl;
/** The text may cover this much of the screen. */
const PANEL_SHARE = 0.62;
/** A band for the photo is never smaller than this. */
const MIN_BAND = 120;
/** The header's bottom padding, where its shade fades out. */
const HEADER_FADE = Space.xl;
const NO_TERMS: ReadonlyArray<string> = [];

/**
 * The photo viewer, photo first: the photo fills the dark stage the way a
 * gallery shows it, with a small white bar under it that says why it is here
 * (“Matched “pan card””), the paper's key facts with one-tap copy (a PAN
 * card's name, number and date of birth; a bill's amount, due date and
 * company; a ticket's PNR, date and journey) and four plain actions: Share,
 * Copy, Gallery, All text.
 *
 * - Pinch or double tap zooms; swipe left and right for the next photo.
 * - Tap the photo to hide the header and the bar (the photo alone), tap
 *   again to bring them back.
 * - Swipe up (or press All text) for every word in the photo, the searched
 *   words marked and Copy right there; swipe down or Back closes it.
 *
 * Hidden numbers stay hidden on screen. Copying one reads the photo again
 * in memory (as Scan does) and puts the real number on the clipboard; it is
 * never stored or logged.
 *
 * Everything that moves follows one value (`stage`: 0 the photo alone, 1 the
 * bar, 2 the text) on the native thread, so the photo makes room for the bar
 * in the same frame the bar moves, and a swipe follows the finger.
 */
export const PhotoViewer: React.FC<PhotoViewerProps> = ({ testID = 'photo-viewer', ...props }) => {
  const { items, index, onClose } = props;
  const visible = index !== null && index >= 0 && index < items.length;
  const reduceMotion = useReducedMotion();
  const [mounted, setMounted] = useState(visible);
  const [toastOffset, setToastOffset] = useState<number>(Space.lg);
  const progress = useRef(new Animated.Value(0)).current;
  const back = useRef<() => void>(onClose);

  useEffect(() => {
    if (visible) {
      setMounted(true);
    }
    if (reduceMotion) {
      progress.setValue(visible ? 1 : 0);
      if (!visible) {
        setMounted(false);
      }
      return;
    }
    const anim = Animated.timing(progress, {
      toValue: visible ? 1 : 0,
      duration: visible ? Duration.slow : Duration.quick,
      easing: visible ? Ease.standard : Ease.exit,
      useNativeDriver: true,
    });
    anim.start(({ finished }) => {
      if (finished && !visible) {
        setMounted(false);
      }
    });
    return () => anim.stop();
  }, [progress, reduceMotion, visible]);

  if (!mounted || items.length === 0) {
    return null;
  }

  return (
    <Modal visible transparent statusBarTranslucent animationType="none" onRequestClose={() => back.current()} testID={testID}>
      {/* Only while open: the tab's own Screen sets it back on close. */}
      {visible ? <StatusBar barStyle="light-content" backgroundColor="transparent" translucent /> : null}
      {/* A Modal is its own window on Android: gestures need their own root, toasts their own host. */}
      <GestureHandlerRootView style={styles.flex}>
        <ToastProvider bottomOffset={toastOffset}>
          <ViewerBody
            {...props}
            testID={testID}
            visible={visible}
            progress={progress}
            reduceMotion={reduceMotion}
            backRef={back}
            onToastOffset={setToastOffset}
          />
        </ToastProvider>
      </GestureHandlerRootView>
    </Modal>
  );
};

interface ViewerBodyProps extends PhotoViewerProps {
  testID: string;
  visible: boolean;
  /** 0 → 1 as the viewer opens. */
  progress: Animated.Value;
  reduceMotion: boolean;
  /** What Android's Back does now. */
  backRef: React.MutableRefObject<() => void>;
  /** Toasts sit just above whichever sheet is up. */
  onToastOffset: (offset: number) => void;
}

const ViewerBody: React.FC<ViewerBodyProps> = ({
  items,
  index,
  visible,
  progress,
  reduceMotion,
  onClose,
  onIndexChange,
  onReadText,
  highlightTerms,
  query = '',
  testID,
  backRef,
  onToastOffset,
}) => {
  const { t, ago } = useStrings();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const { isPinned, toggle } = usePinnedItems();

  const last = Math.max(items.length - 1, 0);
  const [current, setCurrent] = useState(() => Math.min(Math.max(index ?? 0, 0), last));
  const [box, setBox] = useState<Size>(() => ({ width: window.width, height: window.height }));
  const [headerH, setHeaderH] = useState(insets.top + Space.sm + Touch.min + HEADER_FADE);
  const [barH, setBarH] = useState(0);
  const [panelH, setPanelH] = useState(0);
  const [stageNow, setStageNow] = useState(STAGE_BAR);
  const [zoomed, setZoomed] = useState(false);
  const stage = useRef(new Animated.Value(STAGE_BAR)).current;
  const stageTarget = useRef(STAGE_BAR);
  const starScale = useRef(new Animated.Value(1)).current;
  const listRef = useRef<FlatList<ViewerItem>>(null);
  const currentRef = useRef(current);
  const alive = useRef(true);
  const reading = useRef(false);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // ─── The photo on screen ──────────────────────────────────────────────────
  const at = Math.min(current, last);
  const item = items[at] as ViewerItem | undefined;
  const uri = item?.uri ?? '';
  const given = item?.text;
  const record = useMemo(() => (uri && given === undefined ? getDocumentByPath(uri) : null), [given, uri]);
  const text =
    given !== undefined ? given.trim() : record?.detection_type === 'TEXT' ? (record.content ?? '').trim() : '';
  const known = given !== undefined || !!record;
  const terms = highlightTerms ?? NO_TERMS;
  const paper = useMemo(() => keyFactsOf(text, terms), [terms, text]);
  const facts = useMemo(() => factLines(t, paper.facts), [paper, t]);
  const kind = paper.kind === 'other' ? null : KIND_LOOK[paper.kind];
  const summary = summaryLine(t, { query, terms, text, known, hasKind: !!kind });
  const hidden = useMemo(() => holdsHiddenNumber(text), [text]);
  const maxStage = text ? STAGE_TEXT : STAGE_BAR;
  const pinned = !!uri && isPinned(uri);

  // ─── Where things are ─────────────────────────────────────────────────────
  const barTrack = (barH || 1) + HIDE_PAST;
  const panelTrack = (panelH || box.height) + HIDE_PAST;
  const panelMax = Math.max(barH, Math.round(box.height * PANEL_SHARE));
  const bands = useMemo<Band[]>(() => {
    const top = headerH; // the header's own bottom padding keeps the photo clear of its shade
    const above = (sheet: number) => ({ top, bottom: Math.max(top + MIN_BAND, box.height - sheet - Space.sm) });
    return [{ top: 0, bottom: box.height }, above(barH), above(panelH || Math.round(box.height * PANEL_SHARE))];
  }, [barH, box.height, headerH, panelH]);

  const live = useRef({ barTrack, panelTrack, maxStage, items, onIndexChange, onClose, reduceMotion });
  useLayoutEffect(() => {
    live.current = { barTrack, panelTrack, maxStage, items, onIndexChange, onClose, reduceMotion };
    currentRef.current = at;
  });

  // ─── The stage: photo alone, bar, text ────────────────────────────────────
  const moveStage = useCallback(
    (to: number) => {
      stageTarget.current = to;
      setStageNow(to);
      stage.stopAnimation();
      if (live.current.reduceMotion) {
        stage.setValue(to);
        return;
      }
      Animated.timing(stage, { toValue: to, duration: Duration.base, easing: Ease.standard, useNativeDriver: true }).start();
    },
    [stage],
  );

  const drag = useRef({ start: STAGE_BAR, value: STAGE_BAR });
  const swipe = useMemo<StageSwipe>(
    () => ({
      onStart: () => {
        stage.stopAnimation();
        drag.current = { start: stageTarget.current, value: stageTarget.current };
      },
      onMove: dy => {
        const { barTrack: bar, panelTrack: panel, maxStage: max } = live.current;
        const value = stageAfterDrag(drag.current.start, dy, bar, panel, max);
        drag.current.value = value;
        stage.setValue(value);
      },
      onEnd: velocityY => moveStage(snapStage(drag.current.value, velocityY, live.current.maxStage)),
    }),
    [moveStage, stage],
  );

  // The bar and the text's head follow the same swipes (one gesture object each).
  const sheetDrag = useCallback(
    () =>
      Gesture.Pan()
        .runOnJS(true)
        .maxPointers(1)
        .activeOffsetY([-SWIPE_SLOP, SWIPE_SLOP])
        .failOffsetX([-SWIPE_SLOP, SWIPE_SLOP])
        .onStart(() => swipe.onStart())
        .onUpdate(e => swipe.onMove(e.translationY))
        .onEnd((e, success) => swipe.onEnd(success ? e.velocityY : 0)),
    [swipe],
  );
  const barDrag = useMemo(() => sheetDrag(), [sheetDrag]);
  const panelDrag = useMemo(() => sheetDrag(), [sheetDrag]);

  const onPhotoTap = useCallback(
    () => moveStage(Math.min(stageAfterTap(stageTarget.current), live.current.maxStage)),
    [moveStage],
  );
  const showText = useCallback(() => moveStage(STAGE_TEXT), [moveStage]);
  const hideText = useCallback(() => moveStage(STAGE_BAR), [moveStage]);

  // A photo without words has no text to swipe up to.
  useEffect(() => {
    if (stageTarget.current > maxStage) moveStage(maxStage);
  }, [maxStage, moveStage]);

  // Reopened while it was still closing: start again from the bar.
  useEffect(() => {
    if (visible && stageTarget.current !== STAGE_BAR) {
      stageTarget.current = STAGE_BAR;
      stage.setValue(STAGE_BAR);
      setStageNow(STAGE_BAR);
    }
  }, [stage, visible]);

  // Back closes the text first, then the viewer.
  useLayoutEffect(() => {
    backRef.current = () => {
      if (stageTarget.current >= STAGE_TEXT) {
        moveStage(STAGE_BAR);
      } else {
        live.current.onClose();
      }
    };
  });

  // Toasts sit just above whichever sheet is up.
  useEffect(() => {
    const sheet = stageNow >= STAGE_TEXT ? panelH : stageNow >= STAGE_BAR ? barH : 0;
    onToastOffset(Math.max(Space.lg, sheet - insets.bottom));
  }, [barH, insets.bottom, onToastOffset, panelH, stageNow]);

  // ─── Paging ───────────────────────────────────────────────────────────────
  const goTo = useCallback((next: number) => {
    if (next === currentRef.current) return;
    currentRef.current = next;
    setCurrent(next);
    setZoomed(false);
    live.current.onIndexChange?.(next);
  }, []);

  // Opened at another photo while still mounted: jump there.
  useEffect(() => {
    if (index === null || index < 0 || index >= live.current.items.length || index === currentRef.current) return;
    currentRef.current = index;
    setCurrent(index);
    setZoomed(false);
    listRef.current?.scrollToIndex({ index, animated: false });
  }, [index]);

  const onScrollEnd = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const next = Math.round(e.nativeEvent.contentOffset.x / Math.max(box.width, 1));
      if (next >= 0 && next < live.current.items.length) goTo(next);
    },
    [box.width, goTo],
  );

  const onSwipePast = useCallback(
    (from: number, dir: -1 | 1) => {
      const next = from + dir;
      if (from !== currentRef.current || next < 0 || next >= live.current.items.length) return false;
      listRef.current?.scrollToIndex({ index: next, animated: !live.current.reduceMotion });
      goTo(next);
      return true;
    },
    [goTo],
  );

  const onPageZoomed = useCallback((i: number, z: boolean) => {
    if (i === currentRef.current) setZoomed(z);
  }, []);

  const getItemLayout = useCallback(
    (_: unknown, i: number) => ({ length: box.width, offset: box.width * i, index: i }),
    [box.width],
  );

  // ─── Sizes ────────────────────────────────────────────────────────────────
  const onStageLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setBox(prev => (prev.width === width && prev.height === height ? prev : { width, height }));
  }, []);
  const measure = (set: React.Dispatch<React.SetStateAction<number>>) => (e: LayoutChangeEvent) => {
    const h = Math.round(e.nativeEvent.layout.height);
    set(prev => (prev === h ? prev : h));
  };
  const onHeaderLayout = useMemo(() => measure(setHeaderH), []);
  const onBarLayout = useMemo(() => measure(setBarH), []);
  const onPanelLayout = useMemo(() => measure(setPanelH), []);

  // The pages are laid out by width: when the real width arrives, stay on the same photo.
  useEffect(() => {
    if (box.width > 0 && live.current.items.length > 1) {
      listRef.current?.scrollToIndex({ index: currentRef.current, animated: false });
    }
  }, [box.width]);

  // ─── Actions ──────────────────────────────────────────────────────────────
  const share = useCallback(() => {
    if (!uri) return;
    try {
      if (Platform.OS === 'android' && NativeModules.StorageModule?.shareImage) {
        NativeModules.StorageModule.shareImage(uri.replace('file://', ''));
      } else {
        Share.share({ url: uri });
      }
    } catch (e) {
      AppLogger.warn('PhotoViewer', 'Share failed', e);
    }
  }, [uri]);

  const copyText = useCallback(() => {
    if (!text) return;
    Clipboard.setString(text);
    toast.show(t('common.copied'), { icon: 'copy' });
  }, [t, text, toast]);

  const copyFact = useCallback(
    async (line: FactLine) => {
      if (!line.masked) {
        Clipboard.setString(line.copy);
        toast.show(t('viewer.factCopied', { what: line.label }), { icon: 'copy' });
        return;
      }
      // A hidden number: read the photo again, in memory only, and copy the real one.
      if (reading.current || !uri) return;
      reading.current = true;
      toast.show(t('viewer.readingNumber'), { icon: 'readText', duration: 8000 });
      let real: string | null = null;
      try {
        const fresh = await analyzeImage(uri); // words only, never a vector
        real = fresh.detection_type === 'TEXT' ? revealNumber(line.masked, fresh.raw_text) : null;
      } catch (e) {
        AppLogger.warn('PhotoViewer', 'Could not read the photo again', e instanceof Error ? e.message : String(e));
      } finally {
        reading.current = false;
      }
      if (!alive.current) return;
      if (real) {
        Clipboard.setString(real);
        toast.show(t('viewer.factCopied', { what: line.label }), { icon: 'copy' });
      } else {
        toast.show(t('viewer.numberUnread'), { icon: 'alert', duration: 4000 });
      }
    },
    [t, toast, uri],
  );

  const openInGallery = useCallback(() => {
    if (!uri) return;
    Linking.openURL(uri).catch(e => {
      AppLogger.warn('PhotoViewer', 'Could not open the photo', e);
      toast.show(t('viewer.openFailed'), { icon: 'alert' });
    });
  }, [t, toast, uri]);

  const readText = useMemo(() => (onReadText && uri ? () => onReadText(uri) : undefined), [onReadText, uri]);

  const togglePinned = useCallback(async () => {
    if (!uri) return;
    if (!reduceMotion) {
      starScale.setValue(0.7);
      Animated.spring(starScale, { toValue: 1, ...Spring.press, useNativeDriver: true }).start();
    }
    const now = await toggle({ uri, kind: 'IMAGE', title: record?.title ?? undefined });
    toast.show(t(now ? 'viewer.markedImportant' : 'viewer.removedImportant'), { icon: 'star' });
  }, [record?.title, reduceMotion, starScale, t, toast, toggle, uri]);

  // ─── Pages ────────────────────────────────────────────────────────────────
  const photoLabel = t('viewer.photo');
  const renderPage = useCallback(
    ({ item: page, index: i }: ListRenderItemInfo<ViewerItem>) => (
      <ZoomablePhoto
        uri={page.uri}
        index={i}
        size={box}
        stage={stage}
        bands={bands}
        stageNow={stageNow}
        active={i === at}
        reduceMotion={reduceMotion}
        onZoomedChange={onPageZoomed}
        onTap={onPhotoTap}
        swipe={swipe}
        onSwipePast={onSwipePast}
        label={photoLabel}
        testID={`${testID}-photo`}
      />
    ),
    [at, bands, box, onPageZoomed, onPhotoTap, onSwipePast, photoLabel, reduceMotion, stage, stageNow, swipe, testID],
  );

  // ─── Motion ───────────────────────────────────────────────────────────────
  const motion = useMemo(() => {
    const opening = progress.interpolate({ inputRange: [0, 0.4, 1], outputRange: [80, 60, 0] });
    return {
      photoScale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1] }),
      headerOpacity: stage.interpolate({ inputRange: [0, 1], outputRange: [0, 1], extrapolate: 'clamp' }),
      barY: Animated.add(
        stage.interpolate({ inputRange: [0, 1, 2], outputRange: [barTrack, 0, 0], extrapolate: 'clamp' }),
        opening,
      ),
      panelY: stage.interpolate({
        inputRange: [0, 1, 2],
        outputRange: [panelTrack, panelTrack, 0],
        extrapolate: 'clamp',
      }),
    };
  }, [barTrack, panelTrack, progress, stage]);

  if (!item) {
    return null;
  }

  const when = item.takenAt ? formatWhen(t, ago, item.takenAt) : undefined;
  const position = items.length > 1 ? t('viewer.position', { i: at + 1, n: items.length }) : undefined;
  const chromeHidden = stageNow === STAGE_PHOTO;

  return (
    <Animated.View style={[styles.stage, { opacity: progress }]} onLayout={onStageLayout}>
      {/* A soft violet light from the top, so the stage isn't a flat black. */}
      <LinearGradient
        pointerEvents="none"
        colors={[Colors.nightGlow, Colors.night, Colors.night]}
        locations={[0, 0.55, 1]}
        style={StyleSheet.absoluteFill}
      />

      <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ scale: motion.photoScale }] }]}>
        <FlatList
          ref={listRef}
          data={items as ViewerItem[]}
          renderItem={renderPage}
          keyExtractor={keyOf}
          extraData={renderPage}
          horizontal
          pagingEnabled
          scrollEnabled={!zoomed && items.length > 1}
          showsHorizontalScrollIndicator={false}
          initialScrollIndex={at}
          getItemLayout={getItemLayout}
          onMomentumScrollEnd={onScrollEnd}
          windowSize={3}
          initialNumToRender={1}
          maxToRenderPerBatch={1}
          removeClippedSubviews
          testID={`${testID}-pager`}
        />
      </Animated.View>

      <Animated.View
        style={[styles.header, { paddingTop: insets.top + Space.sm, opacity: motion.headerOpacity }]}
        pointerEvents={chromeHidden ? 'none' : 'box-none'}
        importantForAccessibility={chromeHidden ? 'no-hide-descendants' : 'auto'}
        onLayout={onHeaderLayout}
      >
        {/* A shade behind the header, so it reads over a bright, zoomed-in photo:
            solid behind the words, fading out across the header's bottom padding. */}
        <LinearGradient
          pointerEvents="none"
          colors={[Colors.nightShade, Colors.nightShade, Colors.nightClear]}
          locations={[0, Math.max(0, 1 - HEADER_FADE / Math.max(headerH, HEADER_FADE)), 1]}
          style={StyleSheet.absoluteFill}
        />
        <IconButton icon="close" label={t('common.close')} variant="onNight" onPress={onClose} testID={`${testID}-close`} />
        <View style={styles.headerText}>
          <AppText variant="bodyStrong" color="onNight" accessibilityRole="header" numberOfLines={1}>
            {t('viewer.photo')}
          </AppText>
          {when ? (
            <AppText variant="small" color="onNightMuted" numberOfLines={1}>
              {when}
            </AppText>
          ) : null}
        </View>
        {position ? (
          <View style={styles.position} testID={`${testID}-position`}>
            <AppText variant="label" color="onNight" numberOfLines={1}>
              {position}
            </AppText>
          </View>
        ) : null}
        <Animated.View style={{ transform: [{ scale: starScale }] }}>
          <IconButton
            icon="star"
            label={t('common.important')}
            accessibilityHint={t(pinned ? 'viewer.unmarkImportant' : 'viewer.markImportant')}
            variant="onNight"
            selected={pinned}
            filled={pinned}
            iconColor={pinned ? Colors.importantStar : undefined}
            fillColor={Colors.importantStar}
            onPress={togglePinned}
            testID={`${testID}-important`}
          />
        </Animated.View>
      </Animated.View>

      <Animated.View
        style={[styles.sheetSlot, { transform: [{ translateY: motion.barY }] }]}
        importantForAccessibility={stageNow === STAGE_BAR ? 'auto' : 'no-hide-descendants'}
      >
        <ViewerBar
          summary={summary}
          kind={kind}
          facts={facts}
          hasText={!!text}
          onCopyFact={copyFact}
          onShare={share}
          onCopyText={copyText}
          onReadText={readText}
          onGallery={openInGallery}
          onShowText={showText}
          gesture={barDrag}
          bottomInset={insets.bottom}
          onLayout={onBarLayout}
          testID={testID}
        />
      </Animated.View>

      {text ? (
        <Animated.View
          style={[styles.sheetSlot, { transform: [{ translateY: motion.panelY }] }]}
          importantForAccessibility={stageNow === STAGE_TEXT ? 'auto' : 'no-hide-descendants'}
        >
          <TextPanel
            text={text}
            terms={terms}
            hidden={hidden}
            maxHeight={panelMax}
            minHeight={barH}
            onCopy={copyText}
            onHide={hideText}
            gesture={panelDrag}
            bottomInset={insets.bottom}
            onLayout={onPanelLayout}
            testID={testID}
          />
        </Animated.View>
      ) : null}
    </Animated.View>
  );
};

const keyOf = (p: ViewerItem) => p.uri;

const styles = StyleSheet.create({
  flex: { flex: 1 },
  stage: { flex: 1, backgroundColor: Colors.night },
  header: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Space.md,
    paddingBottom: HEADER_FADE,
    gap: Space.sm,
  },
  headerText: { flex: 1, alignItems: 'center' },
  position: {
    minWidth: Touch.min,
    height: 36,
    paddingHorizontal: Space.md,
    borderRadius: Radius.pill,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetSlot: { position: 'absolute', left: 0, right: 0, bottom: 0 },
});

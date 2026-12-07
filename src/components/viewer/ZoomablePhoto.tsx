import React, { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Animated, ImageLoadEventData, NativeSyntheticEvent, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Band, Size, fitInBand } from './geometry';
import { ZoomEnv, ZoomEvents, ZoomValues, createZoomController } from './zoomController';

/** How far a finger may move and still count as a tap. */
const TAP_SLOP = 12;
/** How far it moves up or down before a swipe moves the bar (sideways first: the pager's). */
const SWIPE_SLOP = 14;
/** The longest wait between the two taps of a double tap: a single tap waits this long. */
const DOUBLE_TAP_DELAY = 260;

/** A swipe up or down on the photo, which moves the bar and the text. */
export interface StageSwipe {
  onStart: () => void;
  onMove: (dy: number) => void;
  onEnd: (velocityY: number) => void;
}

export interface ZoomablePhotoProps {
  uri: string;
  /** Its place in the viewer's list. */
  index: number;
  /** The stage's size; the page is exactly this big. */
  size: Size;
  /** The viewer's stage: 0 the photo alone, 1 with the bar, 2 with the text. */
  stage: Animated.Value;
  /** Where the photo is seen at each stage (0, 1, 2): it fits the band and moves with it. */
  bands: ReadonlyArray<Band>;
  /** The stage the viewer is at, or heading to. */
  stageNow: number;
  /** On screen. A page that scrolls away goes back to fitting. */
  active: boolean;
  reduceMotion: boolean;
  onZoomedChange: (index: number, zoomed: boolean) => void;
  /** A single tap on the photo. */
  onTap: () => void;
  swipe: StageSwipe;
  /** A zoomed photo pulled past its side edge. True when the viewer moved on. */
  onSwipePast: (index: number, dir: -1 | 1) => boolean;
  /** Read by TalkBack. */
  label: string;
  testID?: string;
}

/**
 * One photo in the viewer, laid out over the whole stage and fitted into the
 * room the header and the bar leave it (it follows them on the native
 * thread as they move). Pinch zooms about the fingers, a double tap zooms in
 * about the tapped point or back out, and a zoomed photo can be dragged; a
 * single tap, and swipes up and down on a photo that isn't zoomed, are the
 * viewer's (buttons, bar, text). Sideways swipes are the pager's until the
 * photo is zoomed; then a drag well past the side edge moves on.
 *
 * Zoomed far in, a second copy of the photo is read at twice the screen's
 * size over the first, so small print stays sharp; it is let go when the
 * photo zooms back out.
 */
const ZoomablePhotoView: React.FC<ZoomablePhotoProps> = ({
  uri,
  index,
  size,
  stage,
  bands,
  stageNow,
  active,
  reduceMotion,
  onZoomedChange,
  onTap,
  swipe,
  onSwipePast,
  label,
  testID,
}) => {
  const [aspect, setAspect] = useState(0);
  const [zoomed, setZoomed] = useState(false);
  const [sharp, setSharp] = useState(false);

  // What the gesture callbacks read: always this render's.
  const env = useRef<ZoomEnv>({ size, aspect, bands, stageNow, reduceMotion });
  const outer = useRef({ index, onTap, swipe, onSwipePast, onZoomedChange });
  useLayoutEffect(() => {
    env.current = { size, aspect, bands, stageNow, reduceMotion };
    outer.current = { index, onTap, swipe, onSwipePast, onZoomedChange };
  });

  const [{ values, zoom }] = useState(() => {
    const v: ZoomValues = {
      zoom: new Animated.Value(1),
      x: new Animated.Value(0),
      y: new Animated.Value(0),
      fitOn: new Animated.Value(1),
    };
    const events: ZoomEvents = {
      onZoomedChange: z => {
        setZoomed(z);
        outer.current.onZoomedChange(outer.current.index, z);
      },
      onSharpChange: setSharp,
      onSwipePast: dir => outer.current.onSwipePast(outer.current.index, dir),
    };
    return { values: v, zoom: createZoomController(v, () => env.current, () => events) };
  });

  // Scrolled away: back to fitting, so it is whole when the person comes back.
  useEffect(() => {
    if (!active) zoom.reset();
  }, [active, zoom]);

  const gesture = useMemo(() => {
    const pinch = Gesture.Pinch()
      .runOnJS(true)
      .onStart(e => zoom.pinchStart({ x: e.focalX, y: e.focalY }, e.scale))
      .onUpdate(e => zoom.pinchUpdate({ x: e.focalX, y: e.focalY }, e.scale))
      .onEnd(() => zoom.pinchEnd());
    const drag = Gesture.Pan()
      .runOnJS(true)
      .enabled(zoomed)
      .maxPointers(1)
      .onStart(() => zoom.panStart())
      .onUpdate(e => zoom.panUpdate(e.translationX, e.translationY))
      .onEnd((e, success) =>
        success
          ? zoom.panEnd(e.translationX, { x: e.velocityX, y: e.velocityY })
          : zoom.panEnd(0, { x: 0, y: 0 }),
      );
    const upDown = Gesture.Pan()
      .runOnJS(true)
      .enabled(!zoomed)
      .maxPointers(1)
      .activeOffsetY([-SWIPE_SLOP, SWIPE_SLOP])
      .failOffsetX([-SWIPE_SLOP, SWIPE_SLOP])
      .onStart(() => outer.current.swipe.onStart())
      .onUpdate(e => outer.current.swipe.onMove(e.translationY))
      .onEnd((e, success) => outer.current.swipe.onEnd(success ? e.velocityY : 0));
    const doubleTap = Gesture.Tap()
      .runOnJS(true)
      .numberOfTaps(2)
      .maxDelay(DOUBLE_TAP_DELAY)
      .maxDistance(TAP_SLOP * 2)
      .onEnd((e, success) => {
        if (success) zoom.doubleTap({ x: e.x, y: e.y });
      });
    const tap = Gesture.Tap()
      .runOnJS(true)
      .maxDistance(TAP_SLOP)
      .onEnd((_e, success) => {
        if (success) outer.current.onTap();
      });
    return Gesture.Race(Gesture.Simultaneous(pinch, drag, upDown), Gesture.Exclusive(doubleTap, tap));
  }, [zoom, zoomed]);

  const onLoad = useCallback((e: NativeSyntheticEvent<ImageLoadEventData>) => {
    const source = e.nativeEvent?.source;
    // react-native-web (the browser preview) hands over the DOM event: its target is the loaded image.
    const img = (e.nativeEvent as unknown as { target?: { naturalWidth?: number; naturalHeight?: number } })?.target;
    const width = source?.width || img?.naturalWidth || 0;
    const height = source?.height || img?.naturalHeight || 0;
    if (width > 0 && height > 0) setAspect(width / height);
  }, []);

  // The fitted photo at each stage, followed natively while `fitOn` is 1.
  const drawn = useMemo(() => {
    const fits = bands.map(b => fitInBand(size, aspect, b));
    const inputRange = fits.map((_, i) => i);
    const fitScale = stage.interpolate({ inputRange, outputRange: fits.map(f => f.zoom - 1), extrapolate: 'clamp' });
    const fitY = stage.interpolate({ inputRange, outputRange: fits.map(f => f.y), extrapolate: 'clamp' });
    const scale = Animated.multiply(values.zoom, Animated.add(1, Animated.multiply(values.fitOn, fitScale)));
    const translateY = Animated.add(values.y, Animated.multiply(values.fitOn, fitY));
    return {
      transform: [{ translateX: values.x }, { translateY }, { scale }],
      sharpTransform: [{ translateX: values.x }, { translateY }, { scale: Animated.multiply(scale, 0.5) }],
    };
  }, [aspect, bands, size, stage, values]);

  return (
    <GestureDetector gesture={gesture}>
      <View style={[styles.page, { width: size.width, height: size.height }]} collapsable={false} testID={testID}>
        <Animated.Image
          source={{ uri }}
          resizeMode="contain"
          resizeMethod="resize"
          onLoad={onLoad}
          style={{ width: size.width, height: size.height, transform: drawn.transform }}
          accessible
          accessibilityRole="image"
          accessibilityLabel={label}
          testID={testID ? `${testID}-image` : undefined}
        />
        {sharp && active ? (
          <Animated.Image
            source={{ uri }}
            resizeMode="contain"
            resizeMethod="resize"
            accessible={false}
            importantForAccessibility="no"
            style={[
              styles.sharp,
              {
                width: size.width * 2,
                height: size.height * 2,
                left: -size.width / 2,
                top: -size.height / 2,
                transform: drawn.sharpTransform,
              },
            ]}
            testID={testID ? `${testID}-sharp` : undefined}
          />
        ) : null}
      </View>
    </GestureDetector>
  );
};

export const ZoomablePhoto = memo(ZoomablePhotoView);

const styles = StyleSheet.create({
  page: { overflow: 'hidden' },
  sharp: { position: 'absolute' },
});

import { Animated } from 'react-native';
import { Duration, Ease } from '../../theme';
import {
  Band,
  Point,
  Size,
  ZoomState,
  doubleTapZoom,
  fitInBand,
  glide,
  isZoomedIn,
  overshootX,
  panRange,
  pinchTo,
  rubberBand,
  settle,
  softZoom,
  swipePast,
} from './geometry';

/** Zoomed in past this, the photo is read again at twice the screen's size, so small print stays sharp. */
export const SHARP_ABOVE = 1.6;

/** What the photo knows about where it is, read fresh on every gesture. */
export interface ZoomEnv {
  size: Size;
  /** The photo's width / height; 0 until it has loaded. */
  aspect: number;
  /** Where the photo is seen at each stage (0 photo alone, 1 bar, 2 text). */
  bands: ReadonlyArray<Band>;
  /** The stage the viewer is at, or heading to. */
  stageNow: number;
  reduceMotion: boolean;
}

/**
 * The values the photo is drawn with. While `fitOn` is 1 the photo follows
 * the viewer's stage (fitted to its band) and zoom/x/y rest at 1/0/0; while
 * it is 0 the photo is zoomed and zoom/x/y say exactly where.
 */
export interface ZoomValues {
  zoom: Animated.Value;
  x: Animated.Value;
  y: Animated.Value;
  fitOn: Animated.Value;
}

export interface ZoomEvents {
  onZoomedChange: (zoomed: boolean) => void;
  /** Read (or let go of) the sharper copy of the photo. */
  onSharpChange: (sharp: boolean) => void;
  /** Pulled past the side edge: go to the photo before (-1) or after (1). True when it moved. */
  onSwipePast: (dir: -1 | 1) => boolean;
}

export interface ZoomController {
  pinchStart: (focal: Point, scale: number) => void;
  pinchUpdate: (focal: Point, scale: number) => void;
  pinchEnd: () => void;
  panStart: () => void;
  panUpdate: (dx: number, dy: number) => void;
  /** `dx` and `velocity` of the drag; pass zeros when it was cancelled. */
  panEnd: (dx: number, velocity: Point) => void;
  doubleTap: (at: Point) => void;
  /** Back to the fitted photo at once (it scrolled away). */
  reset: () => void;
  isZoomed: () => boolean;
  /** Where the photo is drawn now (the fitted state while it follows the stage). */
  state: () => ZoomState;
}

/**
 * How one photo in the viewer zooms: pinch, double tap, drag, and letting
 * go. It moves the photo's Animated values and says when the photo becomes
 * zoomed or goes back to fitting the screen; the gestures themselves are
 * wired up in ZoomablePhoto.
 *
 * At rest the photo follows the viewer's stage, so it makes room for the bar
 * in the same frame the bar moves. The moment a zoom starts, the fitted
 * position becomes the zoom's own starting point ("absorbed"), so nothing
 * jumps, and from then on showing or hiding the buttons leaves what the
 * person zoomed into where it is. Letting go at (or below) the fitted size
 * glides back to it and hands the photo back to the stage.
 */
export const createZoomController = (
  values: ZoomValues,
  env: () => ZoomEnv,
  events: () => ZoomEvents,
): ZoomController => {
  let cur: ZoomState = { zoom: 1, x: 0, y: 0 };
  let following = true;
  let zoomed = false;
  let sharp = false;
  let running: Animated.CompositeAnimation | null = null;
  let pinchBase: ZoomState = cur;
  let pinchFocal: Point = { x: 0, y: 0 };
  let lastFocal: Point = pinchFocal;
  let pinchScale = 1;
  let panBase: ZoomState = cur;

  const band = (): Band => {
    const { bands, stageNow, size } = env();
    if (bands.length === 0) return { top: 0, bottom: size.height };
    return bands[Math.max(0, Math.min(bands.length - 1, Math.round(stageNow)))];
  };
  const fit = (): ZoomState => {
    const { size, aspect } = env();
    return fitInBand(size, aspect, band());
  };

  const stop = () => {
    const a = running;
    running = null;
    a?.stop();
  };

  const put = (s: ZoomState) => {
    cur = s;
    values.zoom.setValue(s.zoom);
    values.x.setValue(s.x);
    values.y.setValue(s.y);
  };

  const setZoomed = (z: boolean) => {
    if (zoomed === z) return;
    zoomed = z;
    events().onZoomedChange(z);
  };

  const setSharp = (s: boolean) => {
    if (sharp === s) return;
    sharp = s;
    events().onSharpChange(s);
  };

  /** Stop following the stage: the fitted position becomes the zoom's own. */
  const absorb = () => {
    if (!following) return;
    following = false;
    put(fit());
    values.fitOn.setValue(0);
  };

  /** Follow the stage again, fitted. Drawn the same as the fitted zoom it replaces. */
  const follow = () => {
    stop();
    following = true;
    cur = { zoom: 1, x: 0, y: 0 };
    values.zoom.setValue(1);
    values.x.setValue(0);
    values.y.setValue(0);
    values.fitOn.setValue(1);
    setSharp(false);
    setZoomed(false);
  };

  const animateTo = (s: ZoomState, done?: () => void) => {
    stop();
    if (env().reduceMotion) {
      put(s);
      done?.();
      return;
    }
    cur = s;
    const timing = (v: Animated.Value, toValue: number) =>
      Animated.timing(v, { toValue, duration: Duration.base, easing: Ease.standard, useNativeDriver: true });
    const a = Animated.parallel([timing(values.zoom, s.zoom), timing(values.x, s.x), timing(values.y, s.y)]);
    running = a;
    a.start(({ finished }) => {
      if (running === a) running = null;
      if (finished) done?.();
    });
  };

  /** Where a zoom lets go: zoomed in (sharper when far in), or back to fitted. */
  const land = (target: ZoomState) => {
    if (isZoomedIn(target, fit())) {
      setZoomed(true);
      if (target.zoom > SHARP_ABOVE) setSharp(true);
      animateTo(target);
    } else {
      animateTo(fit(), follow);
    }
  };

  /** A finger takes over: whatever was gliding jumps to where it was going. */
  const takeOver = () => {
    if (!running) return;
    stop();
    put(cur);
  };

  return {
    pinchStart(focal, scale) {
      takeOver();
      absorb();
      pinchBase = cur;
      pinchFocal = focal;
      lastFocal = focal;
      pinchScale = scale > 0 ? scale : 1;
    },
    pinchUpdate(focal, scale) {
      const { size } = env();
      if (Number.isFinite(focal.x) && Number.isFinite(focal.y)) lastFocal = focal;
      const zoom = softZoom(pinchBase.zoom * ((scale > 0 ? scale : pinchScale) / pinchScale), fit().zoom);
      put(pinchTo(pinchBase, zoom / pinchBase.zoom, pinchFocal, lastFocal, size));
    },
    pinchEnd() {
      const { size, aspect } = env();
      land(settle(cur, size, aspect, band(), lastFocal));
    },
    panStart() {
      takeOver();
      panBase = cur;
    },
    panUpdate(dx, dy) {
      const { size, aspect } = env();
      const r = panRange(size, aspect, panBase.zoom, band());
      put({
        zoom: panBase.zoom,
        x: rubberBand(panBase.x + dx, r.minX, r.maxX),
        y: rubberBand(panBase.y + dy, r.minY, r.maxY),
      });
    },
    panEnd(dx, velocity) {
      const { size, aspect } = env();
      const r = panRange(size, aspect, panBase.zoom, band());
      const dir = swipePast(overshootX(panBase.x + dx, r), velocity.x, size.width);
      if (dir !== 0 && events().onSwipePast(dir)) {
        follow();
        return;
      }
      animateTo(glide(cur, velocity, size, aspect, band()));
    },
    doubleTap(at) {
      takeOver();
      if (zoomed) {
        animateTo(fit(), follow);
        return;
      }
      absorb();
      const { size, aspect } = env();
      land(doubleTapZoom(cur, at, size, aspect, band()));
    },
    reset() {
      if (!following || zoomed) follow();
    },
    isZoomed: () => zoomed,
    state: () => (following ? fit() : cur),
  };
};

/**
 * The photo viewer's arithmetic, kept pure so it can be tested without a
 * phone: where the photo sits, how a pinch or a double tap zooms it, how far
 * it may be dragged, and where a swipe up or down lets go.
 *
 * Coordinates are the stage's (the whole screen inside the viewer). A zoom
 * state is drawn as `transform: [{ translateX: x }, { translateY: y },
 * { scale: zoom }]` on a stage-sized photo laid out "contain": the photo is
 * scaled about the stage's centre, then moved by (x, y).
 *
 * The photo is seen through a band of the stage: the whole screen when the
 * buttons are hidden, the part between the header and the bar when they
 * show, the part above the text when it is open. At rest the photo fits its
 * band; zoomed in, it may be dragged until its edge meets the band's edge,
 * so every corner of it can be brought into view.
 */

export interface Size {
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface ZoomState {
  zoom: number;
  x: number;
  y: number;
}

/** The part of the stage the photo is seen through: from `top` to `bottom`, the full width. */
export interface Band {
  top: number;
  bottom: number;
}

/** The photo as laid out: filling the stage ("contain"), not moved. */
export const REST: ZoomState = { zoom: 1, x: 0, y: 0 };
/** As far as a pinch may zoom (a little more while the fingers are down). */
export const MAX_ZOOM = 4;
/** A double tap zooms this far, about the tapped point. */
export const DOUBLE_TAP_ZOOM = 2.5;
/** Zoomed in at all (past the fitted size): the pager stops so a drag moves the photo. */
export const ZOOMED_ABOVE = 1.02;

/**
 * Where the viewer is, as one number so everything can follow a finger:
 * 0 the photo alone (buttons hidden), 1 the photo with the small bar,
 * 2 the text swiped up over the bar.
 */
export const STAGE_PHOTO = 0;
export const STAGE_BAR = 1;
export const STAGE_TEXT = 2;

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** The photo's drawn size inside `box` ("contain"). `aspect` is width / height; unknown (0) fills the box. */
export const containSize = (box: Size, aspect: number): Size => {
  if (!(aspect > 0) || box.width <= 0 || box.height <= 0) return box;
  return aspect > box.width / box.height
    ? { width: box.width, height: box.width / aspect }
    : { width: box.height * aspect, height: box.height };
};

/** The whole stage as a band. */
export const fullBand = (stage: Size): Band => ({ top: 0, bottom: stage.height });

/**
 * The zoom state that shows the whole photo inside `band`: centred in it,
 * made smaller when it wouldn't fit, never bigger. This is how the photo
 * makes room for the header and the bar.
 */
export const fitInBand = (stage: Size, aspect: number, band: Band): ZoomState => {
  const drawn = containSize(stage, aspect);
  const height = Math.max(1, band.bottom - band.top);
  const zoom = Math.min(1, height / Math.max(1, drawn.height));
  return { zoom, x: 0, y: (band.top + band.bottom) / 2 - stage.height / 2 };
};

/** Zoomed in past the fitted size (`fit`): the photo can be dragged, the pager stops. */
export const isZoomedIn = (s: ZoomState, fit: ZoomState): boolean => s.zoom > fit.zoom * ZOOMED_ABOVE;

export interface PanRange {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/**
 * Where the photo may be moved at `zoom`: a side smaller than the band stays
 * centred in it; a bigger side may move until its edge meets the band's.
 */
export const panRange = (stage: Size, aspect: number, zoom: number, band: Band): PanRange => {
  const drawn = containSize(stage, aspect);
  const spanX = Math.max(0, (drawn.width * zoom - stage.width) / 2);
  const height = Math.max(0, band.bottom - band.top);
  const spanY = Math.max(0, (drawn.height * zoom - height) / 2);
  const midY = (band.top + band.bottom) / 2 - stage.height / 2;
  return { minX: -spanX, maxX: spanX, minY: midY - spanY, maxY: midY + spanY };
};

/** Past a limit the photo follows the finger a third as far, so the edge is felt. */
export const rubberBand = (v: number, lo: number, hi: number): number => {
  if (v > hi) return hi + (v - hi) / 3;
  if (v < lo) return lo + (v - lo) / 3;
  return v;
};

/** How far a drag went past the left or right edge (negative: past the right edge, so toward the next photo). */
export const overshootX = (x: number, range: PanRange): number =>
  x > range.maxX ? x - range.maxX : x < range.minX ? x - range.minX : 0;

/** Zoom to `zoom` about `focal`: the bit of photo under it stays under it. */
export const zoomAbout = (from: ZoomState, zoom: number, focal: Point, stage: Size): ZoomState => {
  const cx = stage.width / 2;
  const cy = stage.height / 2;
  const k = zoom / from.zoom;
  return {
    zoom,
    x: focal.x - cx - (focal.x - cx - from.x) * k,
    y: focal.y - cy - (focal.y - cy - from.y) * k,
  };
};

/**
 * Two fingers: the zoom grows by `scale` since they touched down, and the bit
 * of photo that was under their middle (`startFocal`) follows it to `focal`,
 * so a pinch can move the photo too.
 */
export const pinchTo = (base: ZoomState, scale: number, startFocal: Point, focal: Point, stage: Size): ZoomState => {
  const zoomed = zoomAbout(base, base.zoom * scale, startFocal, stage);
  return { zoom: zoomed.zoom, x: zoomed.x + focal.x - startFocal.x, y: zoomed.y + focal.y - startFocal.y };
};

/** While the fingers are down the zoom may go a little past its limits, and no further. */
export const softZoom = (zoom: number, fitZoom: number): number => {
  if (zoom > MAX_ZOOM) return MAX_ZOOM + (zoom - MAX_ZOOM) / 4;
  const low = fitZoom * 0.75;
  return zoom < low ? low - (low - zoom) / 4 : zoom;
};

/** Keep a zoom state's position inside what its zoom allows. */
export const clampToBand = (s: ZoomState, stage: Size, aspect: number, band: Band): ZoomState => {
  const r = panRange(stage, aspect, s.zoom, band);
  return { zoom: s.zoom, x: clamp(s.x, r.minX, r.maxX), y: clamp(s.y, r.minY, r.maxY) };
};

/**
 * Where a pinch lets go: back to the fitted photo when it is barely zoomed
 * in (or zoomed out past it), else a zoom up to MAX_ZOOM (about `focal`
 * when it went past the top) with the photo moved back inside its range.
 */
export const settle = (s: ZoomState, stage: Size, aspect: number, band: Band, focal?: Point): ZoomState => {
  const fit = fitInBand(stage, aspect, band);
  if (!isZoomedIn(s, fit)) return fit;
  const capped =
    s.zoom > MAX_ZOOM ? zoomAbout(s, MAX_ZOOM, focal ?? { x: stage.width / 2, y: stage.height / 2 }, stage) : s;
  return clampToBand(capped, stage, aspect, band);
};

/**
 * A double tap on a fitted photo: DOUBLE_TAP_ZOOM about the tapped point (or
 * half as much again, for a photo that already fills more than that), kept
 * inside the range.
 */
export const doubleTapZoom = (from: ZoomState, focal: Point, stage: Size, aspect: number, band: Band): ZoomState =>
  settle(zoomAbout(from, Math.max(DOUBLE_TAP_ZOOM, from.zoom * 1.5), focal, stage), stage, aspect, band);

/** Where a fling carries the photo: a short glide in the finger's direction, kept inside the range. */
export const glide = (s: ZoomState, velocity: Point, stage: Size, aspect: number, band: Band): ZoomState => {
  const GLIDE_S = 0.18;
  return clampToBand({ zoom: s.zoom, x: s.x + velocity.x * GLIDE_S, y: s.y + velocity.y * GLIDE_S }, stage, aspect, band);
};

/**
 * A drag that pulls a zoomed photo this far past its side edge (a share of
 * the stage's width), or flings it past the edge, moves on to the photo
 * beside it.
 */
export const SWIPE_PAST_SHARE = 0.18;
export const SWIPE_PAST_SPEED = 900;

/** -1 for the photo before, 1 for the next one, 0 to stay. `overshoot` is how far the finger went past the edge. */
export const swipePast = (overshoot: number, velocityX: number, stageWidth: number): -1 | 0 | 1 => {
  if (overshoot === 0) return 0;
  const far = Math.abs(overshoot) > stageWidth * SWIPE_PAST_SHARE;
  const fast = Math.abs(velocityX) > SWIPE_PAST_SPEED && Math.sign(velocityX) === Math.sign(overshoot);
  if (!far && !fast) return 0;
  return overshoot > 0 ? -1 : 1;
};

// ─── Swiping between the photo, the bar and the text ─────────────────────────

/** Distance along the swipe for a stage value: 0..1 moves the bar (`bar` px), 1..2 the text (`text` px). */
const trackOf = (stage: number, bar: number, text: number): number =>
  stage <= 1 ? stage * bar : bar + (stage - 1) * text;

const stageOf = (track: number, bar: number, text: number): number =>
  track <= bar ? track / Math.max(1, bar) : 1 + (track - bar) / Math.max(1, text);

/**
 * The stage value while a finger drags `dy` px (up is negative) from
 * `start`: the bar and the text follow the finger, 1:1.
 */
export const stageAfterDrag = (start: number, dy: number, bar: number, text: number, max: number): number => {
  const track = trackOf(start, bar, text) - dy;
  return stageOf(clamp(track, 0, trackOf(max, bar, text)), bar, text);
};

/** A swipe this fast (px/s) goes one step on, however short it was. */
export const FLICK_SPEED = 500;

/** Where a swipe lets go: a flick moves one step its way, a slow drag the nearest step. */
export const snapStage = (stage: number, velocityY: number, max: number): number => {
  if (velocityY < -FLICK_SPEED) return Math.min(max, Math.floor(stage + 1e-6) + 1);
  if (velocityY > FLICK_SPEED) return Math.max(0, Math.ceil(stage - 1e-6) - 1);
  return clamp(Math.round(stage), 0, max);
};

/** A tap on the photo: the text closes to the bar, the bar hides, a hidden bar comes back. */
export const stageAfterTap = (stage: number): number =>
  stage >= STAGE_TEXT ? STAGE_BAR : stage >= STAGE_BAR ? STAGE_PHOTO : STAGE_BAR;

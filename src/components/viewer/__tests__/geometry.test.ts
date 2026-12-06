/**
 * The viewer's arithmetic: fitting the photo into the room the header and the
 * bar leave, zooming about a point, how far a zoomed photo may move, and
 * where a swipe between the photo, the bar and the text lets go.
 *
 * The stage is 400 × 800 and the photo a portrait 3:4 (aspect 0.75), so it
 * is drawn 400 × 533⅓ when it fills the stage.
 */
import {
  DOUBLE_TAP_ZOOM,
  MAX_ZOOM,
  REST,
  STAGE_BAR,
  STAGE_PHOTO,
  STAGE_TEXT,
  clampToBand,
  containSize,
  doubleTapZoom,
  fitInBand,
  fullBand,
  glide,
  isZoomedIn,
  overshootX,
  panRange,
  pinchTo,
  rubberBand,
  settle,
  snapStage,
  softZoom,
  stageAfterDrag,
  stageAfterTap,
  swipePast,
  zoomAbout,
} from '../geometry';

const STAGE = { width: 400, height: 800 };
const PORTRAIT = 0.75;
const FULL = fullBand(STAGE);
const BAR = { top: 100, bottom: 500 };

describe('fitting the photo', () => {
  it('draws the photo whole inside the stage ("contain")', () => {
    expect(containSize(STAGE, PORTRAIT)).toEqual({ width: 400, height: 400 / 0.75 });
    expect(containSize(STAGE, 2)).toEqual({ width: 400, height: 200 });
    expect(containSize(STAGE, 0.25)).toEqual({ width: 200, height: 800 });
    // Not loaded yet: it fills the stage.
    expect(containSize(STAGE, 0)).toEqual(STAGE);
  });

  it('fits the photo between the header and the bar, centred, never bigger', () => {
    expect(fitInBand(STAGE, PORTRAIT, FULL)).toEqual({ zoom: 1, x: 0, y: 0 });
    // 533⅓ tall into a 400 band: three quarters the size, centred on the band.
    const fit = fitInBand(STAGE, PORTRAIT, BAR);
    expect(fit.zoom).toBeCloseTo(0.75);
    expect(fit.y).toBe(-100);
    // A wide photo already fits: it only moves to the band's middle.
    expect(fitInBand(STAGE, 2, BAR)).toEqual({ zoom: 1, x: 0, y: -100 });
  });

  it('is zoomed in only past the fitted size', () => {
    const fit = fitInBand(STAGE, PORTRAIT, BAR);
    expect(isZoomedIn(fit, fit)).toBe(false);
    expect(isZoomedIn({ ...fit, zoom: fit.zoom * 1.01 }, fit)).toBe(false);
    expect(isZoomedIn({ ...fit, zoom: fit.zoom * 1.1 }, fit)).toBe(true);
  });
});

describe('moving a zoomed photo', () => {
  it('keeps a side smaller than the band centred, and lets a bigger side reach the band’s edges', () => {
    const once = panRange(STAGE, PORTRAIT, 1, FULL);
    expect([once.minX, once.maxX, once.minY, once.maxY].map(v => v + 0)).toEqual([0, 0, 0, 0]);
    const twice = panRange(STAGE, PORTRAIT, 2, FULL);
    expect(twice.maxX).toBe(200);
    expect(twice.maxY).toBeCloseTo(133.33, 1);
    // Above the bar: centred on the band, and it can go up until its bottom edge meets the bar.
    const above = panRange(STAGE, PORTRAIT, 2, BAR);
    expect(above.minY).toBeCloseTo(-433.33, 1);
    expect(above.maxY).toBeCloseTo(233.33, 1);
  });

  it('gives a little past the edge, and says how far past the side it went', () => {
    expect(rubberBand(50, -100, 100)).toBe(50);
    expect(rubberBand(160, -100, 100)).toBe(120);
    expect(rubberBand(-160, -100, 100)).toBe(-120);
    const range = panRange(STAGE, PORTRAIT, 2, FULL);
    expect(overshootX(150, range)).toBe(0);
    expect(overshootX(260, range)).toBe(60);
    expect(overshootX(-260, range)).toBe(-60);
  });

  it('keeps a position inside what its zoom allows', () => {
    const s = clampToBand({ zoom: 2, x: 500, y: -500 }, STAGE, PORTRAIT, FULL);
    expect(s.x).toBe(200);
    expect(s.y).toBeCloseTo(-133.33, 1);
  });

  it('glides a little way after a fling, inside the edges', () => {
    expect(glide({ zoom: 2, x: 0, y: 0 }, { x: 1000, y: 0 }, STAGE, PORTRAIT, FULL).x).toBeCloseTo(180);
    expect(glide({ zoom: 2, x: 100, y: 0 }, { x: 4000, y: 0 }, STAGE, PORTRAIT, FULL).x).toBe(200);
  });

  it('moves on to the next photo when pulled far, or flung, past the side edge', () => {
    expect(swipePast(-100, 0, 400)).toBe(1);
    expect(swipePast(100, 0, 400)).toBe(-1);
    expect(swipePast(-30, -1000, 400)).toBe(1);
    // A fling back toward the photo, or a small pull, stays.
    expect(swipePast(-30, 1000, 400)).toBe(0);
    expect(swipePast(-30, 0, 400)).toBe(0);
    expect(swipePast(0, -3000, 400)).toBe(0);
  });
});

describe('zooming', () => {
  it('zooms about a point: what was under it stays under it', () => {
    const z = zoomAbout(REST, 2, { x: 300, y: 400 }, STAGE);
    expect(z).toEqual({ zoom: 2, x: -100, y: 0 });
    // The photo point 100 px right of the centre is drawn at 200 + 2 × 100 − 100 = 300.
    expect(200 + 2 * 100 + z.x).toBe(300);
  });

  it('follows the fingers while pinching', () => {
    const s = pinchTo(REST, 2, { x: 300, y: 400 }, { x: 320, y: 380 }, STAGE);
    expect(s).toEqual({ zoom: 2, x: -80, y: -20 });
  });

  it('gives a little past its limits while the fingers are down', () => {
    expect(softZoom(2, 1)).toBe(2);
    expect(softZoom(MAX_ZOOM + 4, 1)).toBe(MAX_ZOOM + 1);
    expect(softZoom(0.5, 1)).toBeCloseTo(0.75 - 0.25 / 4);
  });

  it('settles back to the fitted photo when barely zoomed, or zoomed out past it', () => {
    expect(settle({ zoom: 1.01, x: 5, y: 5 }, STAGE, PORTRAIT, FULL)).toEqual({ zoom: 1, x: 0, y: 0 });
    const fit = fitInBand(STAGE, PORTRAIT, BAR);
    expect(settle({ zoom: 0.5, x: 0, y: 0 }, STAGE, PORTRAIT, BAR)).toEqual(fit);
  });

  it('settles at the zoom limit, about the fingers, inside the edges', () => {
    expect(settle({ zoom: 6, x: 0, y: 0 }, STAGE, PORTRAIT, FULL)).toEqual({ zoom: MAX_ZOOM, x: 0, y: 0 });
    const s = settle({ zoom: 2, x: 500, y: -500 }, STAGE, PORTRAIT, FULL);
    expect(s.zoom).toBe(2);
    expect(s.x).toBe(200);
  });

  it('double tap zooms about the tapped point', () => {
    const s = doubleTapZoom(REST, { x: 300, y: 400 }, STAGE, PORTRAIT, FULL);
    expect(s).toEqual({ zoom: DOUBLE_TAP_ZOOM, x: -150, y: 0 });
    // Near a corner it stays inside the edges.
    const corner = doubleTapZoom(REST, { x: 400, y: 0 }, STAGE, PORTRAIT, FULL);
    expect(corner.x).toBe(-panRange(STAGE, PORTRAIT, DOUBLE_TAP_ZOOM, FULL).maxX);
    expect(corner.y).toBeCloseTo(panRange(STAGE, PORTRAIT, DOUBLE_TAP_ZOOM, FULL).maxY);
  });
});

describe('swiping between the photo, the bar and the text', () => {
  it('follows the finger: the bar over its height, then the text over its own', () => {
    expect(stageAfterDrag(STAGE_BAR, -100, 200, 400, STAGE_TEXT)).toBeCloseTo(1.25);
    expect(stageAfterDrag(STAGE_BAR, 100, 200, 400, STAGE_TEXT)).toBeCloseTo(0.5);
    expect(stageAfterDrag(STAGE_BAR, 300, 200, 400, STAGE_TEXT)).toBe(STAGE_PHOTO);
    expect(stageAfterDrag(STAGE_PHOTO, -900, 200, 400, STAGE_TEXT)).toBe(STAGE_TEXT);
    // No words: the bar is as far as it goes.
    expect(stageAfterDrag(STAGE_BAR, -1000, 200, 400, STAGE_BAR)).toBe(STAGE_BAR);
  });

  it('lets go at the nearest step, or one step on after a flick', () => {
    expect(snapStage(1.3, 0, STAGE_TEXT)).toBe(1);
    expect(snapStage(1.6, 0, STAGE_TEXT)).toBe(2);
    expect(snapStage(1.1, -600, STAGE_TEXT)).toBe(2);
    expect(snapStage(1, -600, STAGE_TEXT)).toBe(2);
    expect(snapStage(1, 600, STAGE_TEXT)).toBe(0);
    expect(snapStage(1.9, 600, STAGE_TEXT)).toBe(1);
    expect(snapStage(2, -600, STAGE_TEXT)).toBe(2);
    expect(snapStage(1, -600, STAGE_BAR)).toBe(1);
  });

  it('a tap closes the text, hides the bar, and brings it back', () => {
    expect(stageAfterTap(STAGE_TEXT)).toBe(STAGE_BAR);
    expect(stageAfterTap(STAGE_BAR)).toBe(STAGE_PHOTO);
    expect(stageAfterTap(STAGE_PHOTO)).toBe(STAGE_BAR);
  });
});

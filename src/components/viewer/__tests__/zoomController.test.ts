/**
 * How one photo zooms: the fitted photo is taken over without a jump when a
 * pinch starts, letting go below the fitted size hands it back to the
 * stage, double tap zooms in and out, a zoomed photo drags inside its edges
 * and moves on past them.
 *
 * Stage 400 × 800, a portrait 3:4 photo. At stage 1 the photo fits the band
 * 100–500 (above the bar): three quarters the size, 100 px up.
 */
import { Animated } from 'react-native';
import { DOUBLE_TAP_ZOOM } from '../geometry';
import { SHARP_ABOVE, ZoomEnv, ZoomEvents, ZoomValues, createZoomController } from '../zoomController';

const valueOf = (v: Animated.Value): number => (v as unknown as { __getValue: () => number }).__getValue();

const setup = (over: Partial<ZoomEnv> = {}, swipePastResult = false) => {
  const values: ZoomValues = {
    zoom: new Animated.Value(1),
    x: new Animated.Value(0),
    y: new Animated.Value(0),
    fitOn: new Animated.Value(1),
  };
  const env: ZoomEnv = {
    size: { width: 400, height: 800 },
    aspect: 0.75,
    bands: [
      { top: 0, bottom: 800 },
      { top: 100, bottom: 500 },
      { top: 100, bottom: 300 },
    ],
    stageNow: 1,
    reduceMotion: true,
    ...over,
  };
  const events = {
    onZoomedChange: jest.fn(),
    onSharpChange: jest.fn(),
    onSwipePast: jest.fn(() => swipePastResult),
  } satisfies ZoomEvents;
  const zoom = createZoomController(values, () => env, () => events);
  const drawn = () => ({
    zoom: valueOf(values.zoom),
    x: valueOf(values.x),
    y: valueOf(values.y),
    fitOn: valueOf(values.fitOn),
  });
  return { zoom, values, env, events, drawn };
};

describe('createZoomController', () => {
  it('starts out following the stage, fitted', () => {
    const { zoom, drawn } = setup();
    expect(drawn()).toEqual({ zoom: 1, x: 0, y: 0, fitOn: 1 });
    expect(zoom.isZoomed()).toBe(false);
    expect(zoom.state().zoom).toBeCloseTo(0.75);
    expect(zoom.state().y).toBe(-100);
  });

  it('takes the fitted photo over when a pinch starts, so nothing jumps', () => {
    const { zoom, drawn } = setup();
    zoom.pinchStart({ x: 200, y: 300 }, 1);
    const d = drawn();
    expect(d.fitOn).toBe(0);
    expect(d.zoom).toBeCloseTo(0.75);
    expect(d.y).toBe(-100);
  });

  it('pinches about the fingers and stays zoomed in', () => {
    const { zoom, drawn, events } = setup();
    zoom.pinchStart({ x: 200, y: 300 }, 1);
    zoom.pinchUpdate({ x: 200, y: 300 }, 2);
    expect(drawn().zoom).toBeCloseTo(1.5);
    // The photo point under the fingers (the band's middle) stays there.
    expect(drawn().y).toBe(-100);
    zoom.pinchEnd();
    expect(zoom.isZoomed()).toBe(true);
    expect(events.onZoomedChange).toHaveBeenCalledWith(true);
    // 1.5 is not far enough in to read the photo again.
    expect(events.onSharpChange).not.toHaveBeenCalled();
  });

  it('measures the pinch from where it was recognised, not where the fingers first touched', () => {
    const { zoom, drawn } = setup();
    zoom.pinchStart({ x: 200, y: 300 }, 1.1);
    zoom.pinchUpdate({ x: 200, y: 300 }, 1.1);
    expect(drawn().zoom).toBeCloseTo(0.75);
  });

  it('lets go below the fitted size: glides back and follows the stage again', () => {
    const { zoom, drawn, events } = setup();
    zoom.pinchStart({ x: 200, y: 300 }, 1);
    zoom.pinchUpdate({ x: 200, y: 300 }, 0.5);
    zoom.pinchEnd();
    expect(drawn()).toEqual({ zoom: 1, x: 0, y: 0, fitOn: 1 });
    expect(zoom.isZoomed()).toBe(false);
    expect(events.onZoomedChange).not.toHaveBeenCalled();
  });

  it('double tap zooms in about the tapped point and reads a sharper copy; again zooms out', () => {
    const { zoom, drawn, events } = setup({ stageNow: 0 });
    zoom.doubleTap({ x: 300, y: 400 });
    expect(drawn()).toEqual({ zoom: DOUBLE_TAP_ZOOM, x: -150, y: 0, fitOn: 0 });
    expect(DOUBLE_TAP_ZOOM).toBeGreaterThan(SHARP_ABOVE);
    expect(events.onSharpChange).toHaveBeenLastCalledWith(true);
    expect(events.onZoomedChange).toHaveBeenLastCalledWith(true);

    zoom.doubleTap({ x: 300, y: 400 });
    expect(drawn()).toEqual({ zoom: 1, x: 0, y: 0, fitOn: 1 });
    expect(events.onSharpChange).toHaveBeenLastCalledWith(false);
    expect(events.onZoomedChange).toHaveBeenLastCalledWith(false);
  });

  it('drags a zoomed photo with some give at the edge, then settles inside it', () => {
    const { zoom, drawn, events } = setup({ stageNow: 0 });
    zoom.doubleTap({ x: 200, y: 400 });
    zoom.panStart();
    zoom.panUpdate(500, 0);
    // The edge is 300 px out at 2.5×: the 200 px past it count a third.
    expect(drawn().x).toBeCloseTo(300 + 200 / 3);
    zoom.panEnd(500, { x: 0, y: 0 });
    // Pulled far past the side: it asked to move on (the first photo: it can't).
    expect(events.onSwipePast).toHaveBeenCalledWith(-1);
    expect(drawn().x).toBe(300);
    expect(zoom.isZoomed()).toBe(true);
  });

  it('glides after a fling', () => {
    const { zoom, drawn } = setup({ stageNow: 0 });
    zoom.doubleTap({ x: 200, y: 400 });
    zoom.panStart();
    zoom.panUpdate(50, 0);
    zoom.panEnd(50, { x: 1000, y: 0 });
    expect(drawn().x).toBeCloseTo(230);
  });

  it('moves on past the side edge and fits again', () => {
    const { zoom, drawn, events } = setup({ stageNow: 0 }, true);
    zoom.doubleTap({ x: 200, y: 400 });
    zoom.panStart();
    zoom.panUpdate(-500, 0);
    zoom.panEnd(-500, { x: -800, y: 0 });
    expect(events.onSwipePast).toHaveBeenCalledWith(1);
    expect(drawn()).toEqual({ zoom: 1, x: 0, y: 0, fitOn: 1 });
    expect(zoom.isZoomed()).toBe(false);
  });

  it('fits again at once when reset (the page scrolled away)', () => {
    const { zoom, drawn, events } = setup();
    zoom.doubleTap({ x: 200, y: 300 });
    expect(zoom.isZoomed()).toBe(true);
    zoom.reset();
    expect(drawn()).toEqual({ zoom: 1, x: 0, y: 0, fitOn: 1 });
    expect(events.onZoomedChange).toHaveBeenLastCalledWith(false);
  });

  it('leaves a zoomed photo where it is when the buttons hide', () => {
    const { zoom, drawn, env } = setup();
    zoom.doubleTap({ x: 200, y: 300 });
    const before = drawn();
    env.stageNow = 0;
    expect(drawn()).toEqual(before);
    expect(zoom.state()).toEqual({ zoom: before.zoom, x: before.x, y: before.y });
  });

  it('glides when motion is allowed, and hands the photo back once there', () => {
    // The glide runs on the native driver: in Jest only its end arrives, which is what this checks.
    jest.useFakeTimers();
    try {
      const { zoom, drawn } = setup({ reduceMotion: false, stageNow: 0 });
      zoom.doubleTap({ x: 200, y: 400 });
      expect(zoom.isZoomed()).toBe(true);
      expect(zoom.state()).toEqual({ zoom: DOUBLE_TAP_ZOOM, x: 0, y: 0 });
      jest.advanceTimersByTime(1000);
      zoom.doubleTap({ x: 200, y: 400 });
      // Still gliding back: zoomed until it gets there.
      expect(zoom.isZoomed()).toBe(true);
      expect(drawn().fitOn).toBe(0);
      jest.advanceTimersByTime(1000);
      expect(drawn()).toEqual({ zoom: 1, x: 0, y: 0, fitOn: 1 });
      expect(zoom.isZoomed()).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });
});

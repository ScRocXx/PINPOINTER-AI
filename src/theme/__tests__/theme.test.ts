import { Colors, Paints, Places, Tints } from '../colors';
import { Duration, motionDuration, Stagger, staggerDelay } from '../motion';
import { Elevation, Touch } from '../tokens';
import { isSignVariant, MAX_FONT_SCALE, MAX_SIGN_SCALE, SIGN_MIN_SIZE, Type, TypeVariant } from '../typography';

/** WCAG relative luminance of a #RRGGBB colour. */
const luminance = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map(i => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const contrast = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe('colours', () => {
  const textPairs: Array<[string, string, string]> = [
    ['text on canvas', Colors.text, Colors.canvas],
    ['text on sunken', Colors.text, Colors.sunken],
    ['textSecondary on canvas', Colors.textSecondary, Colors.canvas],
    ['textSecondary on sunken', Colors.textSecondary, Colors.sunken],
    ['textMuted on canvas', Colors.textMuted, Colors.canvas],
    ['textMuted on sunken', Colors.textMuted, Colors.sunken],
    ['onPrimary on primary', Colors.onPrimary, Colors.primary],
    ['text on primarySoft', Colors.text, Colors.primarySoft],
    ['onFind on find', Colors.onFind, Colors.find],
    ['text on marker', Colors.text, Colors.marker],
    ['success on canvas', Colors.success, Colors.canvas],
    ['danger on canvas', Colors.danger, Colors.canvas],
    ['danger on sunken', Colors.danger, Colors.sunken],
    ['onPrimary on danger', Colors.onPrimary, Colors.danger],
    ['onNight on night', Colors.onNight, Colors.night],
    ['onNightMuted on night', Colors.onNightMuted, Colors.night],
  ];

  it.each(textPairs)('%s passes 4.5:1', (_name, fg, bg) => {
    expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
  });

  // Words on paint are always ink, and must be very easy to read.
  it.each(Object.entries(Paints))('ink on %s paint passes 7:1 (AAA)', (_name, paint) => {
    expect(paint.ink).toBe(Colors.text);
    expect(contrast(paint.ink, paint.bg)).toBeGreaterThanOrEqual(7);
  });

  it('every place has its own paint', () => {
    const paints = Object.values(Places).map(p => p.bg);
    expect(new Set(paints).size).toBe(paints.length);
  });

  it('the six boxes on Home all look different', () => {
    const boxes = [Tints.id, Tints.bill, Tints.medicine, Tints.bank, Tints.screenshot, Tints.family].map(t => t.bg);
    expect(new Set(boxes).size).toBe(6);
  });

  it('field borders are visible (3:1 on white)', () => {
    expect(contrast(Colors.lineStrong, Colors.surface)).toBeGreaterThanOrEqual(3);
  });

  it('the red pen shows on the page and on the yellow awning (3:1)', () => {
    [Colors.canvas, Places.home.bg].forEach(bg => expect(contrast(Colors.find, bg)).toBeGreaterThanOrEqual(3));
  });
});

describe('type scale', () => {
  it.each(Object.entries(Type))('%s is at least 16sp with 1.2x line height', (_name, style) => {
    expect(style.fontSize).toBeGreaterThanOrEqual(16);
    expect(style.lineHeight / style.fontSize).toBeGreaterThanOrEqual(1.2);
  });

  it('body text is 18sp with room for matras', () => {
    expect(Type.body.fontSize).toBe(18);
    expect(Type.body.lineHeight / Type.body.fontSize).toBeGreaterThanOrEqual(1.4);
  });

  it('the signboard face is never set small', () => {
    (Object.keys(Type) as TypeVariant[]).filter(isSignVariant).forEach(v => expect(Type[v].fontSize).toBeGreaterThanOrEqual(SIGN_MIN_SIZE));
  });

  it('never sets fontWeight next to a font family', () => {
    Object.values(Type).forEach(style => expect(style).not.toHaveProperty('fontWeight'));
  });

  it('caps font scaling at 1.5x', () => {
    expect(MAX_FONT_SCALE).toBe(1.5);
    expect(MAX_SIGN_SCALE).toBeLessThan(MAX_FONT_SCALE);
  });
});

describe('tokens and motion', () => {
  it('touch targets are never under 48dp', () => {
    expect(Touch.min).toBeGreaterThanOrEqual(48);
    expect(Touch.comfortable).toBeGreaterThanOrEqual(56);
  });

  it('only floating things have a shadow', () => {
    expect(Elevation.none).toEqual({});
    expect(typeof Elevation.raised.boxShadow).toBe('string');
  });

  it('motionDuration turns animations off with Reduce Motion', () => {
    expect(motionDuration(Duration.base, false)).toBe(Duration.base);
    expect(motionDuration(Duration.base, true)).toBe(0);
  });

  it('staggerDelay steps evenly and stops after 8 items', () => {
    expect(staggerDelay(0)).toBe(0);
    expect(staggerDelay(1)).toBe(Stagger.step);
    expect(staggerDelay(3)).toBe(3 * Stagger.step);
    expect(staggerDelay(50)).toBe(Stagger.max * Stagger.step);
    expect(staggerDelay(-2)).toBe(0);
  });
});

import { Easing } from 'react-native';

/**
 * Motion tokens. The shop moves like real things: awnings drop and settle,
 * boxes land on the shelf, photos pop up, the pen draws. Rules:
 * - Things arrive with weight (springs) and leave quickly (timing).
 * - One thing at a time is the star of a screen; the rest just rises in.
 * - Loops only while work is running (listening, reading). The pin's idle
 *   glances stop by themselves after a few seconds, to save battery.
 * - `useNativeDriver: true` for everything except the pen line.
 * - Reduce Motion (Android "Remove animations") shows the end state at once:
 *   use `useReducedMotion()` and `motionDuration()`.
 */
export const Duration = {
  press: 90, // press feedback
  quick: 160, // chips, fades, toasts
  base: 260, // results, lists
  slow: 420, // a photo opening
  pen: 520, // the red pen circling something
} as const;

export const Ease = {
  /** Entering and moving: fast start, soft landing. */
  standard: Easing.bezier(0.2, 0, 0, 1),
  /** Leaving the screen. */
  exit: Easing.bezier(0.3, 0, 1, 1),
  /** A pen stroke: quick through the middle, slowing to close the loop. */
  pen: Easing.bezier(0.45, 0.05, 0.25, 1),
  linear: Easing.linear,
} as const;

/** `Animated.spring` configs. */
export const Spring = {
  press: { damping: 15, stiffness: 340, mass: 1 },
  gentle: { damping: 18, stiffness: 220, mass: 1 },
  /** Awnings and tabs: drop, overshoot once, settle. */
  drop: { damping: 13, stiffness: 190, mass: 1 },
  /** Photos popping out of a box, the pin landing. */
  pop: { damping: 10, stiffness: 200, mass: 0.9 },
  /** Photos on the string: a slow swing. */
  swing: { damping: 5, stiffness: 60, mass: 1 },
} as const;

/** Staggered lists: 45ms between items, only the first 8 animate. */
export const Stagger = { step: 45, max: 8 } as const;

/** Scale of a pressed card or button. */
export const PRESS_SCALE = 0.96;

/** Duration to use, given the user's Reduce Motion setting. */
export const motionDuration = (ms: number, reduceMotion: boolean): number =>
  reduceMotion ? 0 : ms;

/** Delay for the item at `index` in a staggered list. */
export const staggerDelay = (index: number): number =>
  Math.min(Math.max(index, 0), Stagger.max) * Stagger.step;

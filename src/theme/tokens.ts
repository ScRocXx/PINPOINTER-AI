import { ViewStyle } from 'react-native';

/** Spacing on a 4dp grid. */
export const Space = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
  huge: 40,
} as const;

/** Left and right padding of every screen. */
export const GUTTER = Space.xl;

/** Corner radii. Painted things have nearly square corners; tappable things are rounder. */
export const Radius = {
  xs: 6, // photos, boxes, tags
  sm: 12, // result photos, notes
  md: 16, // buttons, the search field
  lg: 26, // sheets
  pill: 999, // chips, round buttons
} as const;

/** Border widths. `ink` is the painted outline of fields and buttons. */
export const Stroke = {
  hair: 1,
  chip: 1.5,
  ink: 2.5,
} as const;

/**
 * Touch targets. Main actions are 60dp (bigger than Android's 48dp, for
 * unsteady hands); nothing tappable is smaller than 48dp.
 */
export const Touch = {
  min: 48,
  comfortable: 60,
  fab: 66,
} as const;

/** Extra hit area for small visuals inside a 48dp+ target. */
export const HIT_SLOP = { top: 12, bottom: 12, left: 12, right: 12 } as const;

/**
 * Paint is flat. Only things that float over the page (sheets, toasts, the
 * notice above the tab bar) have a shadow, and only one kind.
 */
export const Elevation: Record<'none' | 'raised', ViewStyle> = {
  none: {},
  raised: { boxShadow: '0px 6px 20px rgba(29, 23, 18, 0.2)' },
};

/** Fixed sizes shared by several screens. */
export const Layout = {
  tabBarHeight: 74, // plus the bottom safe-area inset
  headerHeight: 60,
  searchFieldHeight: 66,
  thumbnail: 112,
  /** How far the awning's scallops hang over the page. */
  scallop: 13,
} as const;

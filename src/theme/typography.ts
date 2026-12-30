import { TextStyle } from 'react-native';

/**
 * Two typefaces, both with matching Latin and Devanagari (SIL Open Font
 * License), so "आधार / Aadhaar" sits on one baseline:
 *
 * - Rozha One (Indian Type Foundry): the signboard. Big headings, box names
 *   and numbers only, never below 22sp, because its thin strokes need size.
 * - Mukta (Ek Type): everything people read.
 *
 * The TTFs live in android/app/src/main/assets/fonts/, where Android finds
 * them by file name. Each weight is its own family, so never set
 * `fontWeight`: Android would fake-bold an already bold face.
 */
export const Fonts = {
  sign: 'RozhaOne-Regular',
  regular: 'Mukta-Regular',
  semibold: 'Mukta-SemiBold',
  bold: 'Mukta-Bold',
  extrabold: 'Mukta-ExtraBold',
} as const;

/** The smallest size the signboard face may be set in. */
export const SIGN_MIN_SIZE = 22;

/**
 * Type scale. Rules:
 * - No readable text below 16sp, anywhere.
 * - Line height at least 1.4x for reading text so Hindi matras never clip.
 */
export const Type = {
  // The signboard
  hero: { fontFamily: Fonts.sign, fontSize: 38, lineHeight: 48 },
  display: { fontFamily: Fonts.sign, fontSize: 33, lineHeight: 43 },
  title: { fontFamily: Fonts.sign, fontSize: 28, lineHeight: 38 },
  heading: { fontFamily: Fonts.sign, fontSize: 24, lineHeight: 34 },
  sign: { fontFamily: Fonts.sign, fontSize: 22, lineHeight: 30 },
  numeral: { fontFamily: Fonts.sign, fontSize: 52, lineHeight: 64 },
  // Reading
  body: { fontFamily: Fonts.regular, fontSize: 18, lineHeight: 27 },
  bodyStrong: { fontFamily: Fonts.bold, fontSize: 18, lineHeight: 26 },
  button: { fontFamily: Fonts.bold, fontSize: 19, lineHeight: 27 },
  label: { fontFamily: Fonts.semibold, fontSize: 16, lineHeight: 23 },
  labelStrong: { fontFamily: Fonts.bold, fontSize: 16, lineHeight: 23 },
  small: { fontFamily: Fonts.regular, fontSize: 16, lineHeight: 23 },
} as const satisfies Record<string, TextStyle>;

export type TypeVariant = keyof typeof Type;

/**
 * Text follows the phone's font size setting, capped so a 2x system size
 * doesn't break layouts. 1.5x of 18sp is 27sp.
 */
export const MAX_FONT_SCALE = 1.5;

/** Signboard text is already big: it grows less, so headings don't fill the page. */
export const MAX_SIGN_SCALE = 1.2;

/** True for variants set in the signboard face. */
export const isSignVariant = (variant: TypeVariant): boolean => Type[variant].fontFamily === Fonts.sign;

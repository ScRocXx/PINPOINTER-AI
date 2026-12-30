/**
 * Pinpointer colours: a painted shop.
 *
 * The app is a corner shop whose keeper finds anything you name. Flat,
 * bright signboard paint, near-black ink, white paper, and one red: the pin,
 * and the pen it circles things with. No gradients, no blur, no tinted
 * greys, so it is cheap to draw and easy to read in sunlight.
 *
 * Two rules keep it legible for older eyes:
 * - On paint, words are always ink (8:1 or better on every paint).
 * - Red means "find": the mic, the pin, the pen ring, progress. Nothing else.
 */

/** Raw swatches. Screens use the semantic names below, not these. */
export const Palette = {
  ink: '#1D1712',
  ink700: '#4B423A',
  ink500: '#675D54',
  ink300: '#8C8177',
  ink200: '#DCD5CB',
  ink100: '#F3EFE8',
  white: '#FFFFFF',

  red: '#D62B1B',
  redDark: '#A91D10',
  maroon: '#8C1330',

  haldi: '#FFC91F', // turmeric yellow
  gulabi: '#FF8DB8', // rani pink
  neel: '#74BDF7', // washing-blue
  tota: '#5FCB8C', // parrot green
  santra: '#FF9447', // orange
  nimbu: '#C9DB4A', // lime

  marker: '#FFE16B', // the highlighter
  green700: '#0F6B41',
} as const;

/** Semantic colours. */
export const Colors = {
  // Surfaces
  canvas: Palette.white, // the page
  surface: Palette.white, // sheets, fields, cards
  sunken: Palette.ink100, // empty thumbnails, quiet buttons, tracks
  night: '#15100C', // photo viewer
  scrim: 'rgba(29,23,18,0.6)',

  // Text and icons
  text: Palette.ink, // 17.7:1 on white, 8:1+ on every paint
  textSecondary: Palette.ink700, // 9.8:1 on white
  textMuted: Palette.ink500, // 6.4:1 on white. Never on paint.
  onPrimary: Palette.white,
  onNight: Palette.white,
  onNightMuted: '#CFC7BD',

  // Lines
  line: Palette.ink200, // dividers (decorative)
  lineStrong: Palette.ink300, // chip borders, 3.8:1
  outline: Palette.ink, // the search field, secondary buttons

  // Actions are ink: the strongest contrast there is.
  primary: Palette.ink,
  primarySoft: Palette.haldi, // chosen things: ink on yellow

  // Finding: the pin, the pen, the mic, progress
  find: Palette.red, // white on it is 5:1
  findDeep: Palette.redDark, // the pin's shaded side
  onFind: Palette.white,
  marker: Palette.marker, // behind matched words, like a highlighter

  // "Important / ज़रूरी"
  star: Palette.haldi, // star fill, always outlined in ink

  // Status
  success: Palette.green700,
  danger: Palette.maroon,
} as const;

export type ColorName = keyof typeof Colors;

/** One colour of paint: the paint, its darker shade (inside a box, folds), and ink for words. */
export interface Paint {
  bg: string;
  /** The same paint in shade: box insides, awning stripes. Decoration only. */
  shade: string;
  /** The darkest version, for drawn details on labels. */
  deep: string;
  /** Words and icons on `bg`. */
  ink: string;
}

const paint = (bg: string, shade: string, deep: string): Paint => ({ bg, shade, deep, ink: Palette.ink });

export const Paints = {
  haldi: paint(Palette.haldi, '#F0AE00', '#7A4B00'),
  gulabi: paint(Palette.gulabi, '#F56A9F', '#7E0F42'),
  neel: paint(Palette.neel, '#4AA2E8', '#123A73'),
  tota: paint(Palette.tota, '#38B06C', '#0B4A31'),
  santra: paint(Palette.santra, '#F57520', '#7C2A06'),
  nimbu: paint(Palette.nimbu, '#AFC42A', '#3F4A08'),
  khaki: paint('#E6C89A', '#CDA669', '#5A3D12'), // brown file folders
  kagaz: paint(Palette.ink100, '#DCD5CB', '#4B423A'), // plain paper: nothing in it
} as const satisfies Record<string, Paint>;

/**
 * Every place in the app has its own paint, so people can find their way by
 * colour alone: yellow is home, pink is photos, orange is Scan, blue is
 * papers, green is settings. The awning, the tab and the first-run step all
 * use the same one.
 */
export const Places = {
  home: Paints.haldi,
  photos: Paints.gulabi,
  scan: Paints.santra,
  papers: Paints.neel,
  settings: Paints.tota,
} as const;

export type PlaceName = keyof typeof Places;

/** The paint of each kind of thing: Home's boxes, paper folders, result tiles. */
export const Tints = {
  id: Paints.tota,
  bill: Paints.haldi,
  medicine: Paints.neel,
  bank: Paints.santra,
  screenshot: Paints.nimbu,
  family: Paints.gulabi,
  tax: Paints.nimbu,
  other: Paints.khaki,
} as const;

export type TintName = keyof typeof Tints;

/** Colours of drawn people and things on the box labels. Decoration only. */
export const Art = {
  skin: ['#8A4F30', '#A8663F', '#6B3A22'],
  hair: '#1D1712',
  greyHair: '#EDE7DE',
  clay: '#B4481F',
  clayDark: '#8A3313',
  saffron: '#FF9447',
  leaf: '#38B06C',
} as const;

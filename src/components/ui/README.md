# Pinpointer UI kit

Every new or restyled screen is built from these parts and the tokens in
`src/theme/`. Drawings live in `src/components/art/`.

```ts
import { Button, Screen, ScreenHeader, SearchField } from '../components/ui';
import { Colors, GUTTER, Space, Type } from '../theme';
import { useStrings } from '../i18n';
```

## The look in one paragraph

A painted corner shop whose keeper finds anything you name. Flat signboard
paint, near-black ink, a white page. Every place has its own paint
(`Places`): Home yellow, Photos pink, Scan orange, Papers blue, Settings
green, on its awning and its tab, so people find their way by colour. Red
means *finding* and nothing else: the pin (the keeper, whose hole is an eye),
the pen that circles what was found, the mic, progress. Matched words get a
yellow highlighter. No gradients, no blur, one shadow for floating things.

## Rules

1. **Words**: every visible or spoken string comes from `useStrings().t(key)`
   (`src/i18n/strings.ts`, English + Hindi). Add the key to both `en` and `hi`;
   a test checks they match. No jargon (sync, index, OCR, vault).
2. **Text**: always `AppText` (never bare `Text`). Smallest size is 16sp
   (`label`/`small`), body is 18sp. Never set `fontWeight`, pick a variant
   instead. Rozha One (hero to `sign`) is for names and headings only.
3. **Touch**: main actions 60dp (`Touch.comfortable`), nothing under 48dp.
   Icon-only buttons need a `label`.
4. **Colour**: semantic names from `Colors` only. Every text colour pair
   passes 4.5:1 and `src/theme/__tests__/theme.test.ts` checks it; add any
   new pair there. On paint, words are always ink (never muted).
5. **Motion**: tokens from `motion.ts` (`Duration`, `Ease`, `Spring`),
   `useNativeDriver: true`, and respect `useReducedMotion()`. No decorative
   loops; loops only while work runs (listening, searching).
6. **Screens**: wrap in `Screen` (safe area + status bar). Android 15+ draws
   edge to edge, so nothing else pads for the status bar.
7. **Status bar**: let `Screen` set it. Tabs stay mounted in the background,
   so a bare `<StatusBar>` in a tab would fight the visible one.

## Parts

| Part | Use it for |
| --- | --- |
| `AppText` | All text. `variant`: display, title, heading, body, bodyStrong, button, label, labelStrong, small, numeral. `color`: a `Colors` name or a raw colour. |
| `Icon` | 40 stroke icons (`IconName`), 24dp grid. Silent unless given `accessibilityLabel`. `filled` for star/play/stop. |
| `PressableScale` | The base of every tappable thing: shrinks to 0.97 and springs back. |
| `Button` | Text buttons. `variant`: primary (ink, one per screen), secondary (outlined), ghost (underlined), danger, find (red, finding only). `size`: regular 60dp / compact 48dp. `icon`, `iconAfter`, `loading`, `block`. |
| `IconButton` | Round icon buttons, label required. `variant`: plain, tonal, paper (on an awning), onNight (viewer), find (the mic), primary. `selected` for toggles. |
| `SearchField` | The 66dp search field in an ink outline, clear button and red mic (`onVoicePress`, `listening`). `active` turns the magnifier into the reading pin. `onPressFake` turns it into a big button that opens search (Home). |
| `Chip` | Filters and suggestions, 48dp; selected shows a tick. `removable` for recent searches. |
| `Tag` | Small non-tappable labels. `tone`: found, important, neutral, or a category tint. |
| `Card` | A slip of plain paper; `raised` is white with an ink outline. Tappable with `onPress`. `flush` drops padding. |
| `ListRow` | Rows in lists and settings: icon tile or `leading`, title, subtitle, `trailing` or chevron. |
| `HighlightedText` | Marks every searched term (case-insensitive, Hindi too). `splitMatches()` is the pure helper. |
| `ProgressBar` / `ProgressRing` | Red progress; the bar runs on the native driver and can carry the pin (`rider`). `value` undefined = still counting. |
| `ProgressCard` | Indexing progress in plain words: running / paused / done, one action. |
| `EmptyState` | Nothing-yet screens: the pin beside an empty card, title, body, one button. |
| `ScreenHeader` / `SectionHeader` | Screen title (a TalkBack heading), back arrow, actions / group title with "See all". |
| `Thumbnail` | Photo that fades in over a placeholder; small decode for low-RAM phones; icon fallback. |
| `Reveal` | Staggered rise for lists (40ms steps, first 8 only). `playKey` replays it. |
| `Segmented` | 2-3 choices (English / हिन्दी, All / Photos / Papers). |
| `Sheet` / `SheetAction` | Bottom sheet with big action rows (the viewer's Share, Copy text, Important). |
| `ToastProvider` / `useToast` | One short confirmation above the tab bar, read aloud by TalkBack. |
| `TabBar` | The bottom bar (wired by `src/navigation/MainTabs.tsx`). |
| `Screen` | Frame of every screen: `tone` canvas / night / a place. `padTop={false}` under an awning. |
| `Awning` / `ScallopEdge` | The painted top of a page; drops into place on arrival. Usually through `ScreenHeader place="..."`. |
| `Pin` | The keeper. `mood`: idle, listening (`level`), thinking, found, puzzled, still. `playful` hops when tapped. |
| `PenRing` | A red pen circles its parent, once. Not on the native driver: one to three at a time. |
| `PinMark` | The pin as a still mark. |

## Layout notes

- Home's "Find quickly" grid: use **2 columns** on phones. At 3 columns a
  390dp-wide phone breaks "Screenshots" mid-word and cuts "1,240 found".
- Every tappable part is a `PressableScale`, whose `style` sits on the
  pressable itself, so `flex: 1`, `alignSelf` and margins work as on a View.

## Preview

`tools/preview` renders these parts and screens in a browser and saves phone
screenshots (`npm run dev`, `npm run shots`). See its README.

## Hooks and data

- `useStrings()` → `{ lang, t, ago, setLang }`. `ago(ts)` gives "2 hours ago".
- `useReducedMotion()` → true when Android "Remove animations" is on.
- `useScreenFocus()` → true while this screen is the visible one (safe outside a navigator).
- `usePinnedItems()` → `{ items, isPinned(uri), toggle(item) }` for "Important",
  synced across screens. Titles must already be masked.

## Navigation

The app is a stack (`Main`, `SmartClipboard`, `Home`) whose `Main` route holds
four tabs: `Pinpointer` (Home), `Gallery` (Photos), `DocumentVault` (Papers),
`Settings`, with Scan in the middle of the bar. Screens type navigation with
`RootStackParamList` (every route by name). Hide the bar with
`navigation.setOptions({ tabBarHidden: true })`.

## Testing

The repo-wide `react-native-svg` mock renders nothing. UI kit tests use
`jest.mock('react-native-svg', () => require('./svgMock').default)` so icons
can be found; query icons with `{ includeHiddenElements: true }` because they
are hidden from TalkBack. A screen test that mocks `@react-navigation/native`
wholesale still works with `Screen` (it falls back to "focused").

# Screen preview (browser)

Renders the app's own `src/` in a browser through react-native-web, so a
screen can be looked at and screenshotted without a phone. It is a separate
npm project: nothing here goes into the APK, and the app's `package.json`
doesn't change.

```bash
cd tools/preview
npm install            # once
npm run dev            # http://localhost:5199/#kit  (#settings, #models, #welcome, #photos, #files, #ready...; add -hi for Hindi)
npm run shots -- out   # PNGs of every story at 390x844 (2x), plus -full.png for long pages
npm run shots -- out settings   # only some stories
```

`shots` needs Playwright (`npm i -D playwright && npx playwright install chromium`
if it isn't installed globally).

## Adding a screen

Add an entry to `STORIES` in `src/stories.tsx` that renders the screen's
presentational view with sample props (no context, database or native
modules). Wrap tab screens in `<WithTabs active="...">`. Keep data hooks in
a thin container screen and the layout in a view component, so the view can
be previewed.

A story can show a moment after a touch: `act: { click: 'All text' }` presses
the button with that name, `tap: [x, y]` and `doubleTap: [x, y]` touch the
page (real gesture-handler runs in the browser). `shots.mjs` waits for it.
Sample photos are SVGs in `src/shims/sample.ts`, as base64 data URIs (the
web build garbles `utf8` ones), with `width` and `height` so their shape is known.

## What differs from Android

- Fonts, colours, layout and the beam are the real ones. Shadows (`boxShadow`)
  and text rendering are close, not exact.
- Native modules (ML Kit, CLIP, SQLite, file system) don't exist here.
- `react-native-linear-gradient` and AsyncStorage are small shims in `src/shims/`.
- Always check on a phone before calling a screen done.

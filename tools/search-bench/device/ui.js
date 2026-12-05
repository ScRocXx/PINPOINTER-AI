#!/usr/bin/env node
/* eslint-env node */
/**
 * Drive the app's screens over adb for the CHECKLIST's UI lines (no taps by hand).
 *
 *   node device/ui.js list                     every on-screen text / label, with bounds and size in dp
 *   node device/ui.js tap "Check now"          tap the element whose text or label contains this (first match)
 *   node device/ui.js type "bijli bill"        type into the focused field
 *   node device/ui.js key BACK|HOME|ENTER      press a key
 *   node device/ui.js shot NAME                screenshot → out/device/ui/NAME.png
 *   node device/ui.js small                    tappable elements under 48 dp (checklist L4)
 *
 * Options: --serial ID. Screenshots can show the owner's photos: they stay in out/ (gitignored).
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const argv = process.argv.slice(2);
const at = argv.indexOf('--serial');
const SERIAL = at >= 0 ? argv.splice(at, 2)[1] : null;
const OUT = path.join(__dirname, '..', 'out', 'device', 'ui');
const adb = (args, opts = {}) =>
  spawnSync(process.env.ADB || 'adb', [...(SERIAL ? ['-s', SERIAL] : []), ...args], { maxBuffer: 64 * 1024 * 1024, ...opts });

const density = () => {
  const m = String(adb(['shell', 'wm', 'density']).stdout).match(/(\d+)\s*$/m);
  return m ? Number(m[1]) / 160 : 1;
};

/** The screen as a list of nodes: text, label, clickable, bounds. */
const dump = () => {
  adb(['shell', 'uiautomator', 'dump', '/sdcard/window_dump.xml']);
  const xml = String(adb(['shell', 'cat', '/sdcard/window_dump.xml']).stdout);
  const nodes = [];
  for (const m of xml.matchAll(/<node [^>]*>/g)) {
    const a = name => (m[0].match(new RegExp(` ${name}="([^"]*)"`)) || [])[1] ?? '';
    const b = a('bounds').match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
    if (!b) continue;
    const [x1, y1, x2, y2] = b.slice(1).map(Number);
    nodes.push({ text: a('text'), desc: a('content-desc'), cls: a('class').split('.').pop(), clickable: a('clickable') === 'true', x1, y1, x2, y2 });
  }
  return nodes;
};

const label = n => (n.text || n.desc).replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#10;/g, ' ');

const cmd = argv[0];
if (cmd === 'list' || cmd === 'small') {
  const d = density();
  for (const n of dump()) {
    const w = Math.round((n.x2 - n.x1) / d), h = Math.round((n.y2 - n.y1) / d);
    if (cmd === 'small' ? n.clickable && (w < 48 || h < 48) : label(n) || n.clickable) {
      console.log(`${n.clickable ? '[tap]' : '     '} ${w}x${h}dp @${Math.round((n.x1 + n.x2) / 2)},${Math.round((n.y1 + n.y2) / 2)}  ${n.cls}  ${label(n)}`);
    }
  }
} else if (cmd === 'tap') {
  const want = argv[1].toLowerCase();
  const nodes = dump();
  const n = nodes.find(x => label(x).toLowerCase() === want) ?? nodes.find(x => label(x).toLowerCase().includes(want));
  if (!n) {
    console.error(`nothing on screen says "${argv[1]}"`);
    process.exit(1);
  }
  adb(['shell', 'input', 'tap', String(Math.round((n.x1 + n.x2) / 2)), String(Math.round((n.y1 + n.y2) / 2))]);
  console.log(`tapped "${label(n)}"`);
} else if (cmd === 'type') {
  // The phone's shell reads ( ) " ' ; & * etc.: escape them, and spaces are %s for `input text`.
  adb(['shell', 'input', 'text', argv[1].replace(/([()<>|;&*\\~"'$`?#![\]{}])/g, '\\$1').replace(/ /g, '%s')]);
} else if (cmd === 'key') {
  adb(['shell', 'input', 'keyevent', `KEYCODE_${argv[1]}`]);
} else if (cmd === 'shot') {
  fs.mkdirSync(OUT, { recursive: true });
  const file = path.join(OUT, `${argv[1]}.png`);
  fs.writeFileSync(file, adb(['exec-out', 'screencap', '-p']).stdout);
  console.log(file);
} else {
  console.log(fs.readFileSync(__filename, 'utf8').split('/**')[1].split('*/')[0].replace(/^ \* ?/gm, ''));
}

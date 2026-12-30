// Sample data for the browser preview: drawn "photos" (no files, no network)
// and a few papers. Nothing here ships in the app.
const DAY = 24 * 60 * 60 * 1000;

// Not `;utf8,`: react-native-web encodes those again, and they fail to load.
const svgUri = (body: string, w = 300, h = 300): string =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid slice">${body}</svg>`,
  )}`;
const rect = (x: number, y: number, w: number, h: number, fill: string, rx = 0) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}"/>`;
const dot = (x: number, y: number, r: number, fill: string) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`;
const lines = (x: number, y: number, widths: number[], color = '#4b4b55', gap = 18, h = 7) =>
  widths.map((w, i) => rect(x, y + i * gap, w, h, color, 3)).join('');
const text = (x: number, y: number, size: number, value: string, fill = '#222', weight = 700) =>
  `<text x="${x}" y="${y}" font-size="${size}" font-family="Mukta-Bold, sans-serif" font-weight="${weight}" fill="${fill}">${value}</text>`;

/** Drawn stand-ins for the photos people really have on their phones. */
const SCENES: Record<string, string> = {
  bill:
    rect(0, 0, 300, 300, '#7d6a58') +
    `<g transform="rotate(-5 150 150)">${rect(50, 20, 200, 270, '#fbfaf6')}${rect(50, 20, 200, 44, '#1d5fa8')}${text(64, 50, 20, 'BSES Rajdhani', '#fff')}` +
    `${text(66, 92, 17, 'बिजली बिल · Electricity')}${lines(66, 110, [150, 120, 160, 90])}${rect(66, 196, 168, 40, '#e8eef6')}${text(76, 223, 22, '₹ 1,240.00')}${lines(66, 252, [120, 80])}</g>`,
  aadhaar:
    rect(0, 0, 300, 300, '#a9b7ae') +
    `<g transform="rotate(4 150 150)">${rect(24, 62, 252, 164, '#fffdf8', 10)}${rect(24, 62, 252, 16, '#f28c28')}${rect(24, 210, 252, 16, '#2f8f4e')}` +
    `${rect(40, 94, 66, 82, '#cfd9e6')}${dot(73, 122, 17, '#8a5a3c')}<path d="M46 176c0-20 12-30 27-30s27 10 27 30z" fill="#3e4f7a"/>${lines(120, 100, [120, 90, 104], '#555', 20)}${text(120, 194, 22, 'XXXX 2291')}</g>`,
  medicine:
    rect(0, 0, 300, 300, '#d9cdb8') +
    `<g transform="rotate(-14 150 150)">${rect(34, 70, 232, 156, '#c3c9d2', 10)}` +
    [0, 1, 2, 3, 4].map(c => [0, 1].map(r => `<ellipse cx="${66 + c * 42}" cy="${112 + r * 70}" rx="15" ry="24" fill="${c === 4 && r === 1 ? '#8f97a3' : '#f7f2ee'}"/>`).join('')).join('') +
    `</g>${text(20, 280, 24, 'Paracetamol 650', '#4a3f33')}`,
  passbook:
    rect(0, 0, 300, 300, '#5e6b73') +
    `<g transform="rotate(3 150 150)">${rect(36, 40, 228, 224, '#fff', 4)}${rect(36, 40, 228, 40, '#25408f')}${text(50, 68, 20, 'State Bank', '#fff')}` +
    Array.from({ length: 7 }, (_, i) => lines(50, 98 + i * 22, [52], '#777') + rect(118, 98 + i * 22, 70, 7, '#aaa', 3) + rect(204, 98 + i * 22, 44, 7, i % 2 ? '#a33' : '#2a7a4b', 3)).join('') +
    `</g>`,
  chat:
    rect(0, 0, 300, 300, '#e6ddd2') + rect(0, 0, 300, 40, '#0f7a63') + text(16, 28, 20, 'Riya', '#fff') +
    rect(14, 58, 170, 44, '#fff', 12) + lines(28, 74, [130], '#555') + rect(110, 116, 176, 62, '#d6f5c6', 12) + lines(124, 132, [140, 90], '#555') +
    rect(14, 194, 140, 84, '#fff', 12) + rect(24, 204, 120, 64, '#f3b562', 6),
  ticket:
    rect(0, 0, 300, 300, '#f4f6fb') + rect(20, 40, 260, 210, '#fff', 14) + rect(20, 40, 260, 54, '#c5283d', 14) + text(40, 76, 24, 'Train ticket', '#fff') +
    text(40, 132, 26, 'NDLS → BPL') + lines(40, 156, [180, 120, 200], '#8a8f9c', 24, 9),
  family:
    rect(0, 0, 300, 300, '#f2c27b') + rect(0, 200, 300, 100, '#7a9b57') +
    `<path d="M30 300c0-70 24-104 60-104s60 34 60 104z" fill="#f7f3ea"/>${dot(90, 150, 38, '#a8663f')}<path d="M52 146c0-34 16-46 38-46s38 12 38 46c-10-18-20-22-38-22s-28 4-38 22z" fill="#e8e4dc"/>` +
    `<path d="M140 300c-2-80 20-116 62-116s66 36 64 116z" fill="#a3174f"/>${dot(202, 148, 34, '#8a4f30')}<path d="M166 146c0-34 14-44 36-44s36 10 36 44c-12-14-22-20-36-24-14 4-24 10-36 24z" fill="#2a1d16"/>${dot(202, 134, 4, '#d62b1b')}`,
  child:
    rect(0, 0, 300, 300, '#8fd0c4') + `<path d="M60 300c0-80 36-118 90-118s90 38 90 118z" fill="#ffd23f"/>${dot(150, 130, 58, '#8f5836')}` +
    `<path d="M92 126c-4-52 24-70 58-70s62 18 58 70c-12-24-30-32-58-32s-46 8-58 32z" fill="#1d1712"/>${dot(130, 134, 6, '#1d1712')}${dot(170, 134, 6, '#1d1712')}<path d="M126 158c14 16 34 16 48 0z" fill="#fff"/>`,
  sunset:
    rect(0, 0, 300, 300, '#f79d5c') + rect(0, 0, 300, 90, '#f3b36a') + dot(196, 150, 44, '#fff1c9') + rect(0, 178, 300, 122, '#3c5a78') + rect(168, 186, 56, 6, '#ffe3ad', 3) + rect(180, 204, 40, 6, '#ffe3ad', 3) +
    `<path d="M0 178l60-46 50 46z" fill="#27415a"/>`,
  hills:
    rect(0, 0, 300, 300, '#bfe3f2') + `<path d="M0 210l80-96 70 80 56-60 94 84v82H0z" fill="#5f8f6a"/><path d="M0 250l90-50 100 44 110-50v106H0z" fill="#35684a"/>` + dot(238, 64, 26, '#fff6d8'),
  thali:
    rect(0, 0, 300, 300, '#6b3f2a') + dot(150, 150, 126, '#d9dde0') + dot(150, 150, 112, '#eef0f1') + dot(100, 104, 34, '#e3a021') + dot(196, 104, 34, '#a8341c') + dot(104, 200, 34, '#6f9a3a') + dot(200, 196, 42, '#f6e7c3') + dot(150, 152, 20, '#f7f7f2'),
  rangoli:
    rect(0, 0, 300, 300, '#7c5a48') +
    Array.from({ length: 12 }, (_, i) => `<g transform="rotate(${i * 30} 150 150)"><path d="M150 150c-20-44-14-84 0-112 14 28 20 68 0 112z" fill="${['#ff8db8', '#ffc91f', '#74bdf7'][i % 3]}"/></g>`).join('') + dot(150, 150, 24, '#fff'),
  cat:
    rect(0, 0, 300, 300, '#cfc3dd') + `<path d="M60 300c0-90 40-140 92-140s92 50 92 140z" fill="#e8963f"/><path d="M92 170V96l36 28h48l36-28v74c0 34-28 52-60 52s-60-18-60-52z" fill="#e8963f"/>` + dot(128, 162, 7, '#1d1712') + dot(176, 162, 7, '#1d1712') + `<path d="M144 178h16l-8 9z" fill="#b34a5a"/>`,
};

export type SceneName = keyof typeof SCENES;
export const scene = (name: string): string => svgUri(SCENES[name] ?? SCENES.hills);

/** The order the sample gallery shows them in. */
const ORDER = ['bill', 'chat', 'family', 'sunset', 'thali', 'ticket', 'aadhaar', 'rangoli', 'medicine', 'child', 'hills', 'passbook', 'cat'];

/** A photo by number. #0 is a paper, so Scan has words to read. */
export const fakePhoto = (i: number): string => `${scene(ORDER[i % ORDER.length])}#${i}`;

const startOfToday = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/** Photos across today, yesterday, this week and older months. */
export const SAMPLE_PHOTOS = [0.4, 0.3, 0.2, -0.3, -0.5, -0.6, -2.4, -2.5, -4.3, -4.6, -5.2, -18, -18.2, -19, -47, -47.5, -48, -80, -81, -140].map(
  (offset, i) => ({ uri: fakePhoto(i), takenAt: startOfToday() + offset * DAY, screenshot: i % 4 === 1 }),
);

const paper = (id: number, title: string, content: string, file: string, daysAgo: number) => ({
  id,
  title,
  content,
  filePath: `/storage/emulated/0/Download/${file}`,
  type: 'DOCUMENT',
  detection_type: 'TEXT',
  timestamp: Date.now() - daysAgo * DAY,
});

export const SAMPLE_PAPERS = [
  paper(1, 'Electricity bill, March', 'electricity bill units consumed amount payable due date BSES बिजली बिल', 'bijli-bill-march.pdf', 0.1),
  paper(2, 'Aadhaar card', 'aadhaar unique identification authority of india XXXX XXXX 2291', 'aadhaar.pdf', 1),
  paper(3, 'SBI account statement', 'state bank of india account statement opening balance closing balance', 'sbi-statement.pdf', 3),
  paper(4, 'Blood test report', 'pathology lab report haemoglobin patient name blood test', 'blood-report.pdf', 9),
  paper(5, 'Income tax return 2025', 'income tax return acknowledgement assessment year ITR', 'itr-2025.pdf', 30),
  paper(6, 'Mobile bill, February', 'mobile bill postpaid airtel amount due bill period', 'airtel-feb.pdf', 34),
  paper(7, 'PAN card', 'income tax department permanent account number card XXXXX1234X', 'pan.pdf', 60),
  paper(8, 'Rent agreement', 'rent agreement between landlord and tenant', 'rent-agreement.pdf', 120),
];

export const SAMPLE_SCAN_TEXT = 'बिजली बिल · Electricity bill\nAccount no. XXXX 2291\nAmount due ₹1,240\nPay by 18 Nov 2026';

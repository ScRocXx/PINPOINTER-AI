// Sample data for the browser preview: drawn "photos" (no files, no network)
// and a few papers. Nothing here ships in the app.
const DAY = 24 * 60 * 60 * 1000;

const PAPER_TONES: Array<[string, string]> = [
  ['#D8CDBB', '#B7A68B'],
  ['#CFE3E8', '#9DBFC9'],
  ['#E6D6EE', '#BFA6D6'],
  ['#DDE7C9', '#A9BF86'],
  ['#F1D9C2', '#D9A77C'],
  ['#D5D9EA', '#9EA7CF'],
];

/** A drawn stand-in for a photo of a paper: a tinted table with a white sheet. */
export const fakePhoto = (i: number): string => {
  const [a, b] = PAPER_TONES[i % PAPER_TONES.length];
  const tilt = (i % 5) * 2 - 4;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>` +
    `<rect width="300" height="300" fill="url(#g)"/>` +
    `<g transform="rotate(${tilt} 150 150)"><rect x="62" y="48" width="176" height="204" rx="6" fill="#fff"/>` +
    `<rect x="80" y="70" width="${70 + (i % 4) * 14}" height="12" rx="3" fill="#5A3FE0"/>` +
    [100, 118, 136, 154, 172].map((y, k) => `<rect x="80" y="${y}" width="${140 - ((i + k) % 4) * 18}" height="7" rx="3" fill="#C9C4D6"/>`).join('') +
    `<rect x="160" y="212" width="60" height="14" rx="3" fill="#16131F"/></g></svg>`;
  return svgUri(svg);
};

/**
 * An SVG as a data URI. Base64, because react-native-web encodes the text of
 * a `;utf8,` SVG URI again, which broke every drawn photo in the preview.
 */
const svgUri = (svg: string): string => `data:image/svg+xml;base64,${btoa(svg)}`;

/** Wood, for a paper photographed on a table. */
const table = (a: string, b: string) =>
  `<defs><linearGradient id="t" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>` +
  `<rect width="900" height="1200" fill="url(#t)"/>` +
  `<g stroke="#000" stroke-opacity=".12" stroke-width="4" fill="none">` +
  [120, 300, 520, 760, 980, 1130].map((y, k) => `<path d="M0 ${y} C 260 ${y - 40 + k * 6}, 620 ${y + 50}, 900 ${y - 10}"/>`).join('') +
  `</g>`;

const bars = (x: number, ys: number[], widths: number[], h: number, fill: string) =>
  ys.map((y, k) => `<rect x="${x}" y="${y}" width="${widths[k % widths.length]}" height="${h}" rx="${h / 2}" fill="${fill}"/>`).join('');

/**
 * Drawn stand-ins for photos of papers, 3:4 like a phone photo: shapes only
 * (no words, no emblems), so they look like an ID card, a bill and a ticket
 * without copying a real one. Their "read" words are in SAMPLE_READINGS.
 */
export const SAMPLE_DOC_PHOTOS = {
  idCard: svgUri(
    `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1200" viewBox="0 0 900 1200">` +
      table('#9A7656', '#5E4432') +
      `<defs><linearGradient id="c" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F2F7FB"/><stop offset="1" stop-color="#CFE0EE"/></linearGradient></defs>` +
      `<g transform="rotate(-4 450 600)">` +
      `<rect x="92" y="402" width="740" height="466" rx="28" fill="#000" fill-opacity=".28"/>` +
      `<rect x="80" y="390" width="740" height="466" rx="28" fill="url(#c)"/>` +
      `<path d="M80 418 a28 28 0 0 1 28 -28 h684 a28 28 0 0 1 28 28 v62 h-740 z" fill="#2F5D8C"/>` +
      bars(124, [416, 446], [300, 220], 14, '#FFFFFF') +
      `<rect x="640" y="510" width="140" height="172" rx="10" fill="#B9C6D3"/>` +
      `<circle cx="710" cy="578" r="34" fill="#8696A8"/><path d="M654 682 C 664 628, 756 628, 766 682 Z" fill="#8696A8"/>` +
      bars(124, [520, 595, 670], [150, 190, 130], 12, '#8090A6') +
      bars(124, [544, 619, 694], [300, 340, 190], 22, '#1F2A3A') +
      `<rect x="124" y="760" width="390" height="36" rx="9" fill="#0F1A2A"/>` +
      `<path d="M590 800 c 20 -34, 40 12, 62 -10 s 42 22, 74 -18" stroke="#1F2A3A" stroke-width="5" fill="none" stroke-linecap="round"/>` +
      `</g></svg>`,
  ),
  bill: svgUri(
    `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1200" viewBox="0 0 900 1200">` +
      table('#C9C2B3', '#8F8778') +
      `<g transform="rotate(3 450 600)">` +
      `<rect x="164" y="124" width="600" height="980" rx="6" fill="#000" fill-opacity=".22"/>` +
      `<rect x="150" y="110" width="600" height="980" rx="6" fill="#FFFFFF"/>` +
      `<circle cx="214" cy="178" r="30" fill="#E0601B"/>` +
      bars(262, [156, 188], [280, 200], 16, '#E0601B') +
      `<rect x="190" y="236" width="520" height="4" fill="#E0601B"/>` +
      bars(190, [276, 306, 336, 366], [240, 300, 200, 260], 12, '#9A98A6') +
      bars(470, [276, 306, 336, 366], [200, 150, 220, 170], 12, '#4A4858') +
      `<rect x="190" y="420" width="520" height="250" rx="8" fill="none" stroke="#C9C4D6" stroke-width="3"/>` +
      [470, 520, 570, 620].map(y => `<rect x="190" y="${y}" width="520" height="2" fill="#E2DFEA"/>`).join('') +
      bars(214, [442, 492, 542, 592, 642], [180, 150, 210, 170, 140], 12, '#9A98A6') +
      bars(560, [442, 492, 542, 592, 642], [110, 90, 120, 100, 80], 12, '#4A4858') +
      `<rect x="190" y="720" width="520" height="120" rx="10" fill="#FFF3D6"/>` +
      bars(220, [748], [200], 14, '#8A6A1F') +
      `<rect x="220" y="784" width="260" height="34" rx="8" fill="#16131F"/>` +
      `<rect x="520" y="780" width="160" height="40" rx="8" fill="#16131F"/>` +
      [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19].map(k => `<rect x="${200 + k * 13 + (k % 3) * 3}" y="900" width="${k % 2 ? 4 : 8}" height="90" fill="#16131F"/>`).join('') +
      bars(500, [910, 940, 970], [200, 160, 180], 12, '#9A98A6') +
      `</g></svg>`,
  ),
  ticket: svgUri(
    `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1200" viewBox="0 0 900 1200">` +
      table('#B8C4CC', '#7D8B95') +
      `<g transform="rotate(-2 450 600)">` +
      `<rect x="138" y="152" width="640" height="900" rx="6" fill="#000" fill-opacity=".2"/>` +
      `<rect x="126" y="140" width="640" height="900" rx="6" fill="#FFFFFF"/>` +
      `<rect x="126" y="140" width="640" height="110" fill="#1F4E9C"/>` +
      bars(166, [172, 206], [320, 220], 16, '#FFFFFF') +
      `<rect x="166" y="300" width="150" height="54" rx="10" fill="#16131F"/>` +
      `<path d="M352 327 h150 m-24 -18 l24 18 l-24 18" stroke="#1F4E9C" stroke-width="8" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<rect x="540" y="300" width="180" height="54" rx="10" fill="#16131F"/>` +
      bars(166, [380, 410], [190, 140], 12, '#9A98A6') +
      bars(540, [380, 410], [170, 120], 12, '#9A98A6') +
      `<rect x="166" y="460" width="560" height="2" fill="#E2DFEA"/>` +
      bars(166, [500, 560, 620, 680], [160, 130, 180, 150], 12, '#9A98A6') +
      bars(166, [524, 584, 644, 704], [260, 220, 300, 240], 18, '#2E2B3A') +
      `<g fill="#16131F">` +
      Array.from({ length: 49 }, (_, k) => (((k * 37) % 11) % 3 === 0 ? `<rect x="${520 + (k % 7) * 28}" y="${500 + Math.floor(k / 7) * 28}" width="24" height="24"/>` : '')).join('') +
      `<rect x="520" y="500" width="70" height="70" fill="none" stroke="#16131F" stroke-width="10"/><rect x="664" y="500" width="70" height="70" fill="none" stroke="#16131F" stroke-width="10"/><rect x="520" y="644" width="70" height="70" fill="none" stroke="#16131F" stroke-width="10"/>` +
      `</g>` +
      bars(166, [800, 830, 860, 890, 920], [520, 480, 540, 300, 450], 10, '#C9C4D6') +
      `</g></svg>`,
  ),
  /** An ordinary photo: no paper, no words. */
  hills: svgUri(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900" viewBox="0 0 1200 900">` +
      `<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FCE3B0"/><stop offset=".6" stop-color="#F6B47A"/><stop offset="1" stop-color="#C9716A"/></linearGradient></defs>` +
      `<rect width="1200" height="900" fill="url(#s)"/><circle cx="820" cy="420" r="90" fill="#FFF4D8"/>` +
      `<path d="M0 620 C 200 520, 380 560, 560 600 S 900 520, 1200 580 V900 H0 Z" fill="#9C7BC4"/>` +
      `<path d="M0 720 C 240 640, 520 700, 760 690 S 1060 640, 1200 680 V900 H0 Z" fill="#4E3A78"/>` +
      `</svg>`,
  ),
};

/** What the phone read in those photos, masked as stored (made-up details). */
export const SAMPLE_READINGS = {
  idCard:
    'INCOME TAX DEPARTMENT GOVT. OF INDIA Permanent Account Number Card ABCPV****K Name ASHA VERMA ' +
    "Father's Name RAMESH VERMA Date of Birth 15/08/1985 Signature",
  bill:
    'BSES Rajdhani Power Limited Electricity Bill Consumer No 1234567 Bill Month Nov 2026 Units 212 ' +
    'Energy Charges 1,020.00 Fixed Charges 220.00 Amount Payable Rs. 1,240.00 Due Date 18/12/2026 बिजली बिल',
  ticket:
    'IRCTC Electronic Reservation Slip PNR No: 2345678901 Train No./Name 12951/MUMBAI RAJDHANI Booked From NEW DELHI (NDLS) ' +
    'To MUMBAI CENTRAL (MMCT) Date of Journey 24-Dec-2026 Class 3A Passenger 1 CNF Total Fare ₹ 3,245',
};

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
  paper(9, 'Health insurance policy', 'health insurance policy schedule policy number sum insured premium nominee cashless', 'health-policy.pdf', 45),
  paper(10, 'Train ticket, Delhi to Lucknow', 'electronic reservation slip PNR train no boarding station coach berth passenger', 'train-ticket.pdf', 5),
  paper(11, 'Class 12 marksheet', 'statement of marks roll no subject marks obtained board of secondary education', 'marksheet-12.pdf', 200),
];

export const SAMPLE_SCAN_TEXT = 'बिजली बिल · Electricity bill\nAccount no. XXXX 2291\nAmount due ₹1,240\nPay by 18 Nov 2026';

/**
 * DocumentClassifier: what kind of paper a PDF is, from its words and its
 * file name. Plain TypeScript rules: no model, no extra memory, well under a
 * millisecond a paper.
 *
 * How it decides:
 * - Each kind (category) lists words and phrases in four strengths: `sure`
 *   (only that paper says it: "Electronic Reservation Slip"), `strong`,
 *   `some` and `hint` (hints add up to 3 at most). Phrases match whole words
 *   in order, in English, Hindi and Hinglish; the longest phrase at a place
 *   uses up its words. When those words leave a paper undecided, they are
 *   read again with the letters OCR confuses made one (bi11 → bill, बिजली
 *   with a dropped dot), except for phrases of three letters or fewer, which
 *   must match exactly.
 * - The file name counts too (`file`, `fileHint`), and the folder names above
 *   it at half weight: many PDFs (locked e-Aadhaar, bank statements) have no
 *   readable words, only a name.
 * - A few number shapes help: the passport's machine line (P<IND), Aadhaar's
 *   4-4-4 digits (masked or not), IFSC, GSTIN, a dose like 1-0-1.
 * - Scores add up per tile (`PaperGroup`); a phrase listed by two kinds of the
 *   same tile counts once. The highest tile wins if it reaches MIN_SCORE (a
 *   tie with Other stays in Other); its best kind names the paper. A paper
 *   that names many kinds of ID (a form asking for "Aadhaar / PAN / Passport
 *   / Voter ID") is not an ID card, and one that speaks of many tiles at once
 *   (a newspaper, a checklist) goes to Other.
 *
 * Also extracts a "smart title" from the content when the file name is
 * unhelpful (e.g., "scan_20240215.pdf" → "Bank Statement — SBI").
 */

import { maskSensitiveData } from './DataMasking';
import { normalizeIndic } from './IndicText';
import { shapeText } from './OcrTolerance';

// ─── Tiles and kinds ────────────────────────────────────────────────────────

/** The Papers tab's tiles. */
export type PaperGroup = 'id' | 'bills' | 'bank' | 'medical' | 'insurance' | 'tax' | 'tickets' | 'study' | 'other';

/** The kinds of paper the classifier can tell apart. */
export type DocumentCategory =
    | 'AADHAAR_CARD'
    | 'PAN_CARD'
    | 'VOTER_ID'
    | 'DRIVING_LICENSE'
    | 'PASSPORT'
    | 'RATION_CARD'
    | 'VEHICLE_PAPER'
    | 'GOVT_CERTIFICATE'
    | 'ELECTRICITY_BILL'
    | 'PHONE_BILL'
    | 'INVOICE'
    | 'RECEIPT'
    | 'BILL'
    | 'BANK_STATEMENT'
    | 'SALARY_SLIP'
    | 'BANK_PAPER'
    | 'MEDICAL_REPORT'
    | 'PRESCRIPTION'
    | 'MEDICAL_BILL'
    | 'INSURANCE'
    | 'TAX_RETURN'
    | 'TICKET'
    | 'MARKSHEET'
    | 'ADMIT_CARD'
    | 'CERTIFICATE'
    | 'EDUCATION'
    | 'RESUME'
    | 'JOB_LETTER'
    | 'PROPERTY_DOC'
    | 'GENERAL_DOCUMENT';

/** Result of classifying a document: its kind, its tile and how sure. */
export interface ClassificationResult {
    category: DocumentCategory;
    group: PaperGroup;
    emoji: string;
    label: string;
    /** 0-100: the tile's score × 5. 30 or more means it was sorted. */
    confidence: number;
}

// ─── Weights ────────────────────────────────────────────────────────────────

const SURE = 10;
const STRONG = 6;
const SOME = 3;
const HINT = 1;
/** Hints add up to this much at most, per kind and per tile. */
const HINT_CAP = 3;
/** A word in the file name that names the kind ("aadhar", "payslip"). */
const FILE = 8;
const FILE_HINT = 4;
/** The lowest tile score that sorts a paper out of Other. */
export const MIN_SCORE = 8;
const CONFIDENCE_PER_POINT = 5;

interface Rule {
    category: DocumentCategory;
    group: PaperGroup;
    emoji: string;
    label: string;
    sure?: string[];
    strong?: string[];
    some?: string[];
    hint?: string[];
    /** Words of the file name (or folder, at half weight). */
    file?: string[];
    fileHint?: string[];
}

// Within a tile, earlier kinds win ties: specific kinds come before the
// tile's catch-all (BILL, BANK_PAPER, EDUCATION, GENERAL_DOCUMENT).
const RULES: Rule[] = [
    // ── ID cards and government papers ──
    {
        category: 'AADHAAR_CARD', group: 'id', emoji: '🪪', label: 'Aadhaar Card',
        sure: ['unique identification authority of india', 'uidai', 'भारतीय विशिष्ट पहचान प्राधिकरण', 'मेरा आधार मेरी पहचान', 'आधार आम आदमी का अधिकार', 'e aadhaar', 'eaadhaar', 'your aadhaar no', 'आपका आधार क्रमांक', 'aadhaar letter'],
        strong: ['aadhaar no', 'aadhaar number', 'aadhar no', 'aadhar number', 'aadhaar card', 'aadhar card', 'आधार संख्या', 'आधार क्रमांक', 'आधार नंबर', 'आधार कार्ड', 'enrolment no', 'enrollment no', 'नामांकन क्रम', 'vid'],
        some: ['aadhaar', 'aadhar', 'adhaar', 'adhar', 'आधार', 'government of india', 'भारत सरकार'],
        hint: ['dob', 'जन्म तिथि', 'male', 'female', 'पुरुष', 'महिला'],
        file: ['aadhaar', 'aadhar', 'adhar', 'adhaar', 'eaadhaar', 'aadharcard', 'aadhaarcard', 'आधार'],
        fileHint: ['uid'],
    },
    {
        category: 'PAN_CARD', group: 'id', emoji: '💳', label: 'PAN Card',
        sure: ['permanent account number card', 'स्थायी लेखा संख्या कार्ड', 'e pan', 'epan', 'pan card', 'पैन कार्ड'],
        strong: ['permanent account number', 'स्थायी लेखा संख्या'],
        some: ['income tax department', 'आयकर विभाग', 'govt of india', 'father s name', 'पिता का नाम'],
        hint: ['signature', 'हस्ताक्षर', 'date of birth', 'जन्म की तारीख'],
        file: ['pan', 'epan', 'pancard'],
    },
    {
        category: 'VOTER_ID', group: 'id', emoji: '🗳️', label: 'Voter ID',
        sure: ['election commission of india', 'भारत निर्वाचन आयोग', 'elector photo identity card', 'electors photo identity card', 'निर्वाचक फोटो पहचान पत्र', 'e epic', 'epic no', 'epic number', 'voter id card', 'मतदाता पहचान पत्र'],
        strong: ['elector s name', 'electors name', 'निर्वाचक का नाम', 'voter id', 'voter card', 'assembly constituency', 'विधानसभा निर्वाचन क्षेत्र', 'electoral roll', 'निर्वाचक नामावली', 'electoral registration officer'],
        some: ['polling station', 'मतदान केंद्र', 'part no', 'मतदाता', 'voter', 'epic'],
        file: ['voter', 'voterid', 'votercard', 'epic', 'eepic'],
    },
    {
        category: 'DRIVING_LICENSE', group: 'id', emoji: '🚗', label: 'Driving License',
        sure: ['driving licence', 'driving license', 'ड्राइविंग लाइसेंस', 'चालन अनुज्ञप्ति', 'चालक अनुज्ञप्ति', 'class of vehicle', 'learner licence', 'learner s licence', 'learner license'],
        strong: ['dl no', 'licence no', 'license no', 'mcwg', 'lmv', 'parivahan', 'sarathi', 'licensing authority', 'transport department'],
        some: ['rto', 'issuing authority', 'blood group', 'valid till', 'cov', 'non transport'],
        file: ['driving', 'licence', 'license', 'drivinglicence', 'drivinglicense', 'learner'],
        fileHint: ['dl'],
    },
    {
        category: 'PASSPORT', group: 'id', emoji: '🛂', label: 'Passport',
        sure: ['passport no', 'passport number', 'पासपोर्ट', 'passport seva', 'ministry of external affairs'],
        strong: ['passport', 'republic of india', 'भारत गणराज्य', 'date of expiry', 'place of issue', 'application reference number', 'psk', 'popsk', 'visa'],
        some: ['nationality', 'राष्ट्रीयता', 'place of birth', 'given name', 'surname', 'country code', 'file number', 'arn', 'appointment'],
        file: ['passport', 'visa', 'psk'],
    },
    {
        category: 'RATION_CARD', group: 'id', emoji: '🍚', label: 'Ration Card',
        sure: ['ration card', 'राशन कार्ड', 'राशनकार्ड', 'पात्र गृहस्थी', 'antyodaya', 'अंत्योदय', 'one nation one ration card', 'खाद्य एवं रसद विभाग', 'खाद्य तथा रसद', 'food and civil supplies', 'food civil supplies'],
        strong: ['nfsa', 'राशन', 'ration', 'fair price shop', 'उचित दर'],
        some: ['head of family', 'परिवार के मुखिया', 'सदस्य', 'family members'],
        file: ['ration', 'rationcard', 'राशन'],
    },
    {
        category: 'VEHICLE_PAPER', group: 'id', emoji: '🚙', label: 'Vehicle Paper',
        sure: ['certificate of registration', 'वाहन पंजीकरण', 'pollution under control', 'puc certificate', 'pucc'],
        strong: ['registration certificate', 'chassis no', 'chassis number', 'engine no', 'engine number', 'registering authority', 'vahan', 'maker s name', 'makers name', 'vehicle class', 'seating capacity', 'unladen weight', 'date of registration', 'regn no', 'emission test', 'puc'],
        some: ['chassis', 'fuel', 'vehicle', 'वाहन', 'owner name', 'hypothecated to', 'body type', 'colour'],
        file: ['rc', 'rcbook', 'puc', 'pucc'],
        fileHint: ['vehicle', 'bike', 'scooty', 'car'],
    },
    {
        category: 'GOVT_CERTIFICATE', group: 'id', emoji: '📜', label: 'Government Certificate',
        sure: ['birth certificate', 'जन्म प्रमाण पत्र', 'death certificate', 'मृत्यु प्रमाण पत्र', 'caste certificate', 'जाति प्रमाण पत्र', 'income certificate', 'आय प्रमाण पत्र', 'domicile certificate', 'निवास प्रमाण पत्र', 'residence certificate', 'मूल निवास', 'ews certificate', 'obc certificate', 'non creamy layer', 'marriage certificate', 'विवाह प्रमाण पत्र', 'disability certificate', 'दिव्यांग प्रमाण पत्र', 'udid'],
        strong: ['प्रमाण पत्र संख्या', 'tehsildar', 'तहसीलदार', 'sub divisional magistrate', 'उपजिलाधिकारी', 'registrar of births and deaths', 'जन्म एवं मृत्यु', 'e district', 'edistrict', 'प्रमाणित किया जाता है'],
        some: ['प्रमाण पत्र', 'praman patra', 'certificate no', 'जिलाधिकारी', 'राजस्व', 'revenue department', 'तहसील', 'tehsil', 'district magistrate'],
        hint: ['this is to certify', 'certificate'],
        file: ['birth', 'caste', 'domicile', 'niwas', 'jati', 'ews', 'death', 'marriage', 'residence', 'obc', 'udid', 'income certificate'],
    },

    // ── Bills ──
    {
        category: 'ELECTRICITY_BILL', group: 'bills', emoji: '⚡', label: 'Electricity Bill',
        sure: ['electricity bill', 'बिजली बिल', 'विद्युत बिल', 'वीज बिल', 'विद्युत देयक', 'वीज देयक', 'bijli bill', 'power bill', 'energy charges', 'energy charge', 'units consumed', 'kwh', 'electricity duty', 'meter reading', 'sanctioned load', 'महावितरण', 'msedcl', 'bses', 'tpddl', 'tata power', 'adani electricity', 'uppcl', 'pvvnl', 'mvvnl', 'dvvnl', 'puvvnl', 'kesco', 'jvvnl', 'avvnl', 'jdvvnl', 'bescom', 'tneb', 'tangedco', 'wbsedcl', 'cesc', 'pspcl', 'uhbvn', 'dhbvn', 'mppkvvcl', 'cspdcl', 'jbvnl', 'nbpdcl', 'sbpdcl', 'apspdcl', 'tsspdcl', 'kseb', 'hescom', 'gescom', 'mescom', 'torrent power', 'npcl', 'upcl', 'hpsebl', 'tpcodl', 'cesu', 'dgvcl', 'mgvcl', 'pgvcl', 'ugvcl', 'apdcl'],
        strong: ['बिजली का बिल', 'electricity', 'बिजली', 'विद्युत', 'वीज', 'meter no', 'meter number', 'मीटर संख्या', 'मीटर नंबर', 'fixed charge', 'fixed charges', 'current reading', 'previous reading', 'present reading', 'पिछली रीडिंग', 'वर्तमान रीडिंग', 'power factor', 'connected load', 'स्वीकृत भार', 'discom', 'vidyut', 'electricity board', 'power limited', 'power ltd'],
        some: ['consumer no', 'consumer number', 'उपभोक्ता संख्या', 'उपभोक्ता', 'ca no', 'k no', 'units', 'यूनिट', 'meter', 'मीटर', 'reading', 'रीडिंग', 'tariff', 'subsidy', 'सब्सिडी', 'load'],
        file: ['electricity', 'bijli', 'bses', 'tpddl', 'msedcl', 'mahavitaran', 'uppcl', 'tneb', 'bescom', 'cesc', 'kseb', 'tatapower', 'vidyut', 'ebill', 'electric', 'बिजली'],
        fileHint: ['power', 'adani'],
    },
    {
        category: 'PHONE_BILL', group: 'bills', emoji: '📱', label: 'Phone / Internet Bill',
        sure: ['mobile bill', 'phone bill', 'telephone bill', 'postpaid bill', 'broadband bill', 'internet bill', 'recharge successful', 'रिचार्ज सफल', 'airtel digital tv', 'airtel xstream', 'jiofiber', 'jio fiber', 'act fibernet', 'tata play', 'tata sky', 'dish tv'],
        strong: ['airtel', 'bharti airtel', 'jio', 'reliance jio', 'vodafone idea', 'vodafone', 'bsnl', 'mtnl', 'hathway', 'excitel', 'd2h', 'sun direct', 'data usage', 'data used', 'call charges', 'monthly rental', 'plan charges', 'broadband', 'fibernet', 'landline', 'dth', 'set top box', 'postpaid', 'mbps', 'unlimited calls', 'unlimited voice'],
        some: ['recharge', 'रिचार्ज', 'prepaid', 'validity', 'वैधता', 'plan', 'internet', 'wifi', 'mobile no', 'mobile number', 'relationship number', 'roaming'],
        hint: ['gb', 'sms', 'calls', 'data'],
        file: ['airtel', 'jio', 'vodafone', 'bsnl', 'mtnl', 'broadband', 'mobilebill', 'phonebill', 'postpaid', 'recharge', 'wifi', 'fiber', 'jiofiber', 'tataplay', 'tatasky', 'dth'],
        fileHint: ['vi', 'mobile', 'phone'],
    },
    {
        category: 'INVOICE', group: 'bills', emoji: '🧾', label: 'Invoice',
        sure: ['tax invoice', 'bill of supply', 'proforma invoice', 'retail invoice', 'invoice no', 'invoice number', 'invoice date', 'cash memo'],
        strong: ['invoice', 'बिल नं', 'बिल नंबर', 'कुल राशि', 'जीएसटी', 'कैश मेमो', 'gstin', 'hsn', 'hsn sac', 'place of supply', 'sold by', 'bill to', 'ship to', 'billing address', 'shipping address', 'order id', 'order no', 'order number', 'order date', 'cgst', 'sgst', 'igst', 'utgst', 'taxable value', 'unit price', 'grand total', 'amazon', 'flipkart', 'meesho', 'myntra', 'swiggy', 'zomato', 'blinkit', 'zepto', 'bigbasket', 'nykaa', 'ajio', 'jiomart', 'dmart', 'croma', 'reliance digital', 'reliance retail', 'snapdeal'],
        some: ['qty', 'quantity', 'subtotal', 'sub total', 'total amount', 'discount', 'mrp', 'rate', 'amount in words', 'authorized signatory', 'authorised signatory', 'e o e', 'delivery', 'shipping', 'cash on delivery', 'gst', 'बिल', 'मात्रा', 'दर', 'विवरण', 'ग्राहक का नाम', 'traders', 'ट्रेडर्स', 'enterprises'],
        file: ['invoice', 'inv', 'amazon', 'flipkart', 'swiggy', 'zomato', 'myntra', 'meesho', 'taxinvoice', 'gstinvoice'],
        fileHint: ['order'],
    },
    {
        category: 'RECEIPT', group: 'bills', emoji: '🧾', label: 'Receipt',
        sure: ['payment receipt', 'payment successful', 'payment successfull', 'transaction successful', 'paid successfully', 'भुगतान सफल', 'भुगतान रसीद', 'money receipt', 'cash receipt', 'receipt no', 'receipt number', 'रसीद संख्या', 'रसीद नंबर', 'upi transaction id', 'upi ref no', 'upi reference', 'paid to', 'को भुगतान', 'received with thanks', 'payment confirmation'],
        strong: ['receipt', 'रसीद', 'payment received', 'amount paid', 'transaction id', 'txn id', 'phonepe', 'google pay', 'gpay', 'paytm', 'bhim', 'mode of payment', 'payment mode', 'payment method', 'received from', 'प्राप्त किया', 'debited from'],
        some: ['paid', 'transaction', 'payment', 'भुगतान', 'upi', 'ref no', 'reference no', 'राशि', 'thank you', 'successful', 'सफल', 'utr'],
        file: ['receipt', 'rcpt', 'reciept', 'paymentreceipt', 'phonepe', 'gpay', 'paytm', 'रसीद'],
        fileHint: ['payment', 'upi', 'transaction', 'txn'],
    },
    {
        category: 'BILL', group: 'bills', emoji: '🧾', label: 'Bill',
        sure: ['water bill', 'पानी का बिल', 'पानी बिल', 'जल बिल', 'jal board', 'जल बोर्ड', 'jal sansthan', 'जल संस्थान', 'water charges', 'sewerage charges', 'sewer charges', 'gas bill', 'piped natural gas', 'png bill', 'indraprastha gas', 'mahanagar gas', 'adani total gas', 'gujarat gas', 'igl', 'mgl', 'indane', 'इंडेन', 'bharatgas', 'bharat gas', 'hp gas', 'hpgas', 'एचपी गैस', 'lpg', 'e challan', 'echallan', 'traffic challan', 'maintenance charges', 'maintenance bill', 'rent receipt', 'किराया रसीद', 'मकान किराया', 'house rent'],
        strong: ['gas cylinder', 'पानी', 'जल', 'gas', 'गैस', 'cylinder', 'सिलेंडर', 'scm', 'refill', 'challan', 'चालान', 'violation', 'traffic police', 'fine amount', 'penalty', 'maintenance', 'bill no', 'bill number', 'bill amount', 'बिल संख्या', 'बिल राशि', 'amount due', 'amount payable', 'देय राशि', 'net payable', 'total payable'],
        some: ['bill', 'बिल', 'due date', 'देय तिथि', 'अंतिम तिथि', 'last date', 'pay before', 'payable', 'arrears', 'बकाया', 'late fee', 'late payment', 'surcharge', 'bill date', 'bill month', 'billing period', 'rent', 'किराया', 'landlord', 'tenant', 'water', 'water supply', 'connection', 'कनेक्शन', 'consumer', 'customer care'],
        file: ['bill', 'water', 'gas', 'lpg', 'indane', 'challan', 'echallan', 'rent', 'maintenance', 'igl', 'mgl', 'jal', 'बिल'],
    },

    // ── Bank ──
    {
        category: 'BANK_STATEMENT', group: 'bank', emoji: '🏦', label: 'Bank Statement',
        sure: ['account statement', 'statement of account', 'statement of accounts', 'bank statement', 'opening balance', 'closing balance', 'खाता विवरण', 'credit card statement', 'minimum amount due', 'withdrawal amt', 'deposit amt', 'value date', 'narration', 'बचत खाता', 'चालू खाता', 'account summary', 'transaction history'],
        strong: ['passbook', 'पासबुक', 'savings account', 'current account', 'account no', 'account number', 'a c no', 'खाता संख्या', 'खाता क्रमांक', 'ifsc', 'ifsc code', 'micr', 'cif', 'cif no', 'customer id', 'branch', 'शाखा', 'withdrawal', 'withdrawals', 'deposits', 'निकासी', 'balance', 'शेष', 'transaction date', 'txn date', 'statement period', 'statement date', 'credit limit', 'available credit', 'reward points', 'joint holder', 'neft', 'rtgs', 'imps', 'nach', 'sbi', 'state bank of india', 'भारतीय स्टेट बैंक', 'hdfc bank', 'icici bank', 'axis bank', 'kotak mahindra bank', 'punjab national bank', 'पंजाब नैशनल बैंक', 'पंजाब नेशनल बैंक', 'bank of baroda', 'बैंक ऑफ़ बड़ौदा', 'बैंक ऑफ बड़ौदा', 'canara bank', 'केनरा बैंक', 'union bank of india', 'bank of india', 'indian bank', 'central bank of india', 'indian overseas bank', 'uco bank', 'bank of maharashtra', 'punjab and sind bank', 'idbi bank', 'yes bank', 'indusind bank', 'idfc first bank', 'federal bank', 'south indian bank', 'karur vysya bank', 'rbl bank', 'bandhan bank', 'au small finance bank', 'paytm payments bank', 'airtel payments bank', 'india post payments bank', 'ippb', 'gramin bank', 'ग्रामीण बैंक', 'cooperative bank', 'co operative bank', 'सहकारी बैंक'],
        some: ['bank', 'बैंक', 'account', 'खाता', 'credit', 'debit', 'interest', 'ब्याज', 'transactions', 'particulars', 'cheque no', 'chq', 'atm', 'upi', 'जमा'],
        hint: ['cr', 'dr', 'description', 'transaction'],
        file: ['statement', 'acct', 'accountstatement', 'acctstatement', 'bankstatement', 'passbook', 'estatement', 'transaction history', 'creditcard', 'पासबुक'],
        fileHint: ['account', 'bank', 'sbi', 'hdfc', 'icici', 'axis', 'kotak', 'pnb', 'canara', 'idbi', 'yesbank', 'indusind', 'idfc', 'bob', 'federal', 'rbl', 'cc'],
    },
    {
        category: 'SALARY_SLIP', group: 'bank', emoji: '💰', label: 'Salary Slip',
        sure: ['salary slip', 'pay slip', 'payslip', 'salary statement', 'वेतन पर्ची', 'net pay', 'net salary', 'gross salary', 'gross earnings', 'total earnings', 'total deductions', 'pension slip', 'pension payment order', 'jeevan pramaan', 'digital life certificate', 'employees provident fund', 'epfo', 'member passbook', 'epf passbook'],
        strong: ['earnings', 'deductions', 'basic pay', 'basic salary', 'hra', 'house rent allowance', 'conveyance allowance', 'special allowance', 'dearness allowance', 'medical allowance', 'provident fund', 'epf', 'esic', 'professional tax', 'loss of pay', 'lop', 'paid days', 'working days', 'days paid', 'pay period', 'pay date', 'salary for the month', 'employee code', 'emp code', 'employee id', 'emp id', 'employee name', 'uan', 'pran', 'ppo', 'pension', 'पेंशन', 'pensioner', 'वेतन', 'salary', 'life certificate'],
        some: ['basic', 'ctc', 'allowance', 'allowances', 'bonus', 'incentive', 'overtime', 'reimbursement', 'pf', 'esi', 'gross', 'employee', 'employer', 'payroll', 'designation', 'department', 'date of joining', 'arrears'],
        hint: ['da', 'net'],
        file: ['salary', 'salaryslip', 'payslip', 'paystub', 'pension', 'ppo', 'epf', 'uan', 'jeevanpramaan', 'lifecertificate', 'वेतन'],
        fileHint: ['pay', 'pf', 'jeevan'],
    },
    {
        category: 'BANK_PAPER', group: 'bank', emoji: '🏦', label: 'Bank Paper',
        sure: ['fixed deposit', 'term deposit', 'fd receipt', 'fd advice', 'deposit advice', 'recurring deposit', 'cancelled cheque', 'or bearer', 'loan account', 'loan statement', 'sanction letter', 'repayment schedule', 'amortization schedule', 'amortisation schedule', 'equated monthly instalment', 'equated monthly installment', 'consolidated account statement', 'mutual fund', 'mutual funds', 'folio no', 'folio number', 'public provident fund', 'national pension system', 'sukanya samriddhi', 'kisan vikas patra', 'national savings certificate', 'interest certificate', 'account opening form', 'सावधि जमा', 'आवर्ती जमा', 'ऋण खाता', 'demat account', 'statement of holdings', 'holding statement', 'post office savings'],
        strong: ['emi', 'loan', 'ऋण', 'लोन', 'principal', 'outstanding', 'rate of interest', 'interest rate', 'ब्याज दर', 'maturity amount', 'maturity value', 'deposit amount', 'nav', 'sip', 'folio', 'demat', 'dp id', 'nsdl', 'cdsl', 'cams', 'kfintech', 'ppf', 'nps', 'nsc', 'kvp', 'post office', 'डाकघर', 'kyc', 'ckyc', 'debit card', 'atm card', 'credit card', 'cheque', 'pay to', 'net banking', 'mobile banking'],
        some: ['interest', 'deposit', 'investment', 'investor', 'portfolio', 'market value', 'units', 'fund', 'equity', 'tenure', 'nominee', 'maturity'],
        file: ['fd', 'fd receipt', 'fixeddeposit', 'cheque', 'cancelledcheque', 'chq', 'loan', 'emi', 'sanction', 'cas', 'mutualfund', 'mf', 'folio', 'sip', 'demat', 'ppf', 'nps', 'kvp', 'nsc', 'ssy', 'kyc'],
        fileHint: ['rd', 'interest', 'deposit'],
    },

    // ── Medical ──
    {
        category: 'MEDICAL_REPORT', group: 'medical', emoji: '🏥', label: 'Medical Report',
        sure: ['lab report', 'test report', 'medical report', 'pathology', 'pathlabs', 'pathlab', 'lal pathlabs', 'thyrocare', 'metropolis', 'srl diagnostics', 'redcliffe', 'healthians', 'diagnostics', 'diagnostic centre', 'diagnostic center', 'radiology', 'discharge summary', 'investigation report', 'complete blood count', 'lipid profile', 'thyroid profile', 'liver function test', 'kidney function test', 'biological reference interval', 'reference range', 'reference interval', 'certificate for covid 19 vaccination', 'vaccination certificate', 'medical certificate', 'fitness certificate', 'medical fitness', 'जांच रिपोर्ट', 'जाँच रिपोर्ट', 'पैथोलॉजी', 'ultrasonography', 'echocardiography', 'ayushman bharat', 'आयुष्मान भारत', 'abha number', 'health id', 'ayushman card'],
        strong: ['haemoglobin', 'hemoglobin', 'hba1c', 'tsh', 'blood sugar', 'urine', 'x ray', 'xray', 'mri', 'ct scan', 'ultrasound', 'usg', 'ecg', 'impression', 'specimen', 'sample collected', 'diagnosis', 'chief complaints', 'patient name', 'patient id', 'uhid', 'referred by', 'ref by', 'cowin', 'covishield', 'covaxin', 'vaccination', 'platelet', 'platelets', 'wbc', 'rbc', 'serum', 'cholesterol', 'triglycerides', 'creatinine', 'bilirubin', 'vitamin d', 'cbc', 'lft', 'kft', 'hospital', 'clinic', 'mbbs', 'हीमोग्लोबिन', 'मरीज', 'रोगी', 'अस्पताल', 'चिकित्सालय', 'डॉक्टर', 'आयुष्मान', 'pmjay', 'pm jay', 'abha', 'nursing home', 'consultant'],
        some: ['patient', 'doctor', 'treatment', 'इलाज', 'जांच', 'जाँच', 'blood', 'रक्त', 'medical', 'health', 'mg dl', 'age sex', 'admission', 'discharge', 'dose', 'medicine', 'दवाई', 'abnormal'],
        hint: ['test', 'result', 'normal', 'dr', 'md', 'report'],
        file: ['labreport', 'lab report', 'blood', 'cbc', 'xray', 'mri', 'usg', 'ultrasound', 'ecg', 'echo', 'discharge', 'pathology', 'thyroid', 'sugar', 'lipid', 'medical', 'vaccine', 'vaccination', 'cowin', 'covid', 'hospital', 'thyrocare', 'ayushman', 'abha'],
        fileHint: ['lab', 'report', 'test', 'health', 'ct'],
    },
    {
        category: 'PRESCRIPTION', group: 'medical', emoji: '💊', label: 'Prescription',
        sure: ['prescription', 'प्रिस्क्रिप्शन', 'e prescription', 'eprescription', 'खाने से पहले', 'खाने के बाद', 'before food', 'after food', 'after meals', 'before meals', 'once daily', 'twice daily', 'thrice daily'],
        strong: ['rx', 'tablet', 'tablets', 'capsule', 'capsules', 'syrup', 'injection', 'ointment', 'follow up', 'review after', 'गोली', 'दवा', 'दवाई', 'पर्चा'],
        some: ['tab', 'cap', 'syp', 'inj', 'mg', 'ml', 'od', 'bd', 'tid', 'qid', 'hs', 'sos', 'drops', 'cream', 'dose', 'खुराक', 'सुबह', 'शाम', 'रात', 'दोपहर', 'advice', 'advised', 'सलाह', 'bp', 'pulse', 'complaints', 'days'],
        file: ['prescription', 'rx', 'presc', 'parcha', 'पर्चा'],
        fileHint: ['parchi', 'पर्ची', 'medicine', 'medicines', 'dawai', 'doctor'],
    },
    {
        category: 'MEDICAL_BILL', group: 'medical', emoji: '💊', label: 'Medical Bill',
        sure: ['pharmacy', 'chemist', 'chemists', 'medical store', 'medical hall', 'medicos', 'drug licence', 'drug license', 'hospital bill', 'final bill', 'ipd bill', 'medicine bill', 'pharmacy bill', 'apollo pharmacy', 'medplus', 'netmeds', 'pharmeasy', '1mg', 'tata 1mg', 'jan aushadhi', 'जन औषधि', 'mfd by', 'tablets ip', 'room charges', 'consultation charges', 'consultation fee', 'nursing charges', 'ot charges', 'bed charges'],
        strong: ['batch no', 'b no', 'batch', 'exp date', 'expiry', 'expiry date', 'mfg', 'mfg date', 'pharma', 'pharmaceuticals', 'strip', 'ipd', 'admission no', 'ip no', 'investigation charges', 'medicine charges', 'store below'],
        some: ['mrp', 'pack', 'qty', 'exp', 'medicines', 'schedule h', 'tpa', 'cashless'],
        file: ['pharmacy', 'chemist', 'medplus', 'netmeds', 'pharmeasy', '1mg', 'hospitalbill', 'finalbill', 'medicinebill'],
        fileHint: ['apollo'],
    },

    // ── Insurance ──
    {
        category: 'INSURANCE', group: 'insurance', emoji: '🛡️', label: 'Insurance Policy',
        sure: ['insurance policy', 'policy schedule', 'schedule of insurance', 'certificate of insurance', 'policy document', 'premium receipt', 'renewal premium', 'sum assured', 'sum insured', 'life assured', 'policyholder', 'policy holder', 'life insurance corporation', 'भारतीय जीवन बीमा निगम', 'बीमा पॉलिसी', 'जीवन बीमा', 'health insurance', 'motor insurance', 'package policy', 'insured declared value', 'idv', 'no claim bonus', 'mediclaim', 'irdai', 'pmjjby', 'pmsby', 'jeevan jyoti bima', 'suraksha bima', 'claim settlement', 'insurance company', 'insurance co', 'general insurance', 'life insurance'],
        strong: ['insurance', 'बीमा', 'insured', 'insurer', 'premium', 'प्रीमियम', 'policy no', 'policy number', 'पॉलिसी संख्या', 'पॉलिसी नंबर', 'nominee', 'नामिती', 'maturity date', 'date of commencement', 'risk commencement', 'lic', 'ncb', 'own damage', 'third party', 'claim', 'tpa', 'cashless', 'network hospital', 'policy period', 'period of insurance', 'assured', 'surrender value', 'star health', 'hdfc ergo', 'icici lombard', 'bajaj allianz', 'tata aig', 'new india assurance', 'united india', 'oriental insurance', 'national insurance', 'max life', 'sbi life', 'hdfc life', 'icici prudential', 'kotak life', 'niva bupa', 'care health', 'acko', 'go digit', 'policybazaar', 'reliance general', 'royal sundaram', 'iffco tokio', 'chola ms', 'pnb metlife', 'bharti axa', 'tata aia', 'aditya birla', 'future generali', 'e card', 'health card'],
        some: ['policy', 'पॉलिसी', 'cover', 'coverage', 'renewal', 'proposer', 'proposal', 'rider', 'deductible', 'co pay', 'copay', 'zero dep', 'agent code', 'grace period', 'plan', 'term', 'maturity', 'bonus'],
        file: ['insurance', 'lic', 'policy', 'premium', 'mediclaim', 'ecard', 'tpa', 'starhealth', 'hdfcergo', 'icicilombard', 'bajajallianz', 'acko', 'niva', 'bupa', 'pmjjby', 'pmsby', 'policy schedule', 'premium receipt', 'claim settlement', 'बीमा'],
        fileHint: ['life', 'claim', 'nominee', 'digit'],
    },

    // ── Tax ──
    {
        category: 'TAX_RETURN', group: 'tax', emoji: '📊', label: 'Tax Paper',
        sure: ['income tax return', 'itr v', 'indian income tax return', 'form 16', 'form no 16', 'form 16a', 'form 26as', '26as', 'annual tax statement', 'annual information statement', 'taxpayer information summary', 'assessment year', 'निर्धारण वर्ष', 'tax deducted at source', 'challan 280', 'itns 280', 'itns', 'bsr code', 'challan identification number', 'intimation under section 143', 'centralized processing centre', 'goods and services tax', 'gst registration', 'form gst reg', 'house tax', 'property tax', 'गृहकर', 'गृह कर', 'संपत्ति कर', 'जलकर', 'gross total income', 'taxable income', 'income tax act', 'e filing', 'efiling', 'gstr'],
        strong: ['itr', 'ais', 'tis', 'tds', 'traces', 'income tax', 'आयकर', 'tax payable', 'net tax payable', 'total income', 'section 80c', '80c', '80d', '87a', 'old regime', 'new regime', 'chapter vi a', 'tan', 'deductor', 'deductee', 'advance tax', 'self assessment', 'cpc', 'acknowledgement number', 'trade name', 'legal name', 'municipal corporation', 'nagar nigam', 'नगर निगम', 'नगर पालिका', 'tax'],
        some: ['refund', 'टैक्स', 'gstin', 'deduction', 'exemption', 'rebate', 'cess', 'financial year', 'वित्तीय वर्ष', 'previous year', 'pan'],
        hint: ['gst'],
        file: ['itr', 'itrv', 'form16', 'form 16', 'form16a', 'form 16 a', '26as', 'ais', 'tis', 'incometax', 'housetax', 'propertytax', 'gstr', 'gst reg', 'itns', 'tax', 'tds'],
        fileHint: ['gst', 'refund', 'acknowledgement'],
    },

    // ── Tickets and bookings ──
    {
        category: 'TICKET', group: 'tickets', emoji: '🎫', label: 'Ticket',
        sure: ['electronic reservation slip', 'irctc', 'boarding pass', 'e ticket', 'eticket', 'pnr', 'pnr no', 'pnr number', 'reservation slip', 'journey ticket', 'bookmyshow', 'redbus', 'makemytrip', 'goibibo', 'cleartrip', 'ixigo', 'easemytrip', 'yatra com', 'abhibus', 'hotel voucher', 'hotel booking', 'booking voucher', 'यात्रा टिकट', 'आरक्षण पर्ची', 'इलेक्ट्रॉनिक आरक्षण पर्ची', 'ticket booked', 'booking confirmed', 'admit one', 'yatra registration', 'darshan ticket'],
        strong: ['flight ticket', 'train ticket', 'bus ticket', 'movie ticket', 'ticket', 'टिकट', 'train no', 'train name', 'coach', 'berth', 'quota', 'boarding', 'boarding station', 'departure', 'arrival', 'flight', 'flight no', 'gate', 'terminal', 'baggage', 'cabin baggage', 'web check in', 'passenger', 'passengers', 'यात्री', 'booking id', 'booking ref', 'booking reference', 'cnf', 'gnwl', 'tatkal', 'तत्काल', 'indigo', 'air india', 'vistara', 'spicejet', 'akasa', 'upsrtc', 'msrtc', 'ksrtc', 'rsrtc', 'hrtc', 'gsrtc', 'tsrtc', 'apsrtc', 'roadways', 'check in', 'check out', 'room type', 'show time', 'showtime', 'screen', 'audi', 'venue', 'stadium', 'concert'],
        some: ['yatra', 'yatri', 'yatris', 'pilgrim', 'darshan', 'दर्शन', 'shrine board', 'journey', 'यात्रा', 'travel', 'trip', 'station', 'स्टेशन', 'fare', 'total fare', 'base fare', 'convenience fee', 'adult', 'child', 'duration', 'non stop', 'bus', 'train', 'ट्रेन', 'रेल', 'railway', 'railways', 'airport', 'airline', 'airlines', 'hotel', 'resort', 'guests', 'nights', 'seat', 'seat no', 'rac', 'wl', 'sleeper', 'event'],
        file: ['ticket', 'tickets', 'eticket', 'irctc', 'pnr', 'boarding', 'boardingpass', 'flight', 'train', 'redbus', 'makemytrip', 'mmt', 'goibibo', 'indigo', 'bookmyshow', 'bms', 'itinerary', 'ers', 'hotel voucher', 'upsrtc', 'msrtc', 'ksrtc', 'rsrtc', 'hrtc', 'gsrtc', 'tsrtc', 'apsrtc', 'टिकट'],
        fileHint: ['bus', 'hotel', 'booking', 'travel', 'trip', 'journey', 'voucher'],
    },

    // ── Study ──
    {
        category: 'MARKSHEET', group: 'study', emoji: '🎓', label: 'Marksheet',
        sure: ['marksheet', 'mark sheet', 'marks sheet', 'statement of marks', 'statement of grades', 'grade card', 'grade sheet', 'marks statement', 'अंकपत्र', 'अंक पत्र', 'अंकतालिका', 'अंक तालिका', 'marks obtained', 'central board of secondary education', 'board of secondary education', 'माध्यमिक शिक्षा परिषद', 'secondary school examination', 'senior school certificate examination'],
        strong: ['max marks', 'maximum marks', 'total marks', 'cgpa', 'sgpa', 'percentage', 'first division', 'उत्तीर्ण', 'roll no', 'roll number', 'अनुक्रमांक', 'examination', 'परीक्षा', 'cbse', 'icse', 'high school', 'intermediate', 'हाईस्कूल', 'इंटरमीडिएट', 'semester', 'theory', 'practical', 'credits', 'subject code', 'grade', 'passed'],
        some: ['division', 'marks', 'अंक', 'subject', 'विषय', 'university', 'विश्वविद्यालय', 'college', 'school', 'विद्यालय', 'student', 'छात्र', 'class', 'कक्षा', 'session', 'सत्र', 'board', 'result', 'परिणाम'],
        file: ['marksheet', 'result', 'gradecard', 'transcript', 'अंकपत्र'],
        fileHint: ['grade', 'cbse', 'board', 'semester', 'sem', 'degree', 'provisional', 'migration', 'highschool', 'high school', 'intermediate', 'inter'],
    },
    {
        category: 'ADMIT_CARD', group: 'study', emoji: '🎟️', label: 'Admit Card',
        sure: ['admit card', 'hall ticket', 'प्रवेश पत्र', 'e admit card', 'call letter', 'exam city slip', 'city intimation slip', 'instructions to candidates', 'national testing agency'],
        strong: ['examination centre', 'exam centre', 'test centre', 'reporting time', 'gate closing time', 'centre code', 'exam date', 'date of examination', 'परीक्षा केंद्र', 'परीक्षा तिथि', 'nta', 'candidate', 'अभ्यर्थी', 'invigilator', 'application no', 'application number'],
        some: ['exam', 'परीक्षा', 'shift', 'thumb impression', 'photograph', 'signature of candidate'],
        file: ['admit', 'admitcard', 'hallticket', 'hall ticket', 'callletter', 'datesheet', 'date sheet'],
        fileHint: ['hall', 'jee', 'neet', 'cuet', 'upsc', 'ssc', 'exam'],
    },
    {
        category: 'CERTIFICATE', group: 'study', emoji: '📜', label: 'Certificate',
        sure: ['certificate of completion', 'certificate of achievement', 'certificate of participation', 'certificate of merit', 'certificate of appreciation', 'course completion', 'successfully completed', 'nptel', 'coursera', 'udemy', 'edx', 'swayam', 'simplilearn', 'great learning', 'skill india', 'nsdc', 'participation certificate', 'merit certificate', 'bonafide certificate', 'bonafide', 'bona fide', 'transfer certificate', 'school leaving certificate', 'migration certificate', 'provisional certificate', 'degree certificate', 'character certificate'],
        strong: ['certify', 'certified that', 'awarded to', 'presented to', 'completion', 'course', 'workshop', 'webinar', 'participation', 'achievement', 'credential', 'certificate id'],
        some: ['certificate', 'this is to certify', 'training', 'grade', 'score', 'hours', 'weeks', 'institute', 'academy'],
        file: ['certificate', 'cert', 'certification', 'nptel', 'coursera', 'udemy', 'bonafide', 'tc'],
        fileHint: ['course', 'participation', 'achievement', 'award'],
    },
    {
        category: 'EDUCATION', group: 'study', emoji: '📚', label: 'Study Material',
        sure: ['ncert', 'national scholarship portal', 'scholarship', 'post matric', 'pre matric', 'question paper', 'question bank', 'sample paper', 'model paper', 'previous year question', 'previous year questions', 'syllabus', 'lecture notes', 'lab manual', 'practical file', 'answer key', 'marking scheme', 'all questions are compulsory', 'general instructions', 'learning objectives', 'learning outcomes', 'course outcomes', 'प्रश्न पत्र', 'पाठ्यक्रम', 'प्रश्नावली', 'textbook', 'arxiv', 'time allowed'],
        strong: ['institute name', 'year of study', 'admission form', 'tuition fee', 'physics wallah', 'unacademy', 'byju s', 'vedantu', 'aakash institute', 'allen career institute', 'chapter', 'अध्याय', 'exercise', 'अभ्यास', 'lecture', 'assignment', 'tutorial', 'worksheet', 'theorem', 'lemma', 'derivation', 'section a', 'abstract', 'et al', 'bibliography', 'apparatus', 'course code', 'question', 'questions', 'प्रश्न', 'unit', 'module', 'notes'],
        some: ['proof', 'equation', 'formula', 'definition', 'explain', 'define', 'describe', 'discuss', 'answer', 'उत्तर', 'conclusion', 'references', 'doi', 'journal', 'university', 'semester', 'experiment', 'aim', 'observation', 'procedure', 'example', 'examples', 'solution', 'solutions', 'class', 'कक्षा', 'student', 'students', 'teacher', 'lesson', 'पाठ', 'topic', 'topics', 'marks', 'अंक', 'exam', 'परीक्षा', 'cbse', 'iit', 'jee', 'neet', 'cuet', 'upsc', 'ssc', 'ibps', 'rrb', 'dpp', 'daily practice problem', 'kinematics', 'isbn', 'preface', 'edition', 'उदाहरण', 'परिभाषा', 'सूत्र', 'प्रयोग', 'सिद्धांत',
            // Subject words students' notes are full of.
            'database', 'relational', 'schema', 'query', 'queries', 'sql', 'tuple', 'primary key', 'foreign key', 'normalization', 'algorithm', 'algorithms', 'data structure', 'data structures', 'operating system', 'operating systems', 'compiler', 'computer networks', 'programming', 'object oriented', 'linked list', 'binary tree', 'time complexity', 'osi model', 'velocity', 'acceleration', 'momentum', 'electric field', 'magnetic field', 'thermodynamics', 'optics', 'atoms', 'molecule', 'molecules', 'chemical reaction', 'organic chemistry', 'periodic table', 'integration', 'differentiation', 'derivative', 'matrices', 'determinant', 'determinants', 'vectors', 'probability', 'trigonometry', 'photosynthesis', 'genetics', 'chromosome', 'organism', 'ecosystem', 'journal entry', 'journal entries', 'ledger', 'trial balance', 'bank reconciliation statement'],
        hint: ['introduction', 'contents', 'figure', 'fig', 'table', 'page', 'book', 'पुस्तक', 'summary', 'diagram'],
        file: ['notes', 'dpp', 'chapter', 'lecture', 'assignment', 'syllabus', 'questionpaper', 'samplepaper', 'pyq', 'ncert', 'tutorial', 'worksheet', 'textbook', 'ebook', 'mcq', 'unit', 'module', 'quiz', 'solutions', 'study', 'handout', 'slides', 'question paper', 'sample paper', 'lab manual', 'nsp', 'scholarship'],
        fileHint: ['ch', 'class', 'sem', 'lab', 'practical', 'book', 'physics', 'chemistry', 'biology', 'maths', 'math', 'mathematics', 'science', 'history', 'geography', 'civics', 'economics', 'english', 'hindi', 'sanskrit', 'accountancy', 'accounts', 'computer', 'dbms', 'os', 'dsa', 'java', 'python', 'algorithm', 'algorithms', 'exam', 'test', 'midterm', 'endsem', 'formula', 'formulas', 'jee', 'neet', 'upsc', 'gate', 'lect', 'manual', 'solution', 'paper', 'revision', 'programming'],
    },

    // ── Other: kinds people keep that have no tile ──
    {
        category: 'RESUME', group: 'other', emoji: '📋', label: 'Resume / CV',
        sure: ['curriculum vitae', 'resume', 'career objective', 'professional summary', 'technical skills', 'key skills', 'languages known', 'hobbies', 'biodata', 'bio data', 'बायोडाटा', 'work experience', 'professional experience', 'personal details', 'extra curricular', 'personal profile'],
        strong: ['skills', 'experience', 'education', 'projects', 'internship', 'internships', 'certifications', 'achievements', 'linkedin', 'github', 'objective', 'strengths', 'declaration', 'marital status'],
        some: ['b tech', 'btech', 'mba', 'bca', 'mca', 'bsc', 'graduation', 'responsibilities', 'developed', 'email', 'nationality', 'date of birth', 'father s name'],
        file: ['resume', 'cv', 'biodata', 'curriculum'],
        fileHint: ['profile'],
    },
    {
        category: 'JOB_LETTER', group: 'other', emoji: '💼', label: 'Job Letter',
        sure: ['offer letter', 'letter of offer', 'appointment letter', 'letter of appointment', 'experience letter', 'experience certificate', 'relieving letter', 'joining letter', 'we are pleased to offer', 'pleased to offer you', 'full and final settlement', 'resignation letter', 'letter of intent', 'internship certificate', 'internship completion'],
        strong: ['date of joining', 'probation', 'probation period', 'notice period', 'human resources', 'hr department', 'reporting manager', 'employment', 'terms of employment', 'confidentiality', 'non disclosure', 'worked with us', 'tenure', 'relieved', 'we wish him', 'we wish her', 'internship', 'intern', 'designation'],
        some: ['ctc', 'company', 'position', 'role', 'joining', 'manager', 'employer', 'office'],
        file: ['offerletter', 'offer letter', 'appointment letter', 'experience letter', 'relieving', 'joining letter', 'internship', 'loi', 'resignation'],
        fileHint: ['offer'],
    },
    {
        category: 'PROPERTY_DOC', group: 'other', emoji: '🏠', label: 'Property Document',
        sure: ['rent agreement', 'rental agreement', 'lease agreement', 'lease deed', 'leave and licence', 'leave and license', 'sale deed', 'gift deed', 'conveyance deed', 'agreement to sell', 'power of attorney', 'e stamp', 'estamp', 'non judicial', 'stamp duty', 'sub registrar', 'बैनामा', 'विक्रय पत्र', 'विक्रय विलेख', 'उप निबंधक', 'खसरा', 'खतौनी', 'जमाबंदी', 'दाखिल खारिज', 'encumbrance certificate', 'allotment letter', 'possession letter', 'सातबारा', 'मौजा', 'affidavit', 'शपथ पत्र', 'हलफनामा', 'solemnly affirm', 'deponent'],
        strong: ['agreement', 'अनुबंध', 'deed', 'विलेख', 'lessor', 'lessee', 'licensor', 'licensee', 'first party', 'second party', 'प्रथम पक्ष', 'द्वितीय पक्ष', 'witnesses', 'witness', 'गवाह', 'hereinafter', 'whereas', 'premises', 'security deposit', 'monthly rent', 'plot no', 'flat no', 'square feet', 'sq ft', 'carpet area', 'super area', 'notary', 'registry', 'रजिस्ट्री', 'khasra', 'khatauni', 'mutation', 'stamp paper', 'विक्रेता', 'क्रेता'],
        some: ['rent', 'किराया', 'landlord', 'tenant', 'deposit', 'possession', 'owner', 'buyer', 'seller', 'vendor', 'purchaser', 'consideration', 'executed', 'stamp', 'property', 'संपत्ति', 'भूमि', 'जमीन', 'मकान', 'plot'],
        file: ['agreement', 'rentagreement', 'rent agreement', 'lease', 'deed', 'registry', 'property', 'estamp', 'khatauni', 'khasra', 'bainama', 'affidavit', 'poa', 'noc'],
        fileHint: ['stamp'],
    },
    {
        category: 'GENERAL_DOCUMENT', group: 'other', emoji: '📄', label: 'Document',
        sure: ['undersigned is directed', 'dear residents', 'user manual', 'instruction manual', 'owners manual', 'owner s manual', 'warranty card', 'warranty certificate', 'shubh vivah', 'शुभ विवाह', 'wedding invitation', 'cordially invite', 'request the pleasure', 'सादर आमंत्रित', 'office memorandum', 'press release', 'हनुमान चालीसा', 'chalisa', 'चालीसा', 'आरती', 'panchang', 'पंचांग', 'kundli', 'कुंडली', 'epaper', 'e paper', 'ई पेपर', 'dainik jagran', 'दैनिक जागरण', 'amar ujala', 'अमर उजाला', 'dainik bhaskar', 'दैनिक भास्कर', 'hindustan times', 'times of india', 'navbharat times', 'नवभारत टाइम्स', 'rajasthan patrika', 'राजस्थान पत्रिका', 'prabhat khabar', 'प्रभात खबर', 'punjab kesari', 'पंजाब केसरी', 'jansatta', 'जनसत्ता', 'lokmat', 'लोकमत', 'indian express', 'the hindu', 'economic times', 'business standard'],
        strong: ['annual general meeting', 'agenda', 'invitation', 'निमंत्रण', 'आमंत्रण', 'wedding', 'विवाह', 'marriage', 'reception', 'engagement', 'birthday', 'anniversary', 'circular', 'परिपत्र', 'notification', 'अधिसूचना', 'notice', 'सूचना', 'public notice', 'सार्वजनिक सूचना', 'आवश्यक सूचना', 'newsletter', 'brochure', 'catalogue', 'menu', 'warranty', 'manual', 'troubleshooting', 'safety instructions', 'specifications', 'news', 'समाचार', 'editorial', 'recipe', 'ingredients', 'mantra', 'भजन', 'prayer'],
        some: ['features', 'model no', 'guarantee', 'प्रार्थना', 'शुभ', 'आशीर्वाद', 'blessings', 'venue', 'rsvp', 'society', 'residents', 'members', 'meeting', 'बैठक'],
        file: ['manual', 'invitation', 'invite', 'wedding', 'shaadi', 'wedding card', 'shaadi card', 'menu', 'brochure', 'catalogue', 'notice', 'circular', 'newsletter', 'epaper', 'newspaper', 'chalisa', 'aarti'],
        fileHint: ['warranty', 'news'],
    },
];

/** Labels earlier versions of the classifier wrote into stored rows. */
const OLD_LABELS = ['Aadhaar Card', 'PAN Card', 'Voter ID', 'Driving License', 'Passport', 'Bank Statement', 'Invoice', 'Receipt', 'Salary Slip', 'Tax Return', 'Marksheet', 'Certificate', 'Resume / CV', 'Insurance Policy', 'Insurance', 'Electricity Bill', 'Phone / Internet Bill', 'Medical Report', 'Property Document', 'Education', 'Document'];

/** Every label a stored row can start with, longest first. */
export const ALL_LABELS: ReadonlyArray<string> = [...new Set([...RULES.map(r => r.label), ...OLD_LABELS])].sort((a, b) => b.length - a.length);

const RULE_OF = new Map<DocumentCategory, Rule>(RULES.map(r => [r.category, r]));

/** The tile a kind of paper belongs in. */
export const groupOfCategory = (category: DocumentCategory): PaperGroup => RULE_OF.get(category)?.group ?? 'other';

// ─── Patterns: number shapes that say what a paper is ───────────────────────

interface Pattern {
    re: RegExp;
    category: DocumentCategory;
    weight: number;
}

const PATTERNS: Pattern[] = [
    // The passport's machine-readable line.
    { re: /P<IND/i, category: 'PASSPORT', weight: SURE },
    // Aadhaar: 4-4-4 digits, the first 8 masked or not ("XXXX XXXX 1234", "****-****-1234"), not part of a card number.
    { re: /(?<![\d*xX])(?:\d{4}|\*{4}|[xX]{4})[ -](?:\d{4}|\*{4}|[xX]{4})[ -]\d{4}(?![ -]?\d)/, category: 'AADHAAR_CARD', weight: SOME },
    // PAN (many papers carry one, so only a hint).
    { re: /\b[A-Z]{5}(?:\d{4}|\*{4})[A-Z]\b/, category: 'PAN_CARD', weight: HINT },
    // IFSC.
    { re: /\b[A-Z]{4}0[A-Z0-9]{6}\b/, category: 'BANK_STATEMENT', weight: SOME },
    // GSTIN.
    { re: /\b\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]\b/, category: 'INVOICE', weight: SOME },
    // A dose: 1-0-1, 1-1-1, ½-0-½.
    { re: /(?<![\d./-])[01½]\s*[-–]\s*[01½]\s*[-–]\s*[01½](?![\d./-])/, category: 'PRESCRIPTION', weight: STRONG },
    // "x 5 days", "for 7 days", "5 दिन".
    { re: /(?:\b[x×]|\bfor)\s*\d{1,2}\s*(?:days?|weeks?)\b|\d{1,2}\s*दिन/i, category: 'PRESCRIPTION', weight: SOME },
    // Flight numbers: 6E 2134, AI 101, UK 945, SG 8169, QP 1102, IX 345.
    { re: /\b(?:6E|AI|UK|SG|QP|IX|I5|G8)[ -]?\d{3,4}\b/, category: 'TICKET', weight: SOME },
    // Indian vehicle numbers: UP 15 AB 1234.
    { re: /\b[A-Z]{2}[ -]?\d{1,2}[ -]?[A-Z]{1,3}[ -]?\d{4}\b/, category: 'VEHICLE_PAPER', weight: SOME },
];

/** What DocumentPipeline stores for a PDF it could not read: "Document: <file name>". */
const NO_WORDS = /^\s*Document:\s[^\n]{0,250}\.pdf\s*$/i;

/** NCERT book chapters are named like keac108.pdf, leph101.pdf, jesc1ps.pdf. */
const NCERT_FILE = /^[a-l][ehu][a-z]{2}\d(?:\d\d|ps|an|a\d)$/i;
/** arXiv papers: 1706.03762v7.pdf. */
const ARXIV_FILE = /^\d{4}\.\d{4,5}(?:v\d+)?$/;

// ─── Words ──────────────────────────────────────────────────────────────────

const WORD_SPLIT = /[^\p{L}\p{M}\p{N}]+/u;

const wordsOf = (text: string): string[] => text.split(WORD_SPLIT).filter(Boolean);

/** Lower-case words, Indian digits as 0-9. */
const plainWords = (text: string): string[] => wordsOf(normalizeIndic(text).toLowerCase());

/** The same words with the letters OCR confuses made one (OcrTolerance). */
const shapeWords = (text: string): string[] => wordsOf(shapeText(text));

/** Letters and digits of a word list (to skip short words in the OCR-tolerant pass). */
const letterCount = (words: string[]): number => words.reduce((n, w) => n + [...w].length, 0);

/** A word or phrase one kind lists, with its weight. */
interface Use {
    rule: number;
    weight: number;
    hint: boolean;
}

/** One word or phrase of one tile: counted once however many kinds list it, and however it was found. */
interface Term {
    /** The words as listed ("electricity bill"), for explainDocument. */
    phrase: string;
    group: PaperGroup;
    uses: Use[];
}

/** Words to look for, and the terms they stand for. */
interface Entry {
    words: string[];
    terms: Term[];
}

/** Entries by their first word. */
type TermIndex = Map<string, Entry[]>;

/** Exact words, OCR-tolerant words, and file-name words. */
const EXACT: TermIndex = new Map();
const SHAPED: TermIndex = new Map();
const FILES: TermIndex = new Map();

(() => {
    const terms = new Map<string, Term>();
    const entries = new Map<TermIndex, Map<string, Entry>>([[EXACT, new Map()], [SHAPED, new Map()], [FILES, new Map()]]);
    const termFor = (key: string, group: PaperGroup, use: Use): Term => {
        let term = terms.get(key);
        if (!term) {
            term = { phrase: key.slice(key.lastIndexOf('|') + 1), group, uses: [] };
            terms.set(key, term);
        }
        if (!term.uses.some(u => u.rule === use.rule)) term.uses.push(use);
        return term;
    };
    const register = (index: TermIndex, words: string[], term: Term) => {
        if (!words.length) return;
        const byWords = entries.get(index) as Map<string, Entry>;
        const k = words.join(' ');
        let entry = byWords.get(k);
        if (!entry) {
            entry = { words, terms: [] };
            byWords.set(k, entry);
            const list = index.get(words[0]);
            if (list) list.push(entry);
            else index.set(words[0], [entry]);
        }
        if (!entry.terms.includes(term)) entry.terms.push(term);
    };
    RULES.forEach((rule, i) => {
        const tiers: Array<[string[] | undefined, number]> = [[rule.sure, SURE], [rule.strong, STRONG], [rule.some, SOME], [rule.hint, HINT]];
        for (const [list, weight] of tiers) {
            for (const phrase of list ?? []) {
                const words = plainWords(phrase);
                const term = termFor(`${rule.group}|${words.join(' ')}`, rule.group, { rule: i, weight, hint: weight === HINT });
                register(EXACT, words, term);
                // Words of 3 letters or fewer must match exactly ("lic", "tds").
                if (letterCount(words) >= 4) register(SHAPED, shapeWords(phrase), term);
            }
        }
        const fileTiers: Array<[string[] | undefined, number]> = [[rule.file, FILE], [rule.fileHint, FILE_HINT]];
        for (const [list, weight] of fileTiers) {
            for (const phrase of list ?? []) {
                const words = plainWords(phrase);
                register(FILES, words, termFor(`file|${rule.group}|${words.join(' ')}`, rule.group, { rule: i, weight, hint: false }));
            }
        }
    });
})();

/**
 * Adds the terms found in the word list. The longest phrase at a place wins
 * and uses up its words: "train ticket" counts once, not again as "train"
 * and "ticket"; "income tax department" (a PAN card) is not "income tax".
 */
const findTerms = (words: string[], index: TermIndex, found: Set<Term>) => {
    let i = 0;
    while (i < words.length) {
        let best: Entry | null = null;
        for (const entry of index.get(words[i]) ?? []) {
            if (best && entry.words.length <= best.words.length) continue;
            let k = 1;
            while (k < entry.words.length && words[i + k] === entry.words[k]) k++;
            if (k === entry.words.length) best = entry;
        }
        if (best) {
            for (const t of best.terms) found.add(t);
            i += best.words.length;
        } else {
            i++;
        }
    }
};

/** "Bills" → "bill", "Tickets" → "ticket" (not "class", "ais"). */
const singular = (w: string): string => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);

/**
 * A file or folder name as word lists: "ePAN_card2024.pdf" → [epan, card2024],
 * [e, pan, card, 2024]; "Bills" also as [bill].
 */
const fileNameWords = (name: string): string[][] => {
    const stem = name.replace(/\.[a-z0-9]{1,5}$/i, '');
    const parts = wordsOf(normalizeIndic(stem));
    const whole = parts.map(p => p.toLowerCase());
    const split = parts.flatMap(p =>
        p
            .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
            .replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, '$1 $2')
            .replace(/(\p{L})(\p{N})/gu, '$1 $2')
            .replace(/(\p{N})(\p{L})/gu, '$1 $2')
            .toLowerCase()
            .split(' '),
    ).filter(Boolean);
    return [whole, split, split.map(singular)];
};

/** Splits a path or a name into the file name and up to two folders above it. */
const splitPath = (path: string): { name: string; folders: string[] } => {
    const parts = path.replace(/^file:\/\//, '').split('/').filter(Boolean);
    const name = parts.pop() ?? '';
    return { name, folders: parts.slice(-2) };
};

const decode = (s: string): string => {
    try {
        return decodeURIComponent(s);
    } catch {
        return s;
    }
};

// ─── Classifier ─────────────────────────────────────────────────────────────

const ruleIndexOf = (category: DocumentCategory): number => RULES.findIndex(r => r.category === category);
const PATTERN_RULES = PATTERNS.map(p => ({ ...p, rule: ruleIndexOf(p.category) }));
const EDUCATION_RULE = ruleIndexOf('EDUCATION');
const ID_KINDS: ReadonlySet<DocumentCategory> = new Set(['AADHAAR_CARD', 'PAN_CARD', 'VOTER_ID', 'DRIVING_LICENSE', 'PASSPORT', 'RATION_CARD']);
const GROUP_ORDER: ReadonlyArray<PaperGroup> = ['id', 'bills', 'bank', 'medical', 'insurance', 'tax', 'tickets', 'study', 'other'];
const GENERAL = RULE_OF.get('GENERAL_DOCUMENT') as Rule;

/** One tile well past the bar and twice the next: OCR slips can't change it. */
const isClear = (scores: Map<PaperGroup, number>): boolean => {
    let top = 0;
    let second = 0;
    for (const v of scores.values()) {
        if (v > top) {
            second = top;
            top = v;
        } else if (v > second) {
            second = v;
        }
    }
    return top >= 2 * MIN_SCORE && top >= 2 * second;
};

const resultOf = (rule: Rule, score: number): ClassificationResult => ({
    category: rule.category,
    group: rule.group,
    emoji: rule.emoji,
    label: rule.label,
    confidence: Math.min(100, Math.round(score * CONFIDENCE_PER_POINT)),
});

/**
 * Classify a paper from its words and its file name.
 * @param content The words read from it (raw or as stored).
 * @param filePath Its file name or path (folders count at half weight).
 */
export const classifyDocument = (content: string, filePath?: string): ClassificationResult => classify(content, filePath);

/** Why a paper was sorted as it was: tile scores and what scored. For tuning (research/experiments/paper-groups.exp.ts). */
export const explainDocument = (content: string, filePath?: string) => {
    const notes: string[] = [];
    const scores: Partial<Record<PaperGroup, number>> = {};
    const result = classify(content, filePath, notes, scores);
    return { result, scores, notes };
};

const classify = (
    content: string,
    filePath: string | undefined,
    notes?: string[],
    scores?: Partial<Record<PaperGroup, number>>,
): ClassificationResult => {
    const { name, folders } = splitPath(decode(filePath ?? ''));
    let text = content ?? '';
    // A PDF with no readable words is stored as "Document: <file name>".
    if (NO_WORDS.test(text)) text = '';

    const ruleScore = new Float64Array(RULES.length);
    const ruleHints = new Float64Array(RULES.length);
    const groupScore = new Map<PaperGroup, number>();
    const groupHints = new Map<PaperGroup, number>();
    const add = (group: PaperGroup, uses: Use[], why: string, scale = 1) => {
        let best = 0;
        let bestIsHint = false;
        for (const u of uses) {
            let w = u.weight * scale;
            if (u.hint) {
                w = Math.min(w, HINT_CAP - ruleHints[u.rule]);
                if (w <= 0) continue;
                ruleHints[u.rule] += w;
            }
            ruleScore[u.rule] += w;
            if (w > best) {
                best = w;
                bestIsHint = u.hint;
            }
        }
        if (bestIsHint) {
            const used = groupHints.get(group) ?? 0;
            best = Math.min(best, HINT_CAP - used);
            if (best <= 0) return;
            groupHints.set(group, used + best);
        }
        groupScore.set(group, (groupScore.get(group) ?? 0) + best);
        notes?.push(`${why} → ${group} +${best}`);
    };

    const words = new Set<Term>();
    if (text.trim()) {
        findTerms(plainWords(text), EXACT, words);
        for (const term of words) add(term.group, term.uses, term.phrase);
        for (const p of PATTERN_RULES) {
            if (p.re.test(text)) add(RULES[p.rule].group, [{ rule: p.rule, weight: p.weight, hint: p.weight === HINT }], `pattern ${p.re.source.slice(0, 12)}`);
        }
    }

    if (name) {
        const found = new Set<Term>();
        for (const parts of fileNameWords(name)) findTerms(parts, FILES, found);
        for (const term of found) add(term.group, term.uses, `file ${term.phrase}`);
        const stem = name.replace(/\.pdf$/i, '');
        if (NCERT_FILE.test(stem) || ARXIV_FILE.test(stem)) add('study', [{ rule: EDUCATION_RULE, weight: FILE, hint: false }], 'file shape');
        const inFolders = new Set<Term>();
        for (const folder of folders) for (const parts of fileNameWords(folder)) findTerms(parts, FILES, inFolders);
        for (const term of inFolders) if (!found.has(term)) add(term.group, term.uses, `folder ${term.phrase}`, 0.5);
    }

    // OCR slips ("bi11", "Staternent") are looked for only when the plain
    // words leave the paper undecided: most papers are clear without them.
    if (text.trim() && !isClear(groupScore)) {
        const shaped = new Set<Term>();
        findTerms(shapeWords(text), SHAPED, shaped);
        for (const term of shaped) if (!words.has(term)) add(term.group, term.uses, `~${term.phrase}`);
    }

    // A form that asks for "Aadhaar / PAN / Passport / Voter ID" is not an ID.
    const idKindsNamed = RULES.filter((r, i) => ID_KINDS.has(r.category) && ruleScore[i] >= STRONG).length;
    if (idKindsNamed >= 3) {
        const best = Math.max(...RULES.map((r, i) => (ID_KINDS.has(r.category) ? ruleScore[i] : 0)));
        groupScore.set('id', best / 2);
        notes?.push(`${idKindsNamed} kinds of ID named → id ${best / 2}`);
    }

    if (scores) for (const [g, v] of groupScore) scores[g] = v;

    let top: PaperGroup = 'other';
    let topScore = 0;
    let second = 0;
    for (const g of GROUP_ORDER) {
        const s = groupScore.get(g) ?? 0;
        // A tie with Other stays in Other: as many words of a notice as of a bill.
        if (s > topScore || (s === topScore && s > 0 && g === 'other')) {
            second = topScore;
            top = g;
            topScore = s;
        } else if (s > second) {
            second = s;
        }
    }
    if (topScore < MIN_SCORE) return resultOf(GENERAL, topScore);

    // A newspaper, a checklist or a notice speaks of many tiles at once.
    const tilesNamed = GROUP_ORDER.filter(g => g !== 'other' && (groupScore.get(g) ?? 0) >= MIN_SCORE).length;
    if (top !== 'other' && tilesNamed >= 4 && topScore < 2 * second) return resultOf(GENERAL, second);

    let bestRule = -1;
    RULES.forEach((r, i) => {
        if (r.group === top && ruleScore[i] > 0 && (bestRule < 0 || ruleScore[i] > ruleScore[bestRule])) bestRule = i;
    });
    return resultOf(bestRule >= 0 ? RULES[bestRule] : GENERAL, topScore);
};

/**
 * The words of a stored PDF row, without what the pipeline put in front of
 * them: its title, the label it was given then and its file name
 * (DocumentPipeline stores "<title> <label> <file name> <words>"). The old
 * label must not vote: a paper once called "Receipt" would stay a receipt.
 */
export const storedPaperWords = (content: string, title: string | null | undefined, fileName: string): string => {
    let rest = content ?? '';
    const cut = (prefix: string): boolean => {
        const p = prefix.trim();
        if (!p || !rest.startsWith(p)) return false;
        if (rest.length > p.length && rest[p.length] !== ' ') return false;
        rest = rest.slice(p.length).trimStart();
        return true;
    };
    const cutEither = (s: string) => cut(s) || cut(maskSensitiveData(s));
    if (title && cutEither(title)) {
        ALL_LABELS.some(label => cut(label));
        cutEither(fileName.replace(/\.pdf$/i, ''));
    }
    return rest;
};

// ─── Smart Title Extractor ──────────────────────────────────────────────────

/**
 * Extract an intelligent title from content + classification.
 * Falls back to cleaned filename if content-based extraction fails.
 *
 * Examples:
 *   "scan_20240215.pdf" + content with "SBI" + "Account Statement" → "Bank Statement — SBI"
 *   "download(3).pdf" + an Aadhaar letter → "Aadhaar Card — ****-****-1234"
 *   "My_Resume_2024.pdf" → "My_Resume_2024" (the file name)
 */
export const extractSmartTitle = (
    content: string,
    fileName: string,
    classification: ClassificationResult,
): string => {
    const cleanFileName = fileName.replace(/\.pdf$/i, '').trim();

    // Check if filename is a generic camera/scanner dump
    const isGenericName = /^(scan|download|img|image|doc\d|whatsapp|wa\d+)/i.test(cleanFileName);

    // Only try to override the title if the filename is garbage
    if (isGenericName) {
        if (classification.confidence > 40 && classification.category !== 'GENERAL_DOCUMENT') {
            const identifier = extractIdentifier(content, classification.category);
            if (identifier) {
                return maskSensitiveData(`${classification.label} — ${identifier}`);
            }
        }

        if (content.length > 5) {
            const firstLine = content
                .split(/[\n\r]+/)
                .map(l => l.trim())
                .find(l => l.length > 8 && l.length < 60);

            if (firstLine) {
                // The title column is stored as-is (indexDocument only masks content),
                // so a first line like a PAN number or phone must be masked here.
                return maskSensitiveData(firstLine);
            }
        }
    }

    // Default to the actual filename (which is what users expect)
    return cleanFileName || 'Untitled Document';
};

const BANK_NAMES: Array<[RegExp, string]> = [
    [/\bsbi\b|state bank of india/i, 'SBI'],
    [/\bhdfc\b/i, 'HDFC'],
    [/\bicici\b/i, 'ICICI'],
    [/\baxis bank\b/i, 'AXIS'],
    [/\bkotak\b/i, 'KOTAK'],
    [/\bpnb\b|punjab national bank/i, 'PNB'],
    [/\bbank of baroda\b|\bbob\b/i, 'BOB'],
    [/\bcanara\b/i, 'CANARA'],
    [/\bunion bank\b/i, 'UNION BANK'],
    [/\bidbi\b/i, 'IDBI'],
    [/\byes bank\b/i, 'YES BANK'],
    [/\bindusind\b/i, 'INDUSIND'],
];

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/**
 * Extract a human-readable identifier from the content based on document type.
 * e.g., For BANK_STATEMENT → "SBI", for AADHAAR → "****-****-1234"
 */
const extractIdentifier = (content: string, category: DocumentCategory): string | null => {
    switch (category) {
        case 'BANK_STATEMENT': {
            const found = BANK_NAMES.find(([re]) => re.test(content));
            return found ? found[1] : null;
        }
        case 'AADHAAR_CARD': {
            // 12-digit Aadhaar (XXXX XXXX 1234): only the last four are kept.
            const match = content.match(/(?<!\d)\d{4}\s?\d{4}\s?\d{4}(?!\d)/);
            return match ? `****-****-${match[0].slice(-4)}` : null;
        }
        case 'INVOICE': {
            // "Invoice No: AB-123", "Invoice # 4567": a number with at least one digit.
            const match = content.match(/\binv(?:oice)?\.?\s*(?:no\.?|number|#)?\s*[:#.-]?\s*([A-Z0-9][A-Z0-9/-]*\d[A-Z0-9/-]*)/i);
            return match ? `#${match[1]}` : null;
        }
        case 'SALARY_SLIP': {
            const lc = content.toLowerCase();
            const month = MONTHS.findIndex(m => new RegExp(`\\b(${m}|${m.slice(0, 3)})\\b`).test(lc));
            const year = content.match(/\b20[1-3]\d\b/);
            if (month >= 0 && year) return `${MONTHS[month].charAt(0).toUpperCase()}${MONTHS[month].slice(1)} ${year[0]}`;
            return null;
        }
        default:
            return null;
    }
};

/**
 * What real Indian PDFs give the classifier: the words Pinpointer stores for
 * them (OCR of the first 500 characters of pages 1–3, or a digital PDF's
 * own text), space-joined, with the file name they usually arrive with.
 * Written from the layouts of the real papers; every name and number is made
 * up (numbers are masked or fake). Used by DocumentClassifier.test.ts, and by
 * research/experiments/paper-groups.exp.ts to count how many land in Other.
 */
export type SampleGroup = 'id' | 'bills' | 'bank' | 'medical' | 'insurance' | 'tax' | 'tickets' | 'study' | 'other';

export interface PaperSample {
  /** The file name on the phone. */
  name: string;
  /** The stored words. */
  text: string;
  /** The Papers tile it belongs in. */
  group: SampleGroup;
  /** Other tiles that are a fair answer too. */
  alsoOk?: SampleGroup[];
}

export const PAPER_SAMPLES: PaperSample[] = [
  // ── ID cards and government papers ──────────────────────────────────────
  {
    name: 'EAadhaar_0000XXXX7788_15092025112233_123456.pdf',
    text: 'Document: EAadhaar_0000XXXX7788_15092025112233_123456.pdf',
    group: 'id',
  },
  {
    name: 'aadhar sunita.pdf',
    text: 'भारतीय विशिष्ट पहचान प्राधिकरण Unique Identification Authority of India नामांकन क्रम / Enrolment No.: 1234/56789/01234 To Sunita Devi W/O Ramesh Kumar House No 12 Gali No 3 Shastri Nagar Meerut Uttar Pradesh 250002 Mobile: ******3210 आपका आधार क्रमांक / Your Aadhaar No. : ****-****-4821 आधार - आम आदमी का अधिकार',
    group: 'id',
  },
  {
    name: 'CamScanner 03-12-2024 10.15.pdf',
    text: 'भारत सरकार Government of India सुनीता देवी Sunita Devi जन्म तिथि/DOB: 12/03/1961 महिला/ FEMALE ****-****-4821 मेरा आधार, मेरी पहचान',
    group: 'id',
  },
  {
    name: 'ePAN_card.pdf',
    text: "आयकर विभाग INCOME TAX DEPARTMENT भारत सरकार GOVT. OF INDIA स्थायी लेखा संख्या कार्ड Permanent Account Number Card ABCDE****F नाम / Name RAMESH KUMAR पिता का नाम / Father's Name SURESH KUMAR जन्म की तारीख / Date of Birth 05/08/1985 e-PAN",
    group: 'id',
  },
  {
    name: 'e-EPIC_ABC1234567.pdf',
    text: "ELECTION COMMISSION OF INDIA भारत निर्वाचन आयोग Elector Photo Identity Card निर्वाचक फोटो पहचान पत्र ABC1234567 Elector's Name : Ramesh Kumar निर्वाचक का नाम : रमेश कुमार Father's Name : Suresh Kumar Gender : Male Date of Birth/Age : 05-08-1985 Assembly Constituency No. and Name : 45 - Meerut Cantt Part No. and Name : 112 Prathmik Vidyalaya",
    group: 'id',
  },
  {
    name: 'DrivingLicense.pdf',
    text: 'Driving Licence Union of India Issued by: Transport Department Uttar Pradesh DL No: UP15 20190012345 Date of Issue: 14-02-2019 Valid Till (NT): 13-02-2039 Name: RAMESH KUMAR S/D/W of: SURESH KUMAR Blood Group: B+ Address: 12 Shastri Nagar Meerut Class of Vehicle: LMV MCWG Issuing Authority RTO Meerut',
    group: 'id',
  },
  {
    name: 'passport front back.pdf',
    text: 'REPUBLIC OF INDIA भारत गणराज्य Type/प्रकार P Country Code/देश कोड IND Passport No./पासपोर्ट नं. Z1234567 Surname/उपनाम KUMAR Given Name(s)/दिया गया नाम RAMESH Nationality/राष्ट्रीयता INDIAN Sex M Date of Birth 05/08/1985 Place of Birth MEERUT, UTTAR PRADESH Place of Issue GHAZIABAD Date of Issue 10/01/2018 Date of Expiry 09/01/2028 P<INDKUMAR<<RAMESH<<<<<<<<<<<<<<<<<<<<<<<<<<<',
    group: 'id',
  },
  {
    name: 'AppointmentReceipt.pdf',
    text: 'Passport Seva Online Portal Ministry of External Affairs Government of India Appointment Receipt Application Reference Number (ARN): 23-100012345678 Applicant Name: RAMESH KUMAR Appointment Date: 15/04/2023 Passport Seva Kendra: Ghaziabad Please carry original documents for verification Fee paid Rs 1500',
    group: 'id',
  },
  {
    name: 'ration_card.pdf',
    text: 'खाद्य एवं रसद विभाग, उत्तर प्रदेश राशन कार्ड (पात्र गृहस्थी) राशन कार्ड संख्या: 2134567890123 कार्डधारक का नाम: सुनीता देवी पिता/पति का नाम: रमेश कुमार उचित दर विक्रेता: श्याम लाल जनपद: मेरठ सदस्यों का विवरण क्रम नाम संबंध आयु',
    group: 'id',
  },
  {
    name: 'RC.pdf',
    text: "Form 23 (See Rule 48) Certificate of Registration Government of Uttar Pradesh Transport Department Registration No.: UP15AB1234 Date of Regn.: 22-06-2020 Regn. Validity: 21-06-2035 Owner Name: RAMESH KUMAR Son/Wife/Daughter of: SURESH KUMAR Chassis No.: MA3EJKD1S00XXXXXX Engine No.: K12MN1XXXXXX Maker's Name: MARUTI SUZUKI INDIA LTD Model Name: SWIFT VXI Vehicle Class: Motor Car (LMV) Fuel: PETROL Seating Capacity 5",
    group: 'id',
  },
  {
    name: 'birth certificate aarav.pdf',
    text: 'Government of Uttar Pradesh Department of Medical Health and Family Welfare जन्म प्रमाण-पत्र BIRTH CERTIFICATE (Issued under Section 12/17 of the Registration of Births & Deaths Act, 1969) This is to certify that the following information has been taken from the original record of birth Name: AARAV KUMAR Sex: Male Date of Birth: 14-07-2004 Place of Birth: District Hospital Meerut Name of Mother: SUNITA DEVI Name of Father: RAMESH KUMAR Registration Number: B-2004:09-12345 Date of Registration: 20-07-2004',
    group: 'id',
  },
  {
    name: 'caste certificate.pdf',
    text: 'उत्तर प्रदेश शासन अन्य पिछड़ी जाति के लिए जाति प्रमाण पत्र प्रमाण पत्र संख्या: 123451234567 प्रमाणित किया जाता है कि श्री रमेश कुमार पुत्र श्री सुरेश कुमार निवासी ग्राम रसूलपुर तहसील सरधना जनपद मेरठ उत्तर प्रदेश राज्य की अन्य पिछड़ी जाति के व्यक्ति हैं तहसीलदार सरधना ई-डिस्ट्रिक्ट',
    group: 'id',
  },
  {
    name: 'income certificate.pdf',
    text: 'उत्तर प्रदेश शासन आय प्रमाण पत्र प्रमाण पत्र संख्या: 123459876543 प्रमाणित किया जाता है कि श्री रमेश कुमार पुत्र श्री सुरेश कुमार निवासी ग्राम रसूलपुर तहसील सरधना जनपद मेरठ के परिवार की समस्त स्रोतों से वार्षिक आय रुपये 96000 (छियानबे हजार मात्र) है तहसीलदार',
    group: 'id',
  },
  {
    name: 'niwas praman patra.pdf',
    text: 'उत्तर प्रदेश शासन निवास प्रमाण पत्र प्रमाण पत्र संख्या: 123450011223 प्रमाणित किया जाता है कि आरव कुमार पुत्र रमेश कुमार उत्तर प्रदेश राज्य के जनपद मेरठ की तहसील सरधना के ग्राम रसूलपुर के स्थायी निवासी हैं उप जिलाधिकारी',
    group: 'id',
  },
  {
    name: 'ayushman card.pdf',
    text: 'Ayushman Bharat Pradhan Mantri Jan Arogya Yojana PM-JAY ID: P12AB34CD Name: SUNITA DEVI Year of Birth: 1961 Gender: Female National Health Authority Government of India',
    group: 'medical',
    alsoOk: ['id', 'insurance'],
  },

  // ── Bills, receipts and invoices ────────────────────────────────────────
  {
    name: 'BSES_Bill_Oct2025.pdf',
    text: 'BSES Rajdhani Power Limited CIN: U40109DL2001PLC111527 Electricity Bill Bill Month: OCT-2025 CA No.: 15XXXXXXX Name: Ramesh Kumar Bill Date: 05-11-2025 Due Date: 20-11-2025 Sanctioned Load (KW): 4.00 Tariff Category: DOMESTIC Meter No.: 2345678 Previous Reading 12345 Current Reading 12689 Units Consumed: 344 Energy Charges 1,890.50 Fixed Charges 250.00 Electricity Tax 95.20 Amount Payable Rs 2,240.00 Pay online www.bsesdelhi.com',
    group: 'bills',
  },
  {
    name: 'TPDDL_Bill.pdf',
    text: 'Tata Power Delhi Distribution Limited A Tata Power and Delhi Government Joint Venture Bill for the Month of SEP-2025 CA Number: 60012345678 Consumer Name: Sunita Devi Bill Date 03-10-2025 Due Date 18-10-2025 Units Billed 410 Sanctioned Load 5 kW Net Payable Amount ₹ 2,980.00',
    group: 'bills',
  },
  {
    name: 'mahavitaran_bill.pdf',
    text: 'महाराष्ट्र राज्य विद्युत वितरण कंपनी मर्यादित Maharashtra State Electricity Distribution Co. Ltd. ग्राहक क्रमांक Consumer No. 170012345678 बिल महिना Bill Month AUG-25 मीटर क्रमांक Meter No 05612345 मागील रीडिंग चालू रीडिंग वापर युनिट्स 120 वीज आकार देय रक्कम ₹ 980 देय दिनांक 15-09-2025',
    group: 'bills',
  },
  {
    name: 'bill.pdf',
    text: 'उत्तर प्रदेश पावर कारपोरेशन लिमिटेड पश्चिमांचल विद्युत वितरण निगम लिमिटेड विद्युत बिल खाता संख्या: 1234567890 उपभोक्ता का नाम: सुनीता देवी बिल माह: अक्टूबर 2025 स्वीकृत भार: 2 किलोवाट मीटर संख्या: 9876543 पिछली रीडिंग वर्तमान रीडिंग खपत यूनिट 210 कुल देय राशि ₹ 1,465 अंतिम तिथि: 15/11/2025',
    group: 'bills',
  },
  {
    name: 'Airtel_Bill_Oct25.pdf',
    text: "airtel Your Airtel bill Mobile Number: ******3210 Bill Date: 12 Oct 2025 Bill Period: 12 Sep 2025 to 11 Oct 2025 Due Date: 30 Oct 2025 Plan: Airtel Postpaid 499 Previous Balance 0.00 Payments 499.00 This Month's Charges 588.82 Amount Due ₹588.82 Monthly rentals Usage charges Local calls Data usage 75 GB",
    group: 'bills',
  },
  {
    name: 'JioFiber_bill.pdf',
    text: 'Jio Fiber Bill Reliance Jio Infocomm Limited Statement Date 01-Oct-2025 Account Number 4100XXXXXXX Plan Name JioFiber 999 Bill Period 01-Sep-2025 to 30-Sep-2025 Total Amount Payable ₹ 1178.82 Due Date 20-Oct-2025 Tax Invoice Plan Charges 999.00 CGST 9% 89.91 SGST 9% 89.91',
    group: 'bills',
  },
  {
    name: 'bsnl bill.pdf',
    text: 'Bharat Sanchar Nigam Limited (A Govt. of India Enterprise) Telephone Bill Account No: 1012345678 Telephone No: 0121-2XXXXXX Bill No: 9123456 Bill Date: 01/10/2025 Pay by date: 21/10/2025 Broadband Plan: Fibre Basic Total Amount Due ₹ 590.00',
    group: 'bills',
  },
  {
    name: 'TataPlay_invoice.pdf',
    text: 'Tata Play Limited Tax Invoice Subscriber ID: 1012345678 Customer Name: Ramesh Kumar Pack: Hindi Hit Plus HD Recharge Amount: ₹ 450.00 Valid till: 25-Nov-2025',
    group: 'bills',
  },
  {
    name: 'IGL_Bill.pdf',
    text: 'Indraprastha Gas Limited PNG Bill BP Number: 50012345678 Bill Date 02-10-2025 Bill Period 01-08-2025 to 30-09-2025 Previous Reading (SCM) 1234.5 Current Reading (SCM) 1256.0 Consumption (SCM) 21.5 Gas Charges 1,012.00 Amount Payable ₹ 1,035 Due Date 17-10-2025',
    group: 'bills',
  },
  {
    name: 'indane_cash_memo.pdf',
    text: 'इंडेन एलपीजी कैश मेमो Indane LPG Cash Memo उपभोक्ता संख्या: 7584748 वितरक: श्याम गैस एजेंसी बुकिंग दिनांक: 26/05/2025 डिलीवरी दिनांक: 28/05/2025 14.2 किग्रा सिलेंडर रिफिल राशि: ₹ 883.00',
    group: 'bills',
  },
  {
    name: 'DJB_Bill.pdf',
    text: 'Delhi Jal Board दिल्ली जल बोर्ड Water Bill / जल बिल K No: 3248560911 Consumer Name: Anita Singh Meter No: 112233 Previous Reading Current Reading Consumption (KL) 18 Water Charges Sewer Maintenance Charges Net Amount: Rs 1,163 Due Date: 15/12/2025',
    group: 'bills',
  },
  {
    name: 'Invoice_408-1234567-1234567.pdf',
    text: 'Tax Invoice/Bill of Supply/Cash Memo (Original for Recipient) Sold By : Cocoblu Retail Limited Bengaluru PAN No: AAXCC****A GST Registration No: 29AAXCC1234A1ZX Order Number: 408-1234567-1234567 Order Date: 15.10.2025 Invoice Number : BLR8-1234567 Invoice Date : 16.10.2025 Billing Address : Ramesh Kumar Meerut Shipping Address : Ramesh Kumar Meerut Place of supply: UTTAR PRADESH Sl. No Description Unit Price Qty Net Amount Tax Rate Tax Type Tax Amount Total Amount boAt Rockerz 450 IGST 18% TOTAL: ₹1,499.00 Amount in Words: One Thousand Four Hundred Ninety-nine only',
    group: 'bills',
  },
  {
    name: 'OD123456789012345678.pdf',
    text: 'Tax Invoice Sold By: RetailNet, Ship-from Address: Mundka New Delhi GSTIN - 07AAXCR1234B1ZA Order ID: OD123456789012345678 Order Date: 12-10-2025 Invoice Date: 12-10-2025 Bill To Ramesh Kumar Ship To Ramesh Kumar Product Title Qty Gross Amount ₹ Discount Taxable Value IGST ₹ Total ₹ Grand Total ₹ 899.00 Flipkart',
    group: 'bills',
  },
  {
    name: 'swiggy_invoice.pdf',
    text: "Swiggy Order ID: 123456789012 Invoice Restaurant: Haldiram's Delivery to Ramesh Kumar Item Total ₹ 420 Delivery Fee ₹ 25 Platform fee ₹ 5 GST & Restaurant Charges ₹ 31.50 Grand Total ₹ 481.50 Paid via UPI",
    group: 'bills',
  },
  {
    name: 'PhonePe_Receipt.pdf',
    text: 'PhonePe Transaction Successful ₹ 2,500 Paid to Sharma Medical Store sharmamedical@ybl 12 Oct 2025, 07:45 PM Transaction ID T2510121945123456789 UTR: ****-****-5678 Debited from XXXXXXXX1234 State Bank of India',
    group: 'bills',
  },
  {
    name: 'GPay receipt.pdf',
    text: 'Google Pay ₹ 1,200.00 Paid to Ramesh Kirana Store Completed 14 Oct 2025, 6:12 pm UPI transaction ID ****-****-5678 To: RAMESH KIRANA STORE ramesh@okaxis From: SUNITA DEVI (State Bank of India) Google transaction ID CICAgXXXXXX',
    group: 'bills',
  },
  {
    name: 'paytm_recharge.pdf',
    text: 'Paytm Recharge Successful Jio Prepaid Mobile Number ******3210 Plan ₹ 299 Validity 28 days Order ID 31234567890 Transaction ID 2240593267 Paid using UPI',
    group: 'bills',
  },
  {
    name: 'fee receipt sem3.pdf',
    text: 'Meerut Institute of Engineering & Technology FEE RECEIPT Receipt No: 2025/12345 Date: 01/08/2025 Student Name: AARAV KUMAR Roll No: 2201234 Course: B.Tech (CSE) Semester: III Particulars Amount Tuition Fee 45,000 Development Fee 5,000 Exam Fee 2,000 Total 52,000 Mode of Payment: Online Received with thanks',
    group: 'bills',
    alsoOk: ['study'],
  },
  {
    name: 'Rent_Receipt_Oct.pdf',
    text: 'RENT RECEIPT Received with thanks from Mr. Ramesh Kumar a sum of Rs. 12,000/- (Twelve Thousand only) towards rent for the month of October 2025 for the premises at 45 Civil Lines Meerut Landlord: Mohan Lal PAN of Landlord: ABCDE****F Signature (Revenue Stamp)',
    group: 'bills',
  },
  {
    name: 'bill_haldirams.pdf',
    text: "Haldiram's Restaurant GSTIN 09AAXCH1234A1Z5 Bill No: 1234 Table: 5 Date: 12/10/2025 Item Qty Rate Amount Paneer Butter Masala 1 280.00 280.00 Butter Naan 4 60.00 240.00 Sub Total 520.00 CGST 2.5% 13.00 SGST 2.5% 13.00 Grand Total 546.00 Thank you visit again",
    group: 'bills',
  },
  {
    name: 'echallan.pdf',
    text: 'e-Challan Government of Uttar Pradesh Transport Department Challan No: UP12345678901234567 Vehicle No: UP15AB1234 Violation: Over Speeding Fine Amount: ₹ 2000 Status: Unpaid Date of Offence: 02/10/2025 Pay online at echallan.parivahan.gov.in',
    group: 'bills',
    alsoOk: ['other'],
  },
  {
    name: 'receipt.pdf',
    text: 'BSES Rajdhani Power Ltd Payment Receipt CA No: 15XXXXXXX Receipt No: 8812345 Amount Paid: Rs 2,240.00 Payment Date: 15-11-2025 Mode: UPI Thank you for your payment',
    group: 'bills',
  },
  {
    name: 'DOC-20251012-WA0005.pdf',
    text: 'श्री गणेश ट्रेडर्स बिल नं. 245 दिनांक 12/10/2025 ग्राहक का नाम: रमेश कुमार विवरण मात्रा दर राशि सीमेंट 10 बोरी 380 3800 सरिया 50 किलो 62 3100 कुल राशि 6900 जीएसटी सहित',
    group: 'bills',
  },

  // ── Bank, salary, pension, loans, investments ──────────────────────────
  {
    name: 'Acct_Statement_XXXX1234_01102025.pdf',
    text: 'HDFC BANK We understand your world Page No .: 1 Statement of account MR. RAMESH KUMAR Account Branch : MEERUT CANTT City : MEERUT 250001 State : UTTAR PRADESH Phone no. : ******3210 OD Limit : 0.00 Currency : INR Cust ID : 12345678 Account No : 501001234XXXXX A/C Open Date : 01/04/2015 Account Status : Regular RTGS/NEFT IFSC : HDFC0001234 MICR : 250240002 Branch Code : 1234 Nomination : Registered From : 01/09/2025 To : 30/09/2025 Date Narration Chq./Ref.No. Value Dt Withdrawal Amt. Deposit Amt. Closing Balance',
    group: 'bank',
  },
  {
    name: 'sbi_statement_sep.pdf',
    text: 'STATE BANK OF INDIA Account Name : Mrs. SUNITA DEVI Date : 1 Oct 2025 Account Number : 000000XXXXX1234 Account Description : REGULAR SB CHQ-INDIVIDUALS Branch : MEERUT CITY Drawing Power : 0.00 Interest Rate(% p.a.) : 2.7 MOD Balance : 0.00 CIF No. : 8XXXXXXXXX IFS Code : SBIN0001234 MICR Code : 250002001 Nomination Registered : Yes Balance as on 1 Sep 2025 : 45,230.50 Account Statement from 1 Sep 2025 to 30 Sep 2025 Txn Date Value Date Description Ref No./Cheque No. Debit Credit Balance',
    group: 'bank',
  },
  {
    name: 'OpTransactionHistory01-10-2025.pdf',
    text: 'ICICI Bank Statement of Transactions in Savings Account Number: XXXXXXXX1234 in INR for the period September 01, 2025 - September 30, 2025 DATE MODE PARTICULARS DEPOSITS WITHDRAWALS BALANCE 01-09-2025 B/F 23,450.10 02-09-2025 UPI/123456789/Ramesh Kirana 450.00 23,000.10',
    group: 'bank',
  },
  {
    name: '811_statement.pdf',
    text: 'kotak Kotak Mahindra Bank Account Statement 01 Sep 2025 - 30 Sep 2025 Account No. XXXXXXXX1234 Savings Account Opening Balance 12,340.00 Total Withdrawal 8,200.00 Total Deposit 15,000.00 Closing Balance 19,140.00 Date Narration Chq/Ref No Withdrawal (Dr) Deposit (Cr) Balance',
    group: 'bank',
  },
  {
    name: 'CamScanner 10-12-2025 11.20.pdf',
    text: 'पंजाब नैशनल बैंक Punjab National Bank बचत खाता पासबुक Savings Account Passbook शाखा: मेरठ सिटी IFSC: PUNB0123400 खाता संख्या: 1234000100012345 नाम: सुनीता देवी CIF: 123456789 दिनांक विवरण चेक नं. निकासी जमा शेष',
    group: 'bank',
  },
  {
    name: 'post office passbook.pdf',
    text: 'India Post Department of Posts Post Office Savings Bank Passbook Account No 1234567890 Name Sunita Devi Date Particulars Withdrawals Deposits Balance 01/04/2025 By Interest 1,240.00 56,240.00',
    group: 'bank',
  },
  {
    name: 'FD_Receipt.pdf',
    text: 'Fixed Deposit Advice State Bank of India Deposit Account No: 41234567890 Principal Amount: ₹ 2,00,000 Rate of Interest: 6.80% p.a. Date of Deposit: 01/10/2025 Period: 2 Years Maturity Date: 01/10/2027 Maturity Value: ₹ 2,28,000 Nominee: Aarav Kumar Interest Payout: Cumulative',
    group: 'bank',
  },
  {
    name: 'Statement_Oct2025.pdf',
    text: 'SBI Card Credit Card Statement Statement Date 15 Oct 2025 Payment Due Date 04 Nov 2025 Total Amount Due ₹ 18,450.00 Minimum Amount Due ₹ 920.00 Credit Limit ₹ 1,20,000 Available Credit Limit ₹ 1,01,550 Card Number XXXX XXXX XXXX 1234 Transaction Details Date Transaction Details Amount',
    group: 'bank',
  },
  {
    name: 'loan_statement.pdf',
    text: 'HDFC Bank Home Loan Statement of Account Loan Account Number: 612345678 Borrower Name: Ramesh Kumar Loan Amount Sanctioned: ₹ 25,00,000 Rate of Interest: 8.75% EMI: ₹ 22,093 Principal Outstanding: ₹ 18,45,210 Repayment Schedule Instalment No Due Date EMI Principal Interest Balance',
    group: 'bank',
  },
  {
    name: 'CAS_01042025-30092025.pdf',
    text: 'Consolidated Account Statement (CAS) for the period 01-Apr-2025 to 30-Sep-2025 This Consolidated Account Statement is issued by CAMS and KFintech PAN: ABCDE****F Folio No: 12345678 / 90 SBI Bluechip Fund - Regular Plan - Growth Opening Unit Balance 120.456 NAV on 30-Sep-2025 85.12 Market Value ₹ 10,253 SIP Purchase',
    group: 'bank',
  },
  {
    name: 'Payslip_Sep_2025.pdf',
    text: 'ABC Technologies Pvt Ltd Payslip for the month of September 2025 Employee Name: Aarav Kumar Employee ID: EMP1234 Designation: Software Engineer Department: Engineering Bank A/C No: XXXXXX1234 PAN: ABCDE****F UAN: 10012345XXXX Days Paid: 30 Earnings Amount Deductions Amount Basic 30,000 Provident Fund 1,800 HRA 15,000 Professional Tax 200 Special Allowance 12,500 Income Tax 2,100 Total Earnings 57,500 Total Deductions 4,100 Net Pay 53,400',
    group: 'bank',
  },
  {
    name: 'pension_slip_sep.pdf',
    text: 'Pension Slip for the month of September 2025 Pensioner Name: Suresh Kumar PPO No: 123456789 Bank: State Bank of India A/c No: XXXX1234 Basic Pension 22,500 Dearness Relief 11,250 Net Pension 33,750',
    group: 'bank',
  },
  {
    name: 'JeevanPramaan.pdf',
    text: 'Jeevan Pramaan Digital Life Certificate for Pensioners Pramaan ID: 1234ABCD Name of Pensioner: SURESH KUMAR PPO Number: 123456789 Pension Disbursing Agency: State Bank of India Sanctioning Authority: Pr. CCA Date of Certificate: 12/11/2025',
    group: 'bank',
  },
  {
    name: 'EPF_Passbook.pdf',
    text: "Employees' Provident Fund Organisation, India Member Passbook Establishment ID/Name: UPMRT1234567 ABC TECHNOLOGIES PVT LTD Member ID/Name: UPMRT12345670000012345 AARAV KUMAR UAN: 1001234XXXXX Wage Month Transaction Date Particulars Wages EPF Wages EPS Employee Share Employer Share Pension Contribution",
    group: 'bank',
  },
  {
    name: 'cancelled cheque.pdf',
    text: 'Kotak Mahindra Bank Ltd Meerut Branch Pay or Bearer Rupees A/c No. XXXXXXXX1234 IFSC: KKBK0001234 Please sign above CANCELLED',
    group: 'bank',
  },

  // ── Medical ─────────────────────────────────────────────────────────────
  {
    name: 'Report_123456789.pdf',
    text: 'Dr Lal PathLabs Ltd Name : Mrs. SUNITA DEVI Lab No. : 123456789 Ref By : Dr. A K SRIVASTAVA Collected : 12/10/2025 08:30 Age : 64 Years Gender : Female Reported : 12/10/2025 18:12 Report Status : Final Test Name Results Units Bio. Ref. Interval COMPLETE BLOOD COUNT;CBC Hemoglobin 11.2 g/dL 12.00 - 15.00 Packed Cell Volume (PCV) 35.1 % 36.00 - 46.00 RBC Count 4.10 mill/mm3',
    group: 'medical',
  },
  {
    name: 'Thyrocare_Report.pdf',
    text: 'THYROCARE TECHNOLOGIES LIMITED REPORT NAME : RAMESH KUMAR (54Y/M) REF. BY : SELF TEST ASKED : THYROID PROFILE - TOTAL (T3, T4, TSH) TEST NAME TECHNOLOGY VALUE UNITS NORMAL RANGE TOTAL TRIIODOTHYRONINE (T3) C.L.I.A 112 ng/dL 60-200 TOTAL THYROXINE (T4) C.L.I.A 8.1 µg/dL 4.5-12 TSH ULTRASENSITIVE 3.2 µIU/mL 0.3-5.5',
    group: 'medical',
  },
  {
    name: 'MRI report.pdf',
    text: 'Shri Ram Imaging Centre MRI LUMBOSACRAL SPINE Patient Name: Mr. Ramesh Kumar Age/Sex: 54Y/M Ref. Dr: Dr. R P Singh (Ortho) Date: 10/10/2025 Technique: Multiplanar multiecho sequences Findings: Lumbar lordosis is maintained. Disc desiccation is noted at L4-L5 IMPRESSION: Diffuse disc bulge at L4-L5 causing mild compression Dr. Neha Gupta MD (Radiodiagnosis)',
    group: 'medical',
  },
  {
    name: 'USG.pdf',
    text: 'Ultrasound Whole Abdomen Name: Sunita Devi Age: 64 F Referred by: Dr. A K Srivastava Liver: Normal in size and echotexture. Gall Bladder: Multiple calculi seen. CBD normal. Pancreas: Normal. Kidneys: Normal IMPRESSION: Cholelithiasis. Advised clinical correlation.',
    group: 'medical',
  },
  {
    name: 'Discharge_Summary.pdf',
    text: 'Max Super Speciality Hospital Saket DISCHARGE SUMMARY Patient Name: Mrs. Sunita Devi UHID: MAXS.123456 IP No: 2510123 Age/Gender: 64 Yrs/F Consultant: Dr. Anil Sharma (Cardiology) Date of Admission: 02/10/2025 Date of Discharge: 06/10/2025 Diagnosis: Coronary Artery Disease Procedure: PTCA with stenting to LAD Condition at discharge: Stable Medications on discharge: Tab Ecosprin 75 mg 0-1-0',
    group: 'medical',
  },
  {
    name: 'IMG_20251012_prescription.pdf',
    text: 'Dr. A. K. Srivastava MBBS, MD (Medicine) Reg. No. 45678 (UPMC) City Clinic, Shastri Nagar, Meerut Timings: 10 am - 2 pm Name: Mrs Sunita Devi Age/Sex: 64/F Date: 12/10/2025 C/O fever, body ache x 3 days BP 130/84 Pulse 88 Rx 1. Tab Dolo 650 1-1-1 x 5 days 2. Tab Pan 40 1-0-0 x 5 days before breakfast 3. Syp Ascoril 2 tsp TDS x 5 days Adv: CBC, Widal Review after 5 days',
    group: 'medical',
  },
  {
    name: 'DOC-20251010-WA0003.pdf',
    text: 'डॉ. आर. पी. सिंह एम.बी.बी.एस., एम.एस. (हड्डी रोग विशेषज्ञ) सिंह हॉस्पिटल मेरठ मरीज का नाम: रमेश कुमार उम्र: 54 दिनांक: 10/10/2025 Rx 1. Tab Zerodol SP 1-0-1 खाने के बाद 2. Cap Omez 20 1-0-0 खाने से पहले 3. Tab Shelcal 500 0-1-0 x 30 दिन 15 दिन बाद दिखाएं',
    group: 'medical',
  },
  {
    name: 'Prescription_Apollo247.pdf',
    text: 'Apollo 24|7 Online Consultation Prescription Dr. Neha Verma MBBS, MD (General Medicine) Reg No: DMC/12345 Patient: Aarav Kumar, 22 Y, M Consult Date: 05 Oct 2025 Chief Complaints: Sore throat, mild fever Diagnosis: Acute pharyngitis Medicines: Azithromycin 500 mg Tablet 1 tablet once daily x 3 days after food Paracetamol 650 mg Tablet SOS Advice: warm saline gargles',
    group: 'medical',
  },
  {
    name: 'pharmacy bill.pdf',
    text: 'Apollo Pharmacy Apollo Pharmacies Ltd Tax Invoice GSTIN: 09AAXCA1234B1Z2 D.L.No: 20B/UP/MRT/123 21B/UP/MRT/124 Bill No: AP/2510/12345 Date: 12/10/2025 Patient: Sunita Devi Dr: A K Srivastava Product Name Pack Batch Exp Qty MRP Amount DOLO 650MG TAB 15S BT12345 08/27 2 30.91 61.82 PAN 40MG TAB 15S Total 412.50 Discount 41.25 Net Amount 371.25',
    group: 'medical',
    alsoOk: ['bills'],
  },
  {
    name: 'Final_Bill.pdf',
    text: 'Max Super Speciality Hospital FINAL BILL Patient Name: Mrs. Sunita Devi UHID: MAXS.123456 IP No: 2510123 Bed Category: Twin Sharing Date of Admission 02/10/2025 Date of Discharge 06/10/2025 Particulars Amount Room Rent 24,000 Doctor Visit Charges 8,000 Investigations 12,450 Pharmacy 18,230 Procedure Charges (PTCA) 1,85,000 Total Bill Amount 2,47,680 Paid by TPA 2,00,000 Patient Payable 47,680',
    group: 'medical',
    alsoOk: ['bills'],
  },
  {
    name: 'Certificate_12345678901.pdf',
    text: 'Certificate for COVID-19 Vaccination Ministry of Health & Family Welfare Government of India Certificate ID: 12345678901 Beneficiary Details Beneficiary Name: Sunita Devi Age: 64 Gender: Female ID Verified: Aadhaar # XXXXXXXX4821 Beneficiary Reference ID: 12345678901234 Vaccination Details Vaccine Name: COVISHIELD Manufacturer: Serum Institute of India Dose Number: 2 of 2 Date of Dose: 12/08/2021 Vaccinated by: ANM Rekha Vaccination at: PHC Shastri Nagar Meerut',
    group: 'medical',
  },
  {
    name: 'medical certificate.pdf',
    text: 'MEDICAL CERTIFICATE This is to certify that Mr. Aarav Kumar, aged 22 years, was examined by me on 10/10/2025 and was found to be suffering from Viral Fever. He was advised rest from 06/10/2025 to 10/10/2025. He is now fit to resume duties/classes from 11/10/2025. Dr. A K Srivastava MBBS, MD Reg No 45678',
    group: 'medical',
  },
  {
    name: 'report hindi.pdf',
    text: 'जिला चिकित्सालय मेरठ पैथोलॉजी विभाग रोगी का नाम: सुनीता देवी आयु: 64 लिंग: स्त्री जांच का नाम परिणाम सामान्य सीमा हीमोग्लोबिन 11.2 ग्राम% ब्लड शुगर (फास्टिंग) 132 mg/dl',
    group: 'medical',
  },

  // ── Tax ─────────────────────────────────────────────────────────────────
  {
    name: 'ITRV_AY2025-26.pdf',
    text: 'INDIAN INCOME TAX RETURN ACKNOWLEDGEMENT [Where the data of the Return of Income in Form ITR-1 (SAHAJ), ITR-2, ITR-3, ITR-4 (SUGAM), ITR-5, ITR-6, ITR-7 filed and verified] Assessment Year 2025-26 PAN ABCDE****F Name RAMESH KUMAR Status Individual Form Number ITR-1 e-Filing Acknowledgement Number 123456789012345 Gross Total Income 6,45,000 Deductions 1,50,000 Total Income 4,95,000 Net tax payable 0 Taxes Paid 12,400 Tax Payable /(-)Refundable -12,400',
    group: 'tax',
  },
  {
    name: 'ITR1_2025.pdf',
    text: 'FORM ITR-1 SAHAJ INDIAN INCOME TAX RETURN [For individuals being a resident (other than not ordinarily resident) having total income upto Rs.50 lakh] (Refer instructions) Assessment Year 2 0 2 5 - 2 6 PART A GENERAL INFORMATION (A1) First Name (A2) Middle Name (A3) Last Name (A4) PAN (A5) Date of Birth (A6) Aadhaar Number (12 digit) Filed u/s',
    group: 'tax',
  },
  {
    name: 'Form16_2024-25.pdf',
    text: 'FORM NO. 16 [See rule 31(1)(a)] PART A Certificate under section 203 of the Income-tax Act, 1961 for tax deducted at source on salary paid to an employee under section 192 or pension/interest income of specified senior citizen under section 194P Certificate No. ABCDEFG Last updated on 10-Jun-2025 Name and address of the Employer ABC Technologies Pvt Ltd Name and address of the Employee PAN of the Deductor TAN of the Deductor PAN of the Employee Assessment Year Period with the Employer',
    group: 'tax',
  },
  {
    name: '26AS_2025.pdf',
    text: 'Annual Tax Statement Permanent Account Number (PAN) ABCDE****F Current Status of PAN Active Financial Year 2024-25 Assessment Year 2025-26 Name of Assessee RAMESH KUMAR Address of Assessee Meerut Above data / status of PAN is as per PAN details. PART-I - Details of Tax Deducted at Source Sr. No. Name of Deductor TAN of Deductor Total Amount Paid / Credited Total Tax Deducted Total TDS Deposited',
    group: 'tax',
  },
  {
    name: 'AIS_2024-25.pdf',
    text: 'Annual Information Statement (AIS) Financial Year 2024-25 Assessment Year 2025-26 Part A General Information PAN ABCDE****F Aadhaar Number ****-****-4821 Name of Assessee RAMESH KUMAR Part B TDS/TCS Information SFT Information Payment of Taxes Demand and Refund Taxpayer Information Summary',
    group: 'tax',
  },
  {
    name: 'Form16A_SBI.pdf',
    text: 'FORM NO. 16A [See rule 31(1)(b)] Certificate under section 203 of the Income-tax Act, 1961 for tax deducted at source Certificate No. QWERTY1 Name and address of the deductor STATE BANK OF INDIA MEERUT PAN of the deductor TAN of the deductor PAN of the deductee Summary of payment Amount paid/credited Nature of payment 194A Interest other than interest on securities',
    group: 'tax',
  },
  {
    name: 'ChallanReceipt.pdf',
    text: 'Challan Receipt ITNS 280 Tax Applicable (0021) Income Tax (Other than Companies) Assessment Year 2025-26 Type of Payment (100) Advance Tax PAN : ABCDE****F Name : RAMESH KUMAR Amount (in Rs.) : 15,000 Amount (in words) : Rupees Fifteen Thousand Only BSR code : 0001234 Challan No : 12345 Tender Date : 15/09/2025 Bank : State Bank of India',
    group: 'tax',
  },
  {
    name: 'house tax receipt.pdf',
    text: 'नगर निगम मेरठ गृहकर / जलकर रसीद रसीद संख्या: 12345 भवन संख्या: 123/4 वार्ड: 45 स्वामी का नाम: रमेश कुमार वर्ष: 2025-26 गृहकर ₹ 2,340 जलकर ₹ 1,200 कुल जमा राशि ₹ 3,540 भुगतान दिनांक: 10/07/2025',
    group: 'tax',
    alsoOk: ['bills'],
  },
  {
    name: 'GST_REG-06.pdf',
    text: 'Government of India Form GST REG-06 [See Rule 10(1)] Registration Certificate Registration Number: 09ABCDE1234F1Z5 1. Legal Name ABC TRADERS 2. Trade Name, if any ABC TRADERS 3. Constitution of Business Proprietorship 4. Address of Principal Place of Business Meerut 5. Date of Liability 01/04/2025 6. Period of Validity From 01/04/2025 7. Type of Registration Regular',
    group: 'tax',
  },
  {
    name: 'intimation.pdf',
    text: 'Income Tax Department Centralized Processing Center Intimation under section 143(1) of the Income-tax Act, 1961 PAN ABCDE****F Name RAMESH KUMAR Assessment Year 2025-26 Acknowledgement Number 123456789012345 Refund determined 12,400 Comparison of income as provided by the taxpayer and as computed under section 143(1)',
    group: 'tax',
  },

  // ── Insurance ───────────────────────────────────────────────────────────
  {
    name: 'LIC_Policy_Document.pdf',
    text: "LIFE INSURANCE CORPORATION OF INDIA भारतीय जीवन बीमा निगम (Established by the Life Insurance Corporation Act, 1956) POLICY DOCUMENT LIC's Jeevan Anand (Table No. 915) UIN: 512N279V02 Policy Number: 123456789 Name of the Life Assured: Ramesh Kumar Date of Commencement: 15/03/2019 Sum Assured: Rs 5,00,000 Mode of Payment: Yearly Instalment Premium: Rs 24,312 Nominee: Sunita Devi (Wife) Date of Maturity: 15/03/2040",
    group: 'insurance',
  },
  {
    name: 'LIC_premium_receipt.pdf',
    text: 'Life Insurance Corporation of India Renewal Premium Receipt Branch: 34A Meerut Policy No: 123456789 Name of Life Assured: Ramesh Kumar Plan/Term: 915/21 Premium Amount: Rs 24,312.00 Mode: Yly Next Due Date: 15/03/2026 Late Fee: 0.00 Total Amount: Rs 24,859.00 Receipt No: 7654321 Date 12/03/2025',
    group: 'insurance',
  },
  {
    name: 'PolicySchedule.pdf',
    text: 'Star Health and Allied Insurance Co. Ltd. Policy Schedule Family Health Optima Insurance Plan Policy Number: P/123456/01/2025/001234 Period of Insurance: From 01/10/2025 To 30/09/2026 Insured Persons Name Relationship DOB Sum Insured Ramesh Kumar Self Sunita Devi Spouse Basic Sum Insured ₹ 5,00,000 Premium (including GST) ₹ 21,345 IRDAI Registration No. 129',
    group: 'insurance',
  },
  {
    name: '2W_Policy.pdf',
    text: 'HDFC ERGO General Insurance Company Limited Two Wheeler Package Policy - Certificate of Insurance cum Policy Schedule Policy No: 2312 2034 5678 9000 000 Period of Insurance 01/10/2025 to 30/09/2026 Insured Name: Ramesh Kumar Vehicle Registration No: UP15AB1234 Make/Model: HONDA ACTIVA 6G Engine No: JF50E1234567 Chassis No: ME4JF50XXXX Insured Declared Value (IDV) ₹ 52,000 Own Damage Premium Third Party Premium No Claim Bonus 20% Total Premium ₹ 1,875',
    group: 'insurance',
  },
  {
    name: 'car insurance 2025.pdf',
    text: 'ICICI Lombard General Insurance Private Car Package Policy Policy Schedule cum Certificate of Insurance Policy Number: 3001/123456789/00/000 Insured: Ramesh Kumar Registration Number: UP15AB1234 Make: MARUTI SUZUKI Model: SWIFT VXI IDV ₹ 4,20,000 Net Premium ₹ 9,870 GST ₹ 1,777 Total Premium ₹ 11,647',
    group: 'insurance',
  },
  {
    name: 'ecard.pdf',
    text: 'Medi Assist Insurance TPA Pvt Ltd Health ID Card Name: SUNITA DEVI Policy No: 31234567890000 Insurer: The New India Assurance Co. Ltd Member ID: MA123456 Valid From 01/10/2025 Valid Till 30/09/2026 Toll Free 1800 425 9449 For cashless hospitalisation show this card',
    group: 'insurance',
  },
  {
    name: 'Policy_Contract.pdf',
    text: 'Max Life Insurance Company Limited Policy Contract Max Life Smart Secure Plus Plan UIN: 104N118V08 Policy Number: 123456789 Life Insured: Aarav Kumar Policyholder: Aarav Kumar Sum Assured on Death: Rs 1,00,00,000 Policy Term: 40 years Premium Payment Term: 40 years Annualized Premium: Rs 12,400',
    group: 'insurance',
  },
  {
    name: 'pmjjby.pdf',
    text: 'Pradhan Mantri Jeevan Jyoti Bima Yojana (PMJJBY) Acknowledgement Slip cum Certificate of Insurance Name of the insured: Sunita Devi Account No: XXXXXX1234 Nominee: Aarav Kumar Sum Assured Rs 2,00,000 Premium Rs 436 Bank: State Bank of India Meerut',
    group: 'insurance',
  },
  {
    name: 'claim_settlement.pdf',
    text: 'Star Health and Allied Insurance Co. Ltd. Claim Settlement Letter Claim No: CLI/2025/123456 Policy No: P/123456/01/2025/001234 Patient Name: Sunita Devi Hospital: Max Super Speciality Hospital Saket Claimed Amount ₹ 2,47,680 Approved Amount ₹ 2,00,000 Amount paid by NEFT to the hospital',
    group: 'insurance',
    alsoOk: ['medical'],
  },

  // ── Tickets and bookings ────────────────────────────────────────────────
  {
    name: '4512345678.pdf',
    text: 'Electronic Reservation Slip (ERS) Booked from NEW DELHI (NDLS) Start Date* 15-Oct-2025 To HOWRAH JN (HWH) Boarding At NEW DELHI (NDLS) Departure* 16:55 15-Oct-2025 Arrival* 09:55 16-Oct-2025 PNR 4512345678 Train No./Name 12302 / HWH RAJDHANI Class THIRD AC (3A) Quota GENERAL (GN) Distance 1447 KM Booking Date 01-Sep-2025 Passenger Details Name Age Gender Booking Status Current Status 1. RAMESH KUMAR 54 M CNF/B2/45/LOWER CNF/B2/45/LOWER Total Fare ₹ 3,175.40',
    group: 'tickets',
  },
  {
    name: 'ticket hindi.pdf',
    text: 'भारतीय रेल INDIAN RAILWAYS इलेक्ट्रॉनिक आरक्षण पर्ची Electronic Reservation Slip PNR: 2412345678 गाड़ी संख्या/नाम Train No./Name: 12004 / LKO SHATABDI श्रेणी Class: CC आरंभ स्टेशन From: NEW DELHI यात्री का नाम RAMESH KUMAR स्थिति CNF/C3/41',
    group: 'tickets',
  },
  {
    name: 'BoardingPass_6E2134.pdf',
    text: 'IndiGo Boarding Pass Name KUMAR/RAMESH MR From DEL Delhi To BOM Mumbai Flight 6E 2134 Date 18 Oct 2025 Departure 06:15 Gate 42 Boarding 05:30 Seat 14C Seq 87 PNR ABC12X Zone 2 Boarding gate closes 25 minutes prior to departure',
    group: 'tickets',
  },
  {
    name: 'eticket.pdf',
    text: 'AIR INDIA Electronic Ticket Itinerary/Receipt Passenger Name: KUMAR/RAMESH MR Ticket Number: 098 1234567890 Booking Reference (PNR): XYZ123 Issue Date: 01Sep25 Flight AI 865 Date 18Oct Departure DEL 0810 Arrival BOM 1020 Class Economy Status Confirmed Baggage 15K Base Fare INR 4,500 Total INR 6,234',
    group: 'tickets',
  },
  {
    name: 'MMT_ETicket.pdf',
    text: 'MakeMyTrip Booking ID NF2A12345678901234 Your flight ticket is confirmed Delhi to Bengaluru IndiGo 6E-5123 Sat, 18 Oct 2025 Departure 08:30 DEL Terminal 1 Arrival 11:20 BLR Terminal 1 Traveller Ramesh Kumar Adult PNR ABC12X Cabin baggage 7 kg Check-in 15 kg Web check-in is mandatory',
    group: 'tickets',
  },
  {
    name: 'redbus_ticket.pdf',
    text: 'redBus Ticket Ticket No: TN1234567 PNR No: ABCD1234 Shree Mahalaxmi Travels Volvo A/C Multi Axle Semi Sleeper (2+2) Delhi to Jaipur Journey Date: 20 Oct 2025 Reporting time 21:30 Departure 22:00 Boarding Point: Kashmere Gate ISBT Dropping Point: Sindhi Camp Seat No: L12, L13 Passenger: Ramesh Kumar Total Fare ₹ 1,450.00',
    group: 'tickets',
  },
  {
    name: 'upsrtc.pdf',
    text: 'Uttar Pradesh State Road Transport Corporation e-Ticket Ticket No: 123456789 PNR: UP25101234 From: Meerut To: Lucknow Date of Journey: 20/10/2025 Departure: 21:00 Service: Janrath AC Seat No: 23 Fare: ₹ 1,150',
    group: 'tickets',
  },
  {
    name: 'BMS_ticket.pdf',
    text: 'BookMyShow Booking ID: TG7A1B2C Jawan (U/A) Hindi, 2D PVR: Rajhans, Meerut Sun, 19 Oct, 2025 | 06:45 PM SCREEN 3 Seats: GOLD - G12, G13 2 Ticket(s) Ticket Price ₹ 500.00 Convenience fees ₹ 59.00 Total Amount ₹ 559.00 Cancellation not available for this venue',
    group: 'tickets',
  },
  {
    name: 'ticket.pdf',
    text: 'Paytm Insider presents Arijit Singh Live in Concert Venue: Jawaharlal Nehru Stadium, New Delhi Date: 15 Nov 2025 Gates open: 5:00 PM Category: Silver Admit 1 Ticket ID: INS1234567 Name: Aarav Kumar Show this QR code at the entry',
    group: 'tickets',
  },
  {
    name: 'HotelVoucher.pdf',
    text: 'Goibibo Hotel Booking Voucher Booking ID: HTLXYZ123456 Hotel Royal Palace Lucknow Check-in Sat, 18 Oct 2025 12 PM Check-out Mon, 20 Oct 2025 11 AM 2 Nights 1 Room Deluxe Room Guest Name: Ramesh Kumar Adults 2 Inclusions: Breakfast Booking Amount ₹ 5,480 Paid',
    group: 'tickets',
  },

  // ── Study: school, college, exams, books ────────────────────────────────
  {
    name: 'CBSE_Marksheet_2022.pdf',
    text: "Central Board of Secondary Education Marks Statement cum Certificate Secondary School Examination, 2022 This is to certify that AARAV KUMAR Roll No. 12345678 Mother's Name SUNITA DEVI Father's/Guardian's Name RAMESH KUMAR Date of Birth 14-07-2006 School 12345 Kendriya Vidyalaya Meerut Cantt SUB. CODE SUBJECT THEORY IN.AS/PR. TOTAL TOTAL (IN WORDS) POSITIONAL GRADE 184 ENGLISH LNG & LIT. 072 020 092 NINETY TWO A1",
    group: 'study',
  },
  {
    name: 'up board highschool.pdf',
    text: 'माध्यमिक शिक्षा परिषद, उत्तर प्रदेश हाईस्कूल परीक्षा 2020 अंकपत्र सह प्रमाण पत्र अनुक्रमांक 1234567 नाम आरव कुमार विषय पूर्णांक प्राप्तांक हिन्दी 100 78 अंग्रेजी 100 65 गणित 100 88 योग 500 389 परीक्षाफल उत्तीर्ण प्रथम श्रेणी',
    group: 'study',
  },
  {
    name: 'Result_Sem5.pdf',
    text: 'Chaudhary Charan Singh University, Meerut Grade Card B.Tech (Computer Science & Engineering) Semester V Examination: Dec 2024 Name: AARAV KUMAR Enrollment No: CCSU2201234 Roll No: 2201234 Course Code Course Title Credits Grade Grade Points KCS501 Database Management System 4 A 9 SGPA 8.42 CGPA 8.15 Result: PASS',
    group: 'study',
  },
  {
    name: 'AdmitCard.pdf',
    text: "National Testing Agency Joint Entrance Examination (Main) 2025 Admit Card Session 1 (January 2025) Application No. 250310123456 Candidate's Name AARAV KUMAR Father's Name RAMESH KUMAR Roll Number UP0123456789 Paper B.E./B.Tech Date of Examination 24.01.2025 Reporting/Entry time at Centre 07:30 AM Gate Closing time 08:30 AM Timing of Test 09:00 AM to 12:00 PM Test Centre Name ION Digital Zone Meerut IMPORTANT INSTRUCTIONS FOR CANDIDATES",
    group: 'study',
  },
  {
    name: 'hall ticket.pdf',
    text: 'CCS University Meerut Examination Admit Card (Hall Ticket) Odd Semester Examination 2024-25 Roll No: 2201234 Name: AARAV KUMAR Course: B.Tech CSE Semester: V Examination Centre: MIET Meerut Subject Code Subject Name Date Time Signature of Candidate Controller of Examinations',
    group: 'study',
  },
  {
    name: 'OS Unit 3 Notes.pdf',
    text: "UNIT - III PROCESS SYNCHRONIZATION Operating Systems (KCS-401) Prepared by: Dr. S. K. Sharma, Dept. of CSE 3.1 Background Concurrent access to shared data may result in data inconsistency. 3.2 The Critical-Section Problem Each process has a segment of code, called a critical section. Solution to Critical-Section Problem must satisfy: 1. Mutual Exclusion 2. Progress 3. Bounded Waiting 3.3 Peterson's Solution",
    group: 'study',
  },
  {
    name: 'DBMS_Lecture5.pdf',
    text: 'Database Management Systems Lecture 5: Relational Model Example: Consider the bank database schema: branch (branch_name, branch_city, assets) customer (customer_name, customer_street, customer_city) account (account_number, branch_name, balance) depositor (customer_name, account_number) loan (loan_number, branch_name, amount) borrower (customer_name, loan_number) Query 1: Find all loans of over 1200. Query 2: Find the names of all customers who have a loan, an account, or both',
    group: 'study',
  },
  {
    name: 'keac108.pdf',
    text: 'Chapter 8 Bank Reconciliation Statement Learning Objectives After studying this chapter, you will be able to: explain the need for bank reconciliation statement; prepare bank reconciliation statement. 8.1 Introduction In business, most of the transactions are made through bank. The bank passbook and the cash book Causes of difference between cash book and pass book balance: cheques issued but not presented for payment, cheques deposited but not credited by the bank, bank charges, interest credited by bank Illustration 1',
    group: 'study',
  },
  {
    name: 'leph101.pdf',
    text: 'CHAPTER ONE ELECTRIC CHARGES AND FIELDS 1.1 INTRODUCTION All of us have the experience of seeing a spark or hearing a crackle when we take off our synthetic clothes or sweater, particularly in dry weather. 1.2 ELECTRIC CHARGE Historically the credit of discovery of the fact that amber rubbed with wool or silk cloth attracts light objects EXERCISES 1.1 What is the force between two small charged spheres',
    group: 'study',
  },
  {
    name: 'KCS501_2023-24.pdf',
    text: 'B.Tech (SEM V) THEORY EXAMINATION 2023-24 DATABASE MANAGEMENT SYSTEM Time: 3 Hours Total Marks: 100 Note: Attempt all Sections. If require any missing data; then choose suitably. SECTION A 1. Attempt all questions in brief. 2 x 10 = 20 a. Define the term data abstraction. b. Differentiate between logical and physical data independence. SECTION B 2. Attempt any three of the following',
    group: 'study',
  },
  {
    name: 'BTech_CSE_3rd_Year_Syllabus.pdf',
    text: "Dr. A.P.J. Abdul Kalam Technical University, Uttar Pradesh, Lucknow Evaluation Scheme & Syllabus For B.Tech 3rd Year Computer Science and Engineering (Effective from the Session: 2024-25) SEMESTER-V Sl. No. Subject Codes Subject L T P CT TA Total Credit Course Outcome (CO) Bloom's Knowledge Level (KL) Unit Topic Proposed Lecture",
    group: 'study',
  },
  {
    name: 'CN_Lab_Manual.pdf',
    text: 'LAB MANUAL COMPUTER NETWORKS LAB (KCS-651) Department of Computer Science & Engineering List of Experiments 1. Implementation of Stop and Wait Protocol and Sliding Window Protocol 2. Study of Socket Programming Experiment No. 1 Aim: To implement stop and wait protocol Software Required: Turbo C Theory: Procedure: Result: Viva Questions',
    group: 'study',
  },
  {
    name: 'DAA_Assignment2.pdf',
    text: "Assignment - 2 Subject: Design and Analysis of Algorithms (KCS-503) Submission Date: 15/10/2025 Q1. Solve the recurrence T(n) = 2T(n/2) + n using master method. Q2. Explain the 0/1 knapsack problem with an example. Q3. Write the algorithm for Kruskal's MST",
    group: 'study',
  },
  {
    name: '1706.03762v7.pdf',
    text: 'Attention Is All You Need Ashish Vaswani Google Brain Noam Shazeer Google Brain Abstract The dominant sequence transduction models are based on complex recurrent or convolutional neural networks that include an encoder and a decoder. 1 Introduction Recurrent neural networks, long short-term memory [13] and gated recurrent [7] neural networks arXiv:1706.03762v7 [cs.CL]',
    group: 'study',
  },
  {
    name: 'Rich-Dad-Poor-Dad.pdf',
    text: 'Rich Dad Poor Dad What the Rich Teach Their Kids About Money That the Poor and Middle Class Do Not! Robert T. Kiyosaki Copyright © 1997, 1998, 2011 by Robert T. Kiyosaki All rights reserved. ISBN: 978-1-61268-019-4 Published by Plata Publishing Contents Introduction Chapter One Rich Dad Poor Dad',
    group: 'study',
    alsoOk: ['other'],
  },
  {
    name: 'Programming in Java.pdf',
    text: 'NPTEL Online Certification (Funded by the MoE, Govt. of India) This certificate is awarded to AARAV KUMAR for successfully completing the course Programming in Java with a consolidated score of 78 % Online Assignments 22.5/25 Proctored Exam 55.5/75 Total number of candidates certified in this course: 12345 IIT Kharagpur Jul-Oct 2024 (12 week course) Roll No: NPTEL24CS12S123456',
    group: 'study',
  },
  {
    name: 'Coursera ABC123.pdf',
    text: 'COURSERA Sep 12, 2025 Aarav Kumar has successfully completed Machine Learning Specialization an online non-credit course authorized by DeepLearning.AI and Stanford University and offered through Coursera Andrew Ng Verify at coursera.org/verify/ABC123',
    group: 'study',
  },
  {
    name: 'bonafide.pdf',
    text: 'MEERUT INSTITUTE OF ENGINEERING & TECHNOLOGY BONAFIDE CERTIFICATE This is to certify that Mr. Aarav Kumar S/o Mr. Ramesh Kumar is a bonafide student of this institute studying in B.Tech (CSE) 3rd year, Roll No. 2201234, during the academic session 2025-26. This certificate is issued on his request for the purpose of applying for scholarship. Registrar',
    group: 'study',
  },
  {
    name: 'NSP_Application.pdf',
    text: 'National Scholarship Portal Application Form Post Matric Scholarship Scheme for Minorities Application ID: UP202512345678 Student Name: Aarav Kumar Aadhaar Number: XXXXXXXX4821 Bank Account Number: XXXXXX1234 IFSC: SBIN0001234 Institute Name: MIET Meerut Course: B.Tech Year of Study: 3 Annual Family Income: 96000 Previous Year Marks: 82%',
    group: 'study',
  },
  {
    name: 'Datesheet_Odd_Sem.pdf',
    text: 'MIET Meerut Office of the Controller of Examinations Date Sheet Odd Semester End Term Examination 2025-26 B.Tech 3rd Year Date Day 10:00 AM - 01:00 PM 02:00 PM - 05:00 PM 15-12-2025 Monday KCS501 DBMS 16-12-2025 Tuesday KCS502 Compiler Design Note: Students must carry their admit card',
    group: 'study',
  },
  {
    name: 'notice_midsem.pdf',
    text: 'MIET Meerut Notice All B.Tech 3rd year students are hereby informed that the mid semester examination will commence from 10 October 2025. Students are advised to collect their admit cards from the examination cell. Dean Academics',
    group: 'study',
    alsoOk: ['other'],
  },
  {
    name: 'Internship_Certificate.pdf',
    text: 'CERTIFICATE OF INTERNSHIP This is to certify that Aarav Kumar, a student of B.Tech (CSE) at MIET Meerut, has successfully completed his internship at XYZ Software Solutions Pvt Ltd from 01 June 2025 to 31 July 2025. During this period he worked on web development using React. HR Manager',
    group: 'study',
    alsoOk: ['other'],
  },
  {
    name: 'ihks103.pdf',
    text: 'पाठ 3 बच्चे काम पर जा रहे हैं राजेश जोशी कविता का सार कवि ने इस कविता में बाल मजदूरी की समस्या को उठाया है प्रश्न-अभ्यास 1. कविता की पहली दो पंक्तियों को पढ़ने तथा विचार करने से आपके मन-मस्तिष्क में जो चित्र उभरता है उसे लिखकर व्यक्त कीजिए',
    group: 'study',
  },
  {
    name: 'Maths notes ch7.pdf',
    text: 'Integration by parts ∫ u dv = uv − ∫ v du Example 1 ∫ x e^x dx let u = x dv = e^x dx du = dx v = e^x Example 2 ∫ x sin x dx',
    group: 'study',
  },

  // ── Other: what has no tile of its own ─────────────────────────────────
  {
    name: 'rent agreement.pdf',
    text: 'RENT AGREEMENT This Rent Agreement is made and executed at Meerut on this 1st day of October 2025 BETWEEN Mr. Mohan Lal S/o Late Shri Kishan Lal (hereinafter called the LESSOR/OWNER) AND Mr. Aarav Kumar S/o Mr. Ramesh Kumar (hereinafter called the LESSEE/TENANT) WHEREAS the Lessor is the owner of the property monthly rent of Rs. 12,000/- security deposit period of 11 months',
    group: 'other',
  },
  {
    name: 'bainama.pdf',
    text: 'विक्रय पत्र (बैनामा) विक्रेता रमेश कुमार पुत्र सुरेश कुमार क्रेता मोहन लाल खसरा संख्या 806 मौजा रसूलपुर तहसील सरधना उप निबंधक कार्यालय स्टाम्प शुल्क 45,000',
    group: 'other',
  },
  {
    name: 'estamp.pdf',
    text: 'INDIA NON JUDICIAL Government of Uttar Pradesh e-Stamp Certificate No. IN-UP12345678901234X Certificate Issued Date 01-Oct-2025 Account Reference NONACC (SV)/ up14012304 Unique Doc. Reference SUBIN-UPUP1234567890 Purchased by Aarav Kumar Description of Document Article 5 Agreement or Memorandum of an agreement Property Description Not Applicable Consideration Price (Rs.) 0 First Party Mohan Lal Second Party Aarav Kumar Stamp Duty Amount(Rs.) 100',
    group: 'other',
  },
  {
    name: 'Aarav_Kumar_Resume.pdf',
    text: 'AARAV KUMAR ******3210 | aarav.k@email | linkedin.com/in/aaravk | github.com/aaravk EDUCATION Meerut Institute of Engineering & Technology B.Tech in Computer Science, CGPA: 8.15 2022 - 2026 Kendriya Vidyalaya Meerut Cantt CBSE Class XII: 91% EXPERIENCE XYZ Software Solutions, Web Development Intern June 2025 - July 2025 PROJECTS Pinpointer TECHNICAL SKILLS Languages: Python, Java, JavaScript, SQL ACHIEVEMENTS',
    group: 'other',
  },
  {
    name: 'Aarav_Kumar.pdf',
    text: 'Aarav Kumar Software Developer ******3210 aarav.k@email linkedin.com/in/aaravk github.com/aaravk Summary Final year computer science student who builds Android apps Education B.Tech CSE, MIET Meerut 2022-2026 CGPA 8.15 Experience Web Development Intern, XYZ Software Solutions Skills React Native, TypeScript, Kotlin, SQL Projects Pinpointer: offline photo search',
    group: 'other',
  },
  {
    name: 'Offer_Letter.pdf',
    text: 'XYZ Software Solutions Pvt Ltd OFFER LETTER Date: 01 Sep 2025 Dear Aarav Kumar, We are pleased to offer you the position of Software Engineer at XYZ Software Solutions Pvt Ltd. Your annual CTC will be ₹ 8,00,000. Your date of joining will be 01 July 2026. Please sign and return a copy of this letter as acceptance. HR Manager',
    group: 'other',
  },
  {
    name: 'experience letter.pdf',
    text: 'TO WHOM IT MAY CONCERN This is to certify that Mr. Ramesh Kumar was employed with ABC Industries Ltd as Senior Accountant from 01-04-2005 to 31-03-2020. During his tenure we found him sincere and hardworking. We wish him all the best. For ABC Industries Ltd Authorised Signatory',
    group: 'other',
  },
  {
    name: 'Wedding Card.pdf',
    text: '|| Shree Ganeshaya Namah || With the blessings of the Almighty Mrs. & Mr. Ramesh Kumar request the pleasure of your company at the wedding of their son Aarav with Priya (D/o Mrs. & Mr. Mahesh Sharma) on Sunday, 23rd November 2025 Venue: Hotel Royal Palace, Meerut Programme: Ring Ceremony 21st Nov Barat Prasthan RSVP',
    group: 'other',
  },
  {
    name: 'shadi card.pdf',
    text: '॥ श्री गणेशाय नमः ॥ शुभ विवाह आयुष्मान आरव संग आयुष्मती प्रिया दिनांक 23 नवम्बर 2025 स्थान होटल रॉयल पैलेस मेरठ आप सपरिवार सादर आमंत्रित हैं दर्शनाभिलाषी',
    group: 'other',
  },
  {
    name: 'Nagar_Nigam_Suchna.pdf',
    text: 'नगर निगम लखनऊ सार्वजनिक सूचना सभी भवन स्वामियों को सूचित किया जाता है कि गृहकर 31 मार्च तक जमा करें विलंब होने पर ब्याज देय होगा नगर आयुक्त',
    group: 'other',
    alsoOk: ['tax'],
  },
  {
    name: 'OM_DA_revision.pdf',
    text: 'No. F.1-2/2025-Estt. Government of India Ministry of Personnel, Public Grievances and Pensions Department of Personnel & Training OFFICE MEMORANDUM Subject: Revision of rates of Dearness Allowance to Central Government employees The undersigned is directed to refer to this Department O.M. of even number (Under Secretary to the Government of India)',
    group: 'other',
  },
  {
    name: 'refrigerator_manual.pdf',
    text: 'Samsung Refrigerator User Manual RT28 Series Contents Safety information Installation Operations Maintenance Troubleshooting Warranty Thank you for purchasing a Samsung product. To receive more complete service, please register your product',
    group: 'other',
  },
  {
    name: 'warranty.pdf',
    text: 'WARRANTY CARD Product: LED TV 43 inch Model No: UA43T5310 Serial No: 0A1B2C3D Date of Purchase: 12/10/2025 Dealer Name and Stamp Warranty Period: 1 Year Terms and Conditions Customer Care 1800 40 7267864',
    group: 'other',
    alsoOk: ['bills'],
  },
  {
    name: 'menu.pdf',
    text: 'MENU Starters Paneer Tikka 280 Veg Spring Roll 220 Main Course Dal Makhani 260 Shahi Paneer 290 Breads Butter Naan 60 Tandoori Roti 30 Desserts Gulab Jamun 90 Rasmalai 120',
    group: 'other',
  },
  {
    name: 'DJ_Meerut_12102025.pdf',
    text: 'दैनिक जागरण मेरठ, रविवार 12 अक्टूबर 2025 शहर में डेंगू के 45 नए मरीज मिले स्वास्थ्य विभाग ने जारी की एडवाइजरी अस्पतालों में बेड बढ़ाए गए नगर निगम ने फॉगिंग शुरू की',
    group: 'other',
  },
  {
    name: 'Hanuman Chalisa.pdf',
    text: 'श्री हनुमान चालीसा दोहा श्रीगुरु चरन सरोज रज निज मनु मुकुरु सुधारि बरनउँ रघुबर बिमल जसु जो दायकु फल चारि चौपाई जय हनुमान ज्ञान गुन सागर जय कपीस तिहुँ लोक उजागर',
    group: 'other',
  },
  {
    name: 'RWA_notice.pdf',
    text: 'Green Valley Apartments RWA Notice Dear Residents, The annual general meeting will be held on Sunday 19 October 2025 at 11 am in the club house. Agenda: 1. Maintenance charges for 2025-26 2. Lift repair 3. Security agency Secretary',
    group: 'other',
  },
  {
    name: 'affidavit.pdf',
    text: 'AFFIDAVIT I, Ramesh Kumar S/o Suresh Kumar, aged 54 years, R/o 12 Shastri Nagar Meerut do hereby solemnly affirm and declare as under: 1. That I am a citizen of India. 2. That my name has been wrongly written as Rames Kumar in my Aadhaar card. 3. That both names belong to one and the same person. DEPONENT VERIFICATION Notary',
    group: 'other',
  },
  {
    name: 'nexon_ev_brochure.pdf',
    text: 'Tata Nexon EV Range 465 km Battery 40.5 kWh Fast charging 10-80% in 56 min Features: 10.25 inch touchscreen, ventilated seats Safety: 6 airbags Colours Specifications Motor power 106.4 kW',
    group: 'other',
  },
  {
    name: 'timetable.pdf',
    text: 'Northern Railway Time Table Train No. 12301 Howrah Rajdhani Express Station Arrival Departure Distance New Delhi -- 16:55 0 Kanpur Central 21:45 21:50 440 Prayagraj Jn 23:55 00:00 634 Pt. Deen Dayal Upadhyaya Jn 02:40 02:50 787',
    group: 'other',
    alsoOk: ['tickets'],
  },
  {
    name: 'RBI_circular.pdf',
    text: 'Reserve Bank of India RBI/2025-26/45 DOR.CRE.REC.12/21.04.048/2025-26 July 15, 2025 All Scheduled Commercial Banks Madam / Dear Sir, Interest Rate on Deposits Please refer to the Master Direction on Interest Rate on Deposits Yours faithfully (Chief General Manager)',
    group: 'other',
    alsoOk: ['bank'],
  },
  {
    name: 'Form49A.pdf',
    text: 'FORM 49A Application for Allotment of Permanent Account Number [In the case of Indian Citizens/lndian Companies/Entities incorporated in India] See Rule 114 Assessing Officer (AO code) Area code AO type Range code AO No. 1 Full Name (Full expanded name to be mentioned) Title Shri Smt Kumari M/s Last Name/Surname',
    group: 'id',
    alsoOk: ['tax', 'other'],
  },
  {
    name: 'Account_Opening_Form.pdf',
    text: 'State Bank of India Account Opening Form - Individuals Savings Bank Account Customer Information Sheet Title Name Date of Birth Aadhaar PAN Address Occupation Annual Income Nominee Details Declaration Signature of Applicant',
    group: 'bank',
    alsoOk: ['other'],
  },
];

/**
 * A second set, written after the rules were tuned on PAPER_SAMPLES and kept
 * out of that tuning: other states, brands, layouts and more Hindi. Its first
 * run is the honest estimate of how the rules carry over to papers they were
 * not written for (research/experiments/results/paper-groups.json).
 */
export const HELD_OUT_SAMPLES: PaperSample[] = [
  // ── ID cards and government papers ──
  {
    name: 'EAadhaar_letter_irfan.pdf',
    text: 'Unique Identification Authority of India Government of India Enrolment No: 0000/00000/00000 To, Mohd Irfan S/O: Mohd Salim, 45, Kazipura, Bahraich, Uttar Pradesh - 271801 Signature Not Verified Digitally signed by DS Unique Identification Authority of India Date: 2025.03.14 Your Aadhaar No.: XXXX XXXX 5521 VID: 9123 4567 8901 2345 Aadhaar is proof of identity, not of citizenship.',
    group: 'id',
  },
  {
    name: 'Pan.pdf',
    text: 'INCOME TAX DEPARTMENT GOVT. OF INDIA ANIL KUMAR SHARMA RAJENDRA PRASAD SHARMA 14/07/1972 Permanent Account Number BQJPS7781K Signature',
    group: 'id',
  },
  {
    name: 'voter card back.pdf',
    text: 'Address: H.No. 22, Ward 5, Mohalla Qazi, Sitapur Date: 12.01.2022 Electoral Registration Officer 151-Sitapur Assembly Constituency In case of change in address mention this Card No. in the relevant Form for including your name in the roll at the changed address',
    group: 'id',
  },
  {
    name: 'licence old book.pdf',
    text: 'FORM 7 (See Rule 16(2)) Licence to Drive Motor Vehicles Licence No: MH12 20110045678 Name: Sanjay Patil S/o Ramesh Patil Address: Kothrud Pune Date of Birth: 03-02-1980 Authorised to drive: MCWG, LMV-NT Valid upto: 02-02-2030 Licensing Authority Pune',
    group: 'id',
  },
  {
    name: 'passport last page.pdf',
    text: 'Name of Father/Legal Guardian SURESH KUMAR Name of Mother SAVITRI DEVI Name of Spouse Address H NO 12 SHASTRI NAGAR MEERUT PIN 250002 UTTAR PRADESH INDIA Old Passport No. with Date and Place of Issue File No. GZ1068112345678',
    group: 'id',
  },
  {
    name: 'CamScanner 11-02-2025 18.40.pdf',
    text: 'प्ररूप-5 जन्म प्रमाण-पत्र (जन्म एवं मृत्यु रजिस्ट्रीकरण अधिनियम, 1969 की धारा 12/17 के अंतर्गत जारी) नाम: आरव लिंग: पुरुष जन्म तिथि: 05/06/2019 जन्म स्थान: जिला अस्पताल मेरठ माता का नाम: पूजा पिता का नाम: अमित पंजीकरण संख्या: B-2019:09-12345 रजिस्ट्रार',
    group: 'id',
  },
  {
    name: 'ration delhi.pdf',
    text: 'Government of NCT of Delhi Department of Food, Supplies & Consumer Affairs Ration Card No. 1234567890 Category: PRS (Priority Household) Name of Head of Family: Shanti Devi Fair Price Shop No: 4567 Members: 5',
    group: 'id',
  },
  {
    name: 'RC_UP14DK4521.pdf',
    text: 'Indian Union Vehicle Registration Certificate Regn. Number: UP14DK4521 Date of Regn: 12-08-2019 Regn. Validity: 11-08-2034 Chassis Number: MA3EWB11S00123456 Engine/Motor Number: K12MN1234567 Owner Name: VIKAS GUPTA Fuel: PETROL Emission Norms: BHARAT STAGE IV',
    group: 'id',
  },
  {
    name: 'certificate_123456789.pdf',
    text: 'e-District Uttar Pradesh Income Certificate Certificate No. 123456789 This is to certify that Sh. Ravi Kumar S/o Sh. Hari Ram resident of Village Kharkhoda Tehsil Meerut has total annual family income Rs. 96,000 from all sources. Tehsildar Meerut',
    group: 'id',
  },

  // ── Bills ──
  {
    name: 'bill_N1234567890.pdf',
    text: 'मध्य प्रदेश मध्य क्षेत्र विद्युत वितरण कंपनी लिमिटेड MPMKVVCL Bhopal बिजली बिल माह: OCT-2025 आईवीआरएस क्र: N1234567890 उपभोक्ता का नाम: रामेश्वर प्रसाद खपत यूनिट: 112 कुल देय राशि: 845 देय दिनांक: 15/11/2025',
    group: 'bills',
  },
  {
    name: 'BWSSB.pdf',
    text: 'Bangalore Water Supply and Sewerage Board BWSSB Water Bill RR No: W-123456 Consumption (KL): 18 Water Charges: 420.00 Sanitary Charges: 105.00 Meter Cess: 30 Total: 555.00 Due Date: 10/11/2025',
    group: 'bills',
  },
  {
    name: 'GasBill_1000123456.pdf',
    text: 'Adani Total Gas Limited Gas Bill BP No.: 1000123456 Bill Period: 01-Sep-2025 to 31-Oct-2025 Previous Reading: 1023 Current Reading: 1061 Consumption (SCM): 38 Amount Payable: Rs 1,712.00',
    group: 'bills',
  },
  {
    name: '1-12345678901_Nov2025.pdf',
    text: 'Airtel Postpaid Bill Bill Period 05 Oct 2025 - 04 Nov 2025 Relationship No. 1-12345678901 Amount Due ₹ 649.00 Due Date 22 Nov 2025 Monthly charges Usage charges Data usage 32.5 GB',
    group: 'bills',
  },
  {
    name: 'Invoice_123456_Nov.pdf',
    text: 'ACT Fibernet Atria Convergence Technologies Ltd Tax Invoice Account Number 123456 Plan: ACT Basic 150 Mbps Billing Period: Nov 2025 Total Amount Payable: 1,179.82',
    group: 'bills',
  },
  {
    name: 'od329876543210987600.pdf',
    text: 'Tax Invoice Sold By: RetailNet, Bengaluru GSTIN - 29AADCR1234F1ZK Order ID: OD329876543210987600 Order Date: 02-11-2025 Invoice Date: 02-11-2025 PAN: AADCR1234F Product Title Qty Gross Amount Discount Taxable Value IGST Total Wireless Earbuds Model X2 1',
    group: 'bills',
  },
  {
    name: 'order_summary.pdf',
    text: 'Zomato Order Summary Order ID 5678901234 Delivered to Ramesh Item Butter Naan x 4 Paneer Butter Masala x 1 Item Total ₹ 420 Delivery charge ₹ 30 Taxes ₹ 22 Grand Total ₹ 472 Paid via UPI',
    group: 'bills',
  },
  {
    name: 'Screenshot_payment.pdf',
    text: 'Paytm Payment Successful Electricity Bill Payment ₹ 1,240 Paid to UPPCL (Purvanchal) Consumer Number 1234567890 Order ID 23456789012 UPI Ref No. 532145678901 03 Nov 2025, 10:15 AM',
    group: 'bills',
  },
  {
    name: 'DPS fee.pdf',
    text: 'Delhi Public School Fee Receipt Receipt No: 2025/4567 Date: 05/04/2025 Student: Aarav Kumar Class: VII-B Tuition Fee: 6,500 Annual Charges: 2,000 Total: 8,500 Received with thanks Cashier',
    group: 'bills',
    alsoOk: ['study'],
  },
  {
    name: 'kiraya oct.pdf',
    text: 'किराया रसीद प्राप्त किया श्री राजेश कुमार से माह अक्टूबर 2025 का मकान किराया रुपये 8000/- (आठ हजार रुपये मात्र) मकान मालिक: सुरेश चंद्र हस्ताक्षर',
    group: 'bills',
  },
  {
    name: 'B-304_Q3.pdf',
    text: 'Shanti Kunj Co-operative Housing Society Ltd Maintenance Bill Flat No: B-304 Bill Period: Oct-Dec 2025 Maintenance Charges: 4,500 Sinking Fund: 600 Water Charges: 900 Total Due: 6,000 Due Date: 15-10-2025',
    group: 'bills',
  },
  {
    name: 'DOC-20251104-WA0011.pdf',
    text: 'इंडियन ऑयल इंडेन कैश मेमो उपभोक्ता संख्या 123456 सिलेंडर रिफिल 14.2 किग्रा मूल्य 853.00 डिलीवरी दिनांक 04/11/2025 वितरक: शिव गैस एजेंसी',
    group: 'bills',
  },

  // ── Bank ──
  {
    name: 'Statement_920010012345678.pdf',
    text: 'Axis Bank Limited Statement of Axis Account No :920010012345678 for the period (From : 01-04-2025 To : 30-09-2025) Customer ID 123456789 IFSC Code UTIB0001234 Tran Date Chq No Particulars Debit Credit Balance Init. Br OPENING BALANCE 12,345.67',
    group: 'bank',
  },
  {
    name: 'yono_statement.pdf',
    text: 'भारतीय स्टेट बैंक State Bank of India Account Name Mr. Ramesh Kumar Account Number 00000012345678901 Account Description SBCHQ-GEN-PUB-IND-NONRURAL-INR Branch MEERUT CANTT Drawing Power 0.00 Interest Rate(% p.a.) 2.7 Balance as on 1 Apr 2025 45,678.00 Txn Date Value Date Description Ref No./Cheque No. Debit Credit Balance',
    group: 'bank',
  },
  {
    name: '5522XXXXXXXX1234_12-11-2025.pdf',
    text: 'HDFC Bank Credit Cards GSTIN 33AAACH2702H2Z6 Statement for HDFC Bank MoneyBack+ Credit Card Statement Date 12/11/2025 Payment Due Date 02/12/2025 Total Dues 18,456.00 Minimum Amount Due 920.00 Credit Limit 1,50,000 Available Credit Limit',
    group: 'bank',
  },
  {
    name: 'bajaj_loan.pdf',
    text: 'Bajaj Finance Limited Loan Account No: 4123XXXX Repayment Schedule Loan Amount: 50,000 Tenure: 12 months EMI: 4,445 Instalment No Due Date EMI Principal Interest Outstanding Principal',
    group: 'bank',
  },
  {
    name: 'CAS_Sep2025.pdf',
    text: 'CAMS Consolidated Account Statement 01-Apr-2025 To 30-Sep-2025 Folio No: 12345678/90 PAN: ABCDE1234F SBI Bluechip Fund - Regular Growth Date Transaction Amount NAV Units Unit Balance Systematic Investment Purchase',
    group: 'bank',
  },
  {
    name: 'pension papa.pdf',
    text: 'भारतीय स्टेट बैंक पेंशनभोगी का नाम: श्री रामनाथ पीपीओ संख्या: 123456789 पेंशन का प्रकार: परिवार पेंशन मासिक पेंशन: 18,500 जीवन प्रमाण पत्र जमा करने की तिथि: 15/11/2025',
    group: 'bank',
  },
  {
    name: '15G.pdf',
    text: 'FORM NO. 15G [See section 197A(1), 197A(1A) and rule 29C] Declaration under section 197A (1) and section 197A(1A) to be made by an individual or a person (not being a company or firm) claiming certain incomes without deduction of tax. Name of Assessee (Declarant) PAN of the Assessee Status Previous year (P.Y.) Residential Status',
    group: 'tax',
    alsoOk: ['bank'],
  },

  // ── Medical ──
  {
    name: 'OPD_slip.pdf',
    text: 'Max Super Speciality Hospital Saket OPD Consultation Patient Name: Kamla Devi Age/Sex: 68Y/F UHID: MAX.1234567 Consultant: Dr. A. Sharma (Cardiology) Vitals: BP 150/90 Pulse 82 Diagnosis: Hypertension Plan: Tab. Telma 40 1-0-0',
    group: 'medical',
  },
  {
    name: 'sugar test.pdf',
    text: 'श्री साई पैथोलॉजी लैब Patient: Ram Prasad Age: 62 Sex: M Ref By: Dr. Gupta Test Result Unit Biological Ref. Interval Blood Sugar (Fasting) 142 mg/dL 70-110 Blood Sugar (PP) 218 mg/dL 80-140',
    group: 'medical',
  },
  {
    name: 'chashma.pdf',
    text: "Dr. Agarwal's Eye Hospital Spectacle Prescription Name: Sita Ram Age 65 RE: SPH -1.25 CYL -0.50 AXIS 90 ADD +2.50 LE: SPH -1.00 CYL -0.75 AXIS 85 ADD +2.50 Advice: Bifocal glasses Review after 1 year",
    group: 'medical',
  },
  {
    name: 'dentist.pdf',
    text: 'Smile Dental Clinic Bill No. 345 Patient: Neha Sharma Treatment: Root Canal Treatment (RCT) Tooth 36 Charges: 4,500 Crown (PFM): 3,500 Total: 8,000 Paid: Cash',
    group: 'medical',
    alsoOk: ['bills'],
  },
  {
    name: 'rtpcr.pdf',
    text: 'RT-PCR Test Report SARS-CoV-2 (COVID-19) Patient Name: Arjun Mehta Sample Type: Nasopharyngeal Swab Sample Collected: 12/01/2022 Result: NEGATIVE ICMR Registration No. Method: Real Time PCR',
    group: 'medical',
  },
  {
    name: 'abha.pdf',
    text: 'Ayushman Bharat Digital Mission ABHA Number 12-3456-7890-1234 ABHA Address rameshk@abdm Name Ramesh Kumar Gender Male DOB 12/05/1960 Mobile XXXXXX3210',
    group: 'medical',
    alsoOk: ['id'],
  },
  {
    name: 'DOC-20251102-WA0004.pdf',
    text: 'डॉ. अनिल वर्मा एम.बी.बी.एस., एम.डी. (मेडिसिन) मरीज: श्रीमती कमला उम्र 70 वर्ष दिनांक 02/11/2025 1. टैब. पैन 40 - सुबह खाली पेट 2. टैब. एम्लोडिपिन 5 - रात को 3. सिरप अजिथ्रल 5 मिली दिन में दो बार 5 दिन तक',
    group: 'medical',
  },

  // ── Insurance ──
  {
    name: 'RenewalNotice.pdf',
    text: 'ICICI Lombard General Insurance Renewal Notice Policy No: 3001/123456789/00/000 Vehicle: Maruti Swift VXI Registration No: DL8CAB1234 Previous IDV: 4,20,000 Renewal Premium: ₹ 9,856 Expiry Date: 15/12/2025 NCB: 35%',
    group: 'insurance',
  },
  {
    name: '31234567890123.pdf',
    text: 'Niva Bupa Health Insurance Company Limited Policy Schedule ReAssure 2.0 Policy Number 31234567890123 Proposer Ramesh Kumar Insured Members 3 Sum Insured 10,00,000 Premium (incl. GST) 24,567 Policy Period 01/12/2025 to 30/11/2026',
    group: 'insurance',
  },
  {
    name: 'lic hindi rasid.pdf',
    text: 'भारतीय जीवन बीमा निगम नवीकरण प्रीमियम रसीद पॉलिसी संख्या 123456789 बीमित व्यक्ति का नाम रामेश्वर दयाल योजना/अवधि 914/20 प्रीमियम राशि 12,345 अगली देय तिथि 28/03/2026',
    group: 'insurance',
  },
  {
    name: 'fasal bima.pdf',
    text: 'Pradhan Mantri Fasal Bima Yojana Policy Certificate Farmer Name: Hari Singh Crop: Wheat Season: Rabi 2025 Sum Insured: 85,000 Farmer Share Premium: 1,275 Insurance Company: Agriculture Insurance Company of India',
    group: 'insurance',
  },
  {
    name: 'C2PS_23456789.pdf',
    text: 'HDFC Life Click 2 Protect Super Policy Contract Policy No. 23456789 Life Assured: Amit Verma Sum Assured: 1,00,00,000 Policy Term: 40 years Premium Paying Term: Regular Annualised Premium: 14,520',
    group: 'insurance',
  },

  // ── Tax ──
  {
    name: 'PartB.pdf',
    text: 'PART B Annexure Details of Salary Paid and any other income and tax deducted 1. Gross Salary (a) Salary as per provisions contained in section 17(1) Deductions under section 16 Standard deduction under section 16(ia) Income chargeable under the head Salaries Total taxable income Tax on total income Rebate under section 87A Health and education cess',
    group: 'tax',
  },
  {
    name: 'ABCDE1234F_INTIMATION.pdf',
    text: 'Income Tax Department Intimation u/s 143(1) of the Income-tax Act, 1961 for A.Y. 2025-26 PAN: ABCDE1234F Name: SUNIL KUMAR Acknowledgement Number: 123456789012345 Refund determined u/s 143(1): Rs. 4,560 Communication Reference Number: CPC/2526/A1/123456789',
    group: 'tax',
  },
  {
    name: 'MCD receipt.pdf',
    text: 'Municipal Corporation of Delhi Property Tax Receipt Property ID: 012345678901 Owner: Mrs. Sunita Gupta Assessment Year: 2025-26 Tax Amount: 3,450 Rebate: 345 Amount Paid: 3,105 Payment Mode: Online Transaction ID: MCD123456',
    group: 'tax',
    alsoOk: ['bills'],
  },
  {
    name: '3B_Oct.pdf',
    text: 'Form GSTR-3B [See rule 61(5)] Year 2025-26 Period October GSTIN 09ABCDE1234F1Z5 Legal name of the registered person SHARMA TRADERS 3.1 Details of Outward supplies and inward supplies liable to reverse charge Total Taxable value Integrated Tax Central Tax State/UT Tax Cess',
    group: 'tax',
  },

  // ── Tickets ──
  {
    name: '2345678901.pdf',
    text: 'IRCTC Electronic Reservation Slip (ERS) Booked From NEW DELHI (NDLS) To LUCKNOW NR (LKO) Start Date 10-Dec-2025 Departure 22:30 Arrival 06:40 PNR 2345678901 Train No./Name 12230 / LUCKNOW MAIL Class SLEEPER CLASS (SL) Quota GENERAL (GN) Passenger Details CNF/S7/42',
    group: 'tickets',
  },
  {
    name: 'K7XQ2M.pdf',
    text: 'IndiGo Your booking is confirmed Booking Reference (PNR) K7XQ2M Date of Booking 01 Nov 2025 Flight 6E 2341 Delhi (T1) Bengaluru (T1) Departs 06:15 Arrives 09:05 Passenger Mr. Rahul Jain Seat 14C Fare Summary',
    group: 'tickets',
  },
  {
    name: 'RJ1234567.pdf',
    text: 'Rajasthan State Road Transport Corporation RSRTC E-Ticket Ticket No: RJ1234567 Journey Date: 25/12/2025 From: Jaipur To: Delhi Bus Type: Volvo AC Seat Nos: 11, 12 Total Fare: 1,560 Departure: 07:00',
    group: 'tickets',
  },
  {
    name: 'pvr.pdf',
    text: 'PVR INOX Booking ID: XYZ12345 Movie: Pushpa 2 (UA) Hindi Date: Sun, 08 Dec 2025 Show Time: 06:30 PM Audi 3 Seats: F12, F13 Ticket Amount: Rs. 520.00 Convenience Fee',
    group: 'tickets',
  },
  {
    name: 'ABCD1234.pdf',
    text: 'OYO Booking Confirmation Booking ID: ABCD1234 Hotel: OYO 1234 Hotel Sunrise, Haridwar Check-in: 20 Dec 2025, 12 PM Check-out: 22 Dec 2025, 11 AM Guests: 2 Adults Room: Classic Double Payable at hotel: ₹ 2,456',
    group: 'tickets',
  },
  {
    name: 'vande bharat.pdf',
    text: 'भारतीय रेल ई-टिकट पीएनआर संख्या 4567890123 ट्रेन संख्या/नाम 22436 वंदे भारत एक्सप्रेस यात्रा की तिथि 15-12-2025 से: नई दिल्ली तक: वाराणसी श्रेणी: चेयर कार (CC) यात्री विवरण स्थिति: CNF',
    group: 'tickets',
  },
  {
    name: 'yatra parchi.pdf',
    text: 'Shri Mata Vaishno Devi Shrine Board Online Yatra Registration Slip Registration No: 1234567 Date of Yatra: 28/12/2025 Number of Yatris: 4 Reporting at Banganga Checkpost',
    group: 'tickets',
    alsoOk: ['other'],
  },

  // ── Study ──
  {
    name: 'OS notes unit 2.pdf',
    text: 'Unit-2 Process Scheduling FCFS SJF Round Robin Gantt chart waiting time turn around time Q. Explain the difference between preemptive and non preemptive scheduling',
    group: 'study',
  },
  {
    name: 'hesc103.pdf',
    text: 'पाठ 3 हमारे आस-पास के पदार्थ क्रियाकलाप 3.1 एक बीकर में पानी लेकर उसमें नमक घोलिए प्रश्न 1. पदार्थ की कितनी अवस्थाएँ होती हैं?',
    group: 'study',
  },
  {
    name: 'BCS503.pdf',
    text: 'B.Tech (Sem V) Theory Examination 2024-25 DESIGN AND ANALYSIS OF ALGORITHM Time: 3 Hours Total Marks: 100 Note: Attempt all Sections. SECTION A 1. Attempt all questions in brief. 2 x 10 = 20',
    group: 'study',
  },
  {
    name: 'DPP-03.pdf',
    text: 'Physics Wallah Lakshya JEE Kinematics DPP-03 1. A particle moves with velocity v = 3t² Find acceleration at t = 2s. (a) 6 (b) 12 (c) 18 (d) 24',
    group: 'study',
  },
  {
    name: 'report card ananya.pdf',
    text: 'Kendriya Vidyalaya No. 1 Progress Report Session 2024-25 Name: Ananya Class: V Section: A Term 1 Term 2 English Hindi Mathematics EVS Grade A1 B1 Attendance 180/195 Class Teacher Principal',
    group: 'study',
  },
  {
    name: 'college id.pdf',
    text: 'Meerut Institute of Engineering and Technology Identity Card Name: Aarav Kumar Course: B.Tech (CSE) Roll No: 2100680100012 Valid upto: 2025 Blood Group: B+',
    group: 'study',
    alsoOk: ['id'],
  },
  {
    name: 'Godan.pdf',
    text: 'गोदान प्रेमचंद होरीराम ने दोनों बैलों को सानी-पानी देकर अपनी स्त्री धनिया से कहा गोबर को ऊख गोड़ने भेज देना। मैं न जाने कब लौटूँ। जरा मेरी लाठी दे दे।',
    group: 'study',
    alsoOk: ['other'],
  },
  {
    name: 'result_pet.pdf',
    text: 'Uttar Pradesh Subordinate Services Selection Commission Result of Written Examination Advt. No. 01/2024 Roll Numbers of candidates provisionally qualified for document verification 1001234 1001567 1002345',
    group: 'study',
    alsoOk: ['other'],
  },

  // ── Other ──
  {
    name: 'biodata priya.pdf',
    text: "॥ श्री गणेशाय नमः ॥ बायोडाटा नाम: प्रिया शर्मा जन्म तिथि: 12/08/1998 समय: प्रातः 6:15 जन्म स्थान: आगरा कद: 5'4 शिक्षा: एम.ए. (हिंदी) गोत्र: भारद्वाज पिता: श्री राकेश शर्मा (सरकारी शिक्षक)",
    group: 'other',
  },
  {
    name: 'shok sandesh.pdf',
    text: 'शोक संदेश अत्यंत दुःख के साथ सूचित किया जाता है कि हमारे पूज्य पिताजी स्व. श्री रामचंद्र जी का स्वर्गवास दिनांक 2 नवंबर 2025 को हो गया। तेरहवीं संस्कार दिनांक 14 नवंबर को निवास स्थान पर',
    group: 'other',
  },
  {
    name: 'sugar ke upay.pdf',
    text: '10 घरेलू उपाय जो डायबिटीज को कंट्रोल करें 1. मेथी दाना 2. करेला जूस 3. जामुन की गुठली 4. रोज़ 30 मिनट टहलें डॉक्टर की सलाह जरूर लें',
    group: 'other',
    alsoOk: ['medical'],
  },
  {
    name: 'mixer manual.pdf',
    text: 'Bajaj Mixer Grinder Instruction Manual Important Safeguards Read all instructions carefully Do not immerse the motor unit in water Warranty: 2 years on product Customer Care: 1800-102-5963',
    group: 'other',
  },
  {
    name: 'gaur city 2.pdf',
    text: 'Gaur City 2 Luxury 2 & 3 BHK Apartments Possession 2026 Price starting ₹ 45 Lakh* RERA No: UPRERAPRJ1234 Amenities Club House Swimming Pool',
    group: 'other',
  },
  {
    name: 'legal notice.pdf',
    text: 'LEGAL NOTICE Through Registered A.D. To, Shri Mahesh Kumar Under instructions from and on behalf of my client you are hereby called upon to pay the sum of Rs. 2,50,000 within 15 days failing which my client shall initiate legal proceedings Advocate',
    group: 'other',
  },
  {
    name: 'dosa.pdf',
    text: 'Masala Dosa Ingredients: 2 cups rice 1/2 cup urad dal 1 tsp methi seeds salt to taste Method: Soak rice and dal for 6 hours. Grind to a smooth batter and ferment overnight.',
    group: 'other',
  },
  {
    name: 'AR_2024-25.pdf',
    text: "Annual Report 2024-25 Directors' Report Dear Members, Your Directors have pleasure in presenting the 35th Annual Report of the Company Financial Results Revenue from Operations Profit Before Tax",
    group: 'other',
    alsoOk: ['bank', 'tax'],
  },
  {
    name: 'new connection form.pdf',
    text: 'Application Form for New Electricity Connection (LT) To, The Executive Engineer, Electricity Distribution Division Name of Applicant Address Load Applied (kW) Category Documents attached: Aadhaar Card, Proof of ownership',
    group: 'other',
    alsoOk: ['bills'],
  },
  {
    name: 'pm kisan.pdf',
    text: 'PM Kisan Samman Nidhi Yojana eligible farmers will get Rs 6000 per year in three instalments Aadhaar seeding with bank account is mandatory visit pmkisan.gov.in for eKYC',
    group: 'other',
    alsoOk: ['bank'],
  },
];

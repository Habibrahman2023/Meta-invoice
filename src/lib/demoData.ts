import type {
  AccountingEntryType,
  CurrencyCode,
  DocumentType,
  InventoryMovementType,
  InvoicePaymentMethod,
  InvoiceStatus,
  TemplateId,
} from '../types/invoice';

export interface DemoProfileSeed {
  key: string;
  name: string;
  address: string;
  phoneNumber: string;
  email: string;
  taxId: string;
  paymentNotes: string;
}

export interface DemoClientSeed {
  key: string;
  name: string;
  address: string;
  phoneNumber: string;
  email: string;
  notes: string;
}

export interface DemoItemSeed {
  key: string;
  name: string;
  description: string;
  unitPrice: number;
  unitLabel: string;
  sku: string;
  category: string;
  costPrice: number;
  stockQty: number;
  lowStockAlert: number;
  trackStock: boolean;
}

export interface DemoInventoryMovementSeed {
  itemKey: string;
  movementType: InventoryMovementType;
  quantityDelta: number;
  unitCost: number;
  movementDate: string;
  referenceLabel: string;
  note: string;
}

export interface DemoAccountingEntrySeed {
  entryType: AccountingEntryType;
  category: string;
  title: string;
  amount: number;
  currency: CurrencyCode;
  paymentMethod: InvoicePaymentMethod;
  entryDate: string;
  reference: string;
  partyName: string;
  note: string;
}

export interface DemoInvoiceLineSeed {
  itemKey: string;
  name: string;
  description: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface DemoInvoiceSeed {
  invoiceNumber: string;
  docType: DocumentType;
  clientKey: string;
  clientName: string;
  profileKey: string;
  profileName: string;
  issueDate: string;
  dueDate: string;
  currency: CurrencyCode;
  status: InvoiceStatus;
  templateId: TemplateId;
  subtotal: number;
  taxRate: number;
  taxAmount: number;
  discountAmount: number;
  totalAmount: number;
  notes: string;
  lineItems: DemoInvoiceLineSeed[];
}

export interface BengaliDemoDataset {
  profiles: DemoProfileSeed[];
  clients: DemoClientSeed[];
  items: DemoItemSeed[];
  invoices: DemoInvoiceSeed[];
  inventoryMovements: DemoInventoryMovementSeed[];
  accountingEntries: DemoAccountingEntrySeed[];
}

const DEMO_PROFILES: DemoProfileSeed[] = [
  {
    key: 'p1',
    name: 'ঢাকা ডিজিটাল স্টুডিও',
    address: 'বাড়ি ১৮, রোড ৭, বনানী, ঢাকা ১২১৩',
    phoneNumber: '01711223344',
    email: 'billing@dhakadigital.bd',
    taxId: 'BIN-0049821-0102',
    paymentNotes: 'বিকাশ মার্চেন্ট: 01711-223344 | সিটি ব্যাংক হিসাব নং: 120498234001',
  },
  {
    key: 'p2',
    name: 'পদ্মা ক্রিয়েটিভ এজেন্সি',
    address: 'লেভেল ৫, গুলশান এভিনিউ, ঢাকা ১২১২',
    phoneNumber: '01819334455',
    email: 'accounts@padmacreative.bd',
    taxId: 'BIN-0083412-0205',
    paymentNotes: 'নগদ মার্চেন্ট: 01819-334455 | ব্র্যাক ব্যাংক হিসাব নং: 150220445100',
  },
  {
    key: 'p3',
    name: 'বঙ্গ টেক সলিউশনস',
    address: 'বাড়ি ১২, রোড ২৭, ধানমন্ডি, ঢাকা ১২০৯',
    phoneNumber: '01912556677',
    email: 'finance@bongotech.bd',
    taxId: 'BIN-0071940-0311',
    paymentNotes: 'ডাচ-বাংলা ব্যাংক: 1151100234981 | বিকাশ: 01912-556677',
  },
  {
    key: 'p4',
    name: 'মেঘনা সফটওয়্যার ল্যাব',
    address: '২৪ আগ্রাবাদ বাণিজ্যিক এলাকা, চট্টগ্রাম ৪১০০',
    phoneNumber: '01675889900',
    email: 'info@meghnalab.bd',
    taxId: 'BIN-0055310-0408',
    paymentNotes: 'ইস্টার্ন ব্যাংক হিসাব: 1011070452211 | নগদ: 01675-889900',
  },
  {
    key: 'p5',
    name: 'সুরমা আইটি সার্ভিসেস',
    address: 'জিন্দাবাজার মেইন রোড, সিলেট ৩১০০',
    phoneNumber: '01552443322',
    email: 'billing@surmait.bd',
    taxId: 'BIN-0062891-0519',
    paymentNotes: 'ইসলামী ব্যাংক হিসাব: 20501230200451 | বিকাশ: 01552-443322',
  },
];

const DEMO_CLIENTS: DemoClientSeed[] = [
  {
    key: 'c1',
    name: 'বেঙ্গল অ্যাপারেলস লিমিটেড',
    address: 'প্লট ৪২, সেক্টর ১১, উত্তরা, ঢাকা',
    phoneNumber: '01715667788',
    email: 'finance@bengalapparel.bd',
    notes: 'নিয়মিত কর্পোরেট ক্লায়েন্ট (১৫ দিনের পেমেন্ট শর্ত)',
  },
  {
    key: 'c2',
    name: 'রহিম এন্টারপ্রাইজ',
    address: '১৮ মতিঝিল বাণিজ্যিক এলাকা, ঢাকা',
    phoneNumber: '01911889900',
    email: 'accounts@rahimenterprise.bd',
    notes: 'মাসিক মেইনটেন্যান্স চুক্তি',
  },
  {
    key: 'c3',
    name: 'নাদিয়া ক্রাফট হাউস',
    address: 'বাড়ি ৯, রোড ১৬, ধানমন্ডি, ঢাকা',
    phoneNumber: '01677445566',
    email: 'nadia@crafthouse.bd',
    notes: 'ই-কমার্স ও ব্র্যান্ডিং প্রজেক্ট',
  },
  {
    key: 'c4',
    name: 'তিস্তা অ্যাগ্রো ফুডস',
    address: 'স্টেশন রোড, রংপুর ৫৪০০',
    phoneNumber: '01718223311',
    email: 'billing@tistaagro.bd',
    notes: 'প্যাকেজিং ও ডিজিটাল মার্কেটিং ক্লায়েন্ট',
  },
  {
    key: 'c5',
    name: 'রূপসী বাংলা বুটিক',
    address: 'মিরপুর ১০ গোলচত্বর, ঢাকা ১২১৬',
    phoneNumber: '01816334422',
    email: 'info@rupashiboutique.bd',
    notes: 'ফেসবুক অ্যাডস ও ফটোগ্রাফি',
  },
  {
    key: 'c6',
    name: 'গ্রিন লাইন ফার্মেসি',
    address: 'পান্থপথ মোড়, কলাবাগান, ঢাকা',
    phoneNumber: '01712990011',
    email: 'greenline@pharma.bd',
    notes: 'ইনভেন্টরি সফটওয়্যার সাপোর্ট',
  },
  {
    key: 'c7',
    name: 'যমুনা হার্ডওয়্যার অ্যান্ড টুলস',
    address: 'নবাবপুর রোড, পুরান ঢাকা',
    phoneNumber: '01913778822',
    email: 'sales@jamunahardware.bd',
    notes: 'পাইকারি পোর্টাল ও ওয়েবসাইট',
  },
  {
    key: 'c8',
    name: 'কর্ণফুলী লজিস্টিকস লিমিটেড',
    address: 'জিইসি মোড়, নাসিরাবাদ, চট্টগ্রাম',
    phoneNumber: '01814665544',
    email: 'accounts@karnaphulilogistics.bd',
    notes: 'ট্র্যাকিং সিস্টেম ও বার্ষিক হোস্টিং',
  },
  {
    key: 'c9',
    name: 'স্বপ্নীল ইন্টেরিয়র ডিজাইন',
    address: 'বাড়ি ৩১, বনশ্রী ব্লক সি, ঢাকা',
    phoneNumber: '01719554433',
    email: 'hello@swapnilinterior.bd',
    notes: 'পোর্টফোলিও ওয়েবসাইট ও ভিডিও এডিটিং',
  },
  {
    key: 'c10',
    name: 'উত্তরা মোটরস সার্ভিস',
    address: 'হাউস বিল্ডিং, সেক্টর ৭, উত্তরা, ঢাকা',
    phoneNumber: '01678221199',
    email: 'service@uttaramotors.bd',
    notes: 'বুকিং অ্যাপ ইউআই ও এসইও',
  },
  {
    key: 'c11',
    name: 'মধুমতি বুক হাউস',
    address: 'বাংলাবাজার, ঢাকা ১১০০',
    phoneNumber: '01714887766',
    email: 'books@madhumati.bd',
    notes: 'অনলাইন বইয়ের দোকান ডেভেলপমেন্ট',
  },
  {
    key: 'c12',
    name: 'আরণ্যক ইকো রিসোর্ট',
    address: 'শ্রীমঙ্গল রোড, মৌলভীবাজার',
    phoneNumber: '01815998877',
    email: 'booking@aranyakresort.bd',
    notes: 'রিসোর্ট বুকিং ওয়েবসাইট ও বিজ্ঞাপন',
  },
  {
    key: 'c13',
    name: 'সাগরিকা সি-ফুড এক্সপোর্ট',
    address: 'কেডিএ এভিনিউ, খুলনা ৯১০০',
    phoneNumber: '01917332211',
    email: 'export@sagarikaseafood.bd',
    notes: 'কর্পোরেট ব্র্যান্ডিং ও ওয়েবসাইট',
  },
  {
    key: 'c14',
    name: 'বরেন্দ্র সোলার পাওয়ার',
    address: 'সাহেব বাজার, রাজশাহী ৬০০০',
    phoneNumber: '01716445599',
    email: 'office@barendrasolar.bd',
    notes: 'বিজনেস ওয়েবসাইট ও টেকনিক্যাল অডিট',
  },
  {
    key: 'c15',
    name: 'নিউ মার্কেট ইলেকট্রনিক্স',
    address: 'এলিফ্যান্ট রোড, ঢাকা ১২০৫',
    phoneNumber: '01676112233',
    email: 'billing@nmelectronics.bd',
    notes: 'ই-কমার্স ও প্রোডাক্ট শুট',
  },
  {
    key: 'c16',
    name: 'আল-আমিন বিল্ডার্স',
    address: 'চাষাঢ়া, নারায়ণগঞ্জ ১৪০০',
    phoneNumber: '01818776655',
    email: 'info@alaminbuilders.bd',
    notes: 'প্রপার্টি লিস্টিং ও ভিডিও প্রেজেন্টেশন',
  },
  {
    key: 'c17',
    name: 'তানভীর ফ্যাশন ওয়্যার',
    address: 'কান্দিরপাড়, কুমিল্লা ৩৫০০',
    phoneNumber: '01713224466',
    email: 'tanvir@fashionwear.bd',
    notes: 'মাসিক সোশ্যাল মিডিয়া কনটেন্ট',
  },
  {
    key: 'c18',
    name: 'সুবর্ণা বিউটি পার্লার',
    address: 'মোহাম্মদপুর তাজমহল রোড, ঢাকা',
    phoneNumber: '01914556688',
    email: 'subarna@beautycare.bd',
    notes: 'লোকাল এসইও ও ব্র্যান্ডিং',
  },
  {
    key: 'c19',
    name: 'রাজবাড়ী ডেইরি ফার্ম',
    address: 'সাভার বাসস্ট্যান্ড রোড, ঢাকা',
    phoneNumber: '01554889922',
    email: 'orders@rajbaridairy.bd',
    notes: 'হোম ডেলিভারি অর্ডার ওয়েবসাইট',
  },
  {
    key: 'c20',
    name: 'সিটি ডায়াগনস্টিক সেন্টার',
    address: 'সদর রোড, বরিশাল ৮২০০',
    phoneNumber: '01717665522',
    email: 'admin@citydiagnostic.bd',
    notes: 'অনলাইন রিপোর্ট পোর্টাল ও সাপোর্ট',
  },
];

const DEMO_ITEMS: DemoItemSeed[] = [
  {
    key: 'i1',
    name: 'ওয়েবসাইট ডিজাইন ও ডেভেলপমেন্ট',
    description: 'মোবাইল-রেসপন্সিভ আধুনিক বিজনেস ওয়েবসাইট ও অ্যাডমিন প্যানেল',
    unitPrice: 45000,
    unitLabel: 'প্রজেক্ট',
    sku: 'SRV-WEB-01',
    category: 'ওয়েব সার্ভিস',
    costPrice: 18000,
    stockQty: 0,
    lowStockAlert: 5,
    trackStock: false,
  },
  {
    key: 'i2',
    name: 'ই-কমার্স স্টোর সেটআপ',
    description: 'অনলাইন অর্ডার, কার্ট ও বিকাশ/নগদ পেমেন্ট গেটওয়ে ইন্টিগ্রেশন',
    unitPrice: 35000,
    unitLabel: 'প্রজেক্ট',
    sku: 'SRV-ECOM-02',
    category: 'ওয়েব সার্ভিস',
    costPrice: 14000,
    stockQty: 0,
    lowStockAlert: 5,
    trackStock: false,
  },
  {
    key: 'i3',
    name: 'কর্পোরেট ব্র্যান্ডিং প্রিন্ট কিট',
    description: 'প্রফেশনাল ভিজিটিং কার্ড, লেটারহেড প্যাড ও ব্র্যান্ড গাইডলাইন বক্স',
    unitPrice: 15000,
    unitLabel: 'প্যাকেজ',
    sku: 'PRD-PRT-03',
    category: 'প্রিন্ট ও প্যাকেজিং',
    costPrice: 8200,
    stockQty: 18,
    lowStockAlert: 5,
    trackStock: true,
  },
  {
    key: 'i4',
    name: 'মাসিক এসইও ও পারফরম্যান্স',
    description: 'গুগল র‍্যাংকিং, টেকনিক্যাল এসইও ও মাসিক অ্যানালিটিক্স রিপোর্ট',
    unitPrice: 12000,
    unitLabel: 'মাস',
    sku: 'SRV-SEO-04',
    category: 'ডিজিটাল মার্কেটিং',
    costPrice: 4500,
    stockQty: 0,
    lowStockAlert: 5,
    trackStock: false,
  },
  {
    key: 'i5',
    name: 'পস থার্মাল রিসিট প্রিন্টার (৮০মিমি)',
    description: 'ইউএসবি + ব্লুটুথ অটো-কাটার থার্মাল প্রিন্টার ও ক্যাশ ড্রয়ার কেবল',
    unitPrice: 10000,
    unitLabel: 'পিস',
    sku: 'HW-POS-05',
    category: 'হার্ডওয়্যার',
    costPrice: 6800,
    stockQty: 4,
    lowStockAlert: 5,
    trackStock: true,
  },
  {
    key: 'i6',
    name: 'হাই-স্পিড ওয়াইফাই রাউটার ও এপি',
    description: 'অফিস ও শোরুমের জন্য ডুয়াল-ব্যান্ড গিগাবিট অ্যাক্সেস পয়েন্ট',
    unitPrice: 28000,
    unitLabel: 'ইউনিট',
    sku: 'HW-NET-06',
    category: 'হার্ডওয়্যার',
    costPrice: 21500,
    stockQty: 9,
    lowStockAlert: 3,
    trackStock: true,
  },
  {
    key: 'i7',
    name: 'এনএফসি স্মার্ট বিজনেস কার্ড (প্যাক)',
    description: 'কাস্টম লোগো প্রিন্টেড ৫০টি এনএফসি ডিজিটাল কার্ড সেট',
    unitPrice: 8500,
    unitLabel: 'বক্স',
    sku: 'PRD-NFC-07',
    category: 'প্রিন্ট ও প্যাকেজিং',
    costPrice: 4200,
    stockQty: 26,
    lowStockAlert: 6,
    trackStock: true,
  },
  {
    key: 'i8',
    name: 'ডোমেইন ও ক্লাউড হোস্টিং লাইসেন্স',
    description: 'বার্ষিক প্রিমিয়াম এসএসডি হোস্টিং, এসএসএল ও ব্যাকআপ কোটা',
    unitPrice: 6500,
    unitLabel: 'লাইসেন্স',
    sku: 'LIC-CLD-08',
    category: 'ক্লাউড ও লাইসেন্স',
    costPrice: 3400,
    stockQty: 14,
    lowStockAlert: 4,
    trackStock: true,
  },
  {
    key: 'i9',
    name: 'সফটওয়্যার মেইনটেন্যান্স সাপোর্ট',
    description: 'সিকিউরিটি আপডেট, বাগ ফিক্স ও ডেটাবেস ব্যাকআপ তদারকি',
    unitPrice: 18000,
    unitLabel: 'মাস',
    sku: 'SRV-MNT-09',
    category: 'সাপোর্ট',
    costPrice: 7000,
    stockQty: 0,
    lowStockAlert: 5,
    trackStock: false,
  },
  {
    key: 'i10',
    name: 'বারকোড স্ক্যানার ও লেবেল রোল কিট',
    description: 'ওয়্যারলেস ২ডি বারকোড স্ক্যানার এবং ১০টি থার্মাল স্টিকার রোল',
    unitPrice: 9000,
    unitLabel: 'সেট',
    sku: 'HW-BAR-10',
    category: 'হার্ডওয়্যার',
    costPrice: 5400,
    stockQty: 0,
    lowStockAlert: 4,
    trackStock: true,
  },
  {
    key: 'i11',
    name: 'অফিস এন্ট্রি-পয়েন্ট বায়োমেট্রিক ডিভাইস',
    description: 'আঙুলের ছাপ ও ফেস আইডি অ্যাটেনডেন্স মেশিন (ক্লাউড সিঙ্ক)',
    unitPrice: 14000,
    unitLabel: 'পিস',
    sku: 'HW-BIO-11',
    category: 'হার্ডওয়্যার',
    costPrice: 9800,
    stockQty: 3,
    lowStockAlert: 4,
    trackStock: true,
  },
  {
    key: 'i12',
    name: 'টেকনিক্যাল কনসালটেশন ও অডিট',
    description: 'সিস্টেম আর্কিটেকচার পর্যালোচনা ও স্পিড অপ্টিমাইজেশন পরামর্শ',
    unitPrice: 5000,
    unitLabel: 'সেশন',
    sku: 'SRV-AUD-12',
    category: 'কনসালটেশন',
    costPrice: 1500,
    stockQty: 0,
    lowStockAlert: 5,
    trackStock: false,
  },
];

const PAYMENT_NOTES_BN = [
  'আমাদের সাথে ব্যবসা করার জন্য আন্তরিক ধন্যবাদ। ব্যাংক বা বিকাশ মার্চেন্টে পেমেন্ট সম্পন্ন হয়েছে।',
  'অনুগ্রহ করে নির্ধারিত তারিখের মধ্যে ব্যাংক ট্রান্সফার, বিকাশ অথবা নগদের মাধ্যমে বিল পরিশোধ করুন।',
  'বিল পরিশোধের পর অনুগ্রহ করে ট্রানজেকশন আইডি হোয়াটসঅ্যাপ বা ইমেইলে জানিয়ে দিন।',
  'এই এস্টিমেটটি ইস্যু তারিখ থেকে ১৫ দিন পর্যন্ত কার্যকর থাকবে।',
  'পেমেন্ট নিশ্চিত হওয়ার পর মূল রসিদ ও ডেলিভারি নথি প্রদান করা হবে।',
  'ধন্যবাদ! আপনার নিয়মিত সহযোগিতার জন্য আমরা কৃতজ্ঞ।',
];

function formatIsoDate(baseDate: Date, offsetDays: number): string {
  const d = new Date(baseDate.getTime() + offsetDays * 86_400_000);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function generateBengaliDemoDataset(
  currency: CurrencyCode = 'BDT',
  invoiceCount = 100
): BengaliDemoDataset {
  const templates: TemplateId[] = ['classic', 'modern', 'executive'];
  const taxOptions = [0, 0, 5, 5, 7.5, 10];
  const today = new Date();
  const baseUtc = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));

  const invoices: DemoInvoiceSeed[] = [];

  for (let i = 0; i < invoiceCount; i++) {
    const serial = 1001 + i;
    const isEstimate = i % 7 === 6;
    const docType: DocumentType = isEstimate ? 'estimate' : 'invoice';
    const invoiceNumber = isEstimate ? `EST-${serial}` : `INV-${serial}`;

    const profile = DEMO_PROFILES[i % DEMO_PROFILES.length];
    const client = DEMO_CLIENTS[(i * 3 + Math.floor(i / 5)) % DEMO_CLIENTS.length];
    const templateId = templates[i % templates.length];

    let status: InvoiceStatus;
    if (isEstimate) {
      status = i % 2 === 0 ? 'draft' : 'unpaid';
    } else if (i % 10 < 6) {
      status = 'paid';
    } else if (i % 10 < 9) {
      status = 'unpaid';
    } else {
      status = 'draft';
    }

    // Spread issue dates across the last ~150 days (most recent first or nicely distributed)
    const daysAgo = Math.floor((i * 150) / Math.max(1, invoiceCount));
    const issueDate = formatIsoDate(baseUtc, -daysAgo);
    const dueDate = formatIsoDate(baseUtc, -daysAgo + 15);

    const lineCount = (i % 3) + 1;
    const lineItems: DemoInvoiceLineSeed[] = [];
    for (let l = 0; l < lineCount; l++) {
      const item = DEMO_ITEMS[(i * 2 + l * 3) % DEMO_ITEMS.length];
      const qty = l === 0 ? ((i % 3) + 1) : 1;
      const lineTotal = Math.round(qty * item.unitPrice * 100) / 100;
      lineItems.push({
        itemKey: item.key,
        name: item.name,
        description: item.description,
        quantity: qty,
        unitPrice: item.unitPrice,
        lineTotal,
      });
    }

    const subtotal =
      Math.round(lineItems.reduce((sum, li) => sum + li.lineTotal, 0) * 100) / 100;
    const taxRate = taxOptions[i % taxOptions.length];
    const taxAmount = Math.round(subtotal * (taxRate / 100) * 100) / 100;
    const discountAmount = i % 4 === 0 ? Math.min(2500, Math.round(subtotal * 0.05)) : 0;
    const totalAmount = Math.max(
      0,
      Math.round((subtotal + taxAmount - discountAmount) * 100) / 100
    );

    const notes = isEstimate
      ? PAYMENT_NOTES_BN[3]
      : status === 'paid'
        ? PAYMENT_NOTES_BN[0]
        : PAYMENT_NOTES_BN[(i % 4) + 1];

    invoices.push({
      invoiceNumber,
      docType,
      clientKey: client.key,
      clientName: client.name,
      profileKey: profile.key,
      profileName: profile.name,
      issueDate,
      dueDate,
      currency,
      status,
      templateId,
      subtotal,
      taxRate,
      taxAmount,
      discountAmount,
      totalAmount,
      notes,
      lineItems,
    });
  }

  const inventoryMovements: DemoInventoryMovementSeed[] = DEMO_ITEMS.filter(
    (it) => it.trackStock && it.stockQty > 0
  ).map((it, idx) => ({
    itemKey: it.key,
    movementType: 'purchase',
    quantityDelta: it.stockQty,
    unitCost: it.costPrice,
    movementDate: formatIsoDate(baseUtc, -(25 - idx * 3)),
    referenceLabel: `PO-${2026 + idx}`,
    note: 'প্রাথমিক স্টক ক্রয় এন্ট্রি',
  }));

  const accountingEntries: DemoAccountingEntrySeed[] = [
    {
      entryType: 'capital',
      category: 'মালিকের মূলধন',
      title: 'ওয়ার্কিং ক্যাপিটাল জমা',
      amount: 500000,
      currency,
      paymentMethod: 'bank',
      entryDate: formatIsoDate(baseUtc, -90),
      reference: 'CAP-001',
      partyName: 'মালিক তহবিল',
      note: 'ব্যবসার চলতি মূলধন ও স্টক ক্রয়ের তহবিল',
    },
    {
      entryType: 'expense',
      category: 'অফিস ভাড়া',
      title: 'বনানী অফিস ভাড়া পরিশোধ',
      amount: 45000,
      currency,
      paymentMethod: 'bank',
      entryDate: formatIsoDate(baseUtc, -32),
      reference: 'RENT-01',
      partyName: 'বাড়িওয়ালা ট্রাস্ট',
      note: 'গত মাসের অফিস ভাড়া ও সার্ভিস চার্জ',
    },
    {
      entryType: 'expense',
      category: 'অফিস ভাড়া',
      title: 'চলতি মাসের অফিস ভাড়া',
      amount: 45000,
      currency,
      paymentMethod: 'bank',
      entryDate: formatIsoDate(baseUtc, -3),
      reference: 'RENT-02',
      partyName: 'বাড়িওয়ালা ট্রাস্ট',
      note: 'চলতি মাসের অফিস ভাড়া ও সিকিউরিটি ফি',
    },
    {
      entryType: 'expense',
      category: 'বেতন ও ভাতা',
      title: 'স্টাফ মাসিক বেতন',
      amount: 95000,
      currency,
      paymentMethod: 'bank',
      entryDate: formatIsoDate(baseUtc, -5),
      reference: 'PAY-03',
      partyName: 'টিম পে-রোল',
      note: 'ডিজাইন, ডেভেলপমেন্ট ও সাপোর্ট টিমের বেতন',
    },
    {
      entryType: 'expense',
      category: 'ইনভেন্টরি ক্রয়',
      title: 'হার্ডওয়্যার ও প্রিন্ট স্টক ক্রয়',
      amount: 148000,
      currency,
      paymentMethod: 'bkash',
      entryDate: formatIsoDate(baseUtc, -18),
      reference: 'PUR-104',
      partyName: 'মাল্টিপ্ল্যান কম্পিউটার্স',
      note: 'পস প্রিন্টার, রাউটার ও এনএফসি কার্ড স্টক ক্রয়',
    },
    {
      entryType: 'expense',
      category: 'সফটওয়্যার ও সার্ভার',
      title: 'ক্লাউড ভিপিএস ও ডোমেইন রিসেলার বিল',
      amount: 18500,
      currency,
      paymentMethod: 'card',
      entryDate: formatIsoDate(baseUtc, -12),
      reference: 'CLD-88',
      partyName: 'ক্লাউড প্রোভাইডার',
      note: 'মাসিক সার্ভার হোস্টিং ও ব্যাকআপ স্টোরেজ',
    },
    {
      entryType: 'expense',
      category: 'বিদ্যুৎ ও ইন্টারনেট',
      title: 'বিদ্যুৎ, ফাইবার ইন্টারনেট ও ইউটিলিটি',
      amount: 11200,
      currency,
      paymentMethod: 'nagad',
      entryDate: formatIsoDate(baseUtc, -8),
      reference: 'UTL-21',
      partyName: 'ডেসকো ও আইএসপি',
      note: 'অফিস বিদ্যুৎ ও ডেডিকেটেড ব্রডব্যান্ড বিল',
    },
    {
      entryType: 'income',
      category: 'অন্যান্য আয়',
      title: 'অ্যাড-হক সাপোর্ট ও কনসাল্টিং ফি',
      amount: 16500,
      currency,
      paymentMethod: 'cash',
      entryDate: formatIsoDate(baseUtc, -6),
      reference: 'INC-19',
      partyName: 'ওয়াক-ইন ক্লায়েন্ট',
      note: 'সার্ভার মাইগ্রেশন ও তাৎক্ষণিক সাপোর্ট চার্জ',
    },
    {
      entryType: 'drawing',
      category: 'মালিকের উত্তোলন',
      title: 'পারিবারিক প্রয়োজনে উত্তোলন',
      amount: 25000,
      currency,
      paymentMethod: 'cash',
      entryDate: formatIsoDate(baseUtc, -10),
      reference: 'DRW-04',
      partyName: 'মালিক উত্তোলন',
      note: 'ক্যাশ ড্রয়ার থেকে ব্যক্তিগত উত্তোলন',
    },
  ];

  return {
    profiles: DEMO_PROFILES,
    clients: DEMO_CLIENTS,
    items: DEMO_ITEMS,
    invoices,
    inventoryMovements,
    accountingEntries,
  };
}

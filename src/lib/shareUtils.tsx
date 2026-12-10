import React from 'react';
import {
  formatDisplayDate,
  formatMoney,
  getInvoiceBalanceDue,
  getInvoicePaidAmount,
  InvoicePaymentRecord,
  InvoiceRecord,
} from '../types/invoice';

export const DEFAULT_WHATSAPP_MESSAGE_BN =
  'আসসালামু আলাইকুম {client_name},\n{business_name}-এর পক্ষ থেকে আপনার ইনভয়েস #{invoice_number} (মোট: {total}) তৈরি হয়েছে।\nঅনলাইনে দেখতে ও PDF ডাউনলোড করতে নিচের লিংকে ক্লিক করুন:\n{link}';

export const DEFAULT_WHATSAPP_MESSAGE_EN =
  'Hello {client_name},\nHere is your invoice #{invoice_number} (Total: {total}) from {business_name}.\nView online & download PDF:\n{link}';

export const WHATSAPP_PLACEHOLDERS = [
  '{client_name}',
  '{invoice_number}',
  '{total}',
  '{paid}',
  '{balance_due}',
  '{status}',
  '{due_date}',
  '{business_name}',
  '{link}',
] as const;

export function getDefaultWhatsAppTemplate(lang: 'bn' | 'en'): string {
  return lang === 'bn' ? DEFAULT_WHATSAPP_MESSAGE_BN : DEFAULT_WHATSAPP_MESSAGE_EN;
}

/**
 * Normalizes Bangladeshi (01XXXXXXXXX -> 8801XXXXXXXXX) and international phone numbers
 * into clean numeric digits suitable for https://wa.me/<digits>.
 */
export function normalizeWhatsAppPhone(rawPhone?: string | null): string {
  if (!rawPhone) return '';
  let digits = String(rawPhone).replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  // Bangladesh 11-digit mobile numbers like 017XXXXXXXX -> 88017XXXXXXXX
  if (digits.length === 11 && digits.startsWith('01')) {
    digits = `88${digits}`;
  } else if (digits.length === 10 && digits.startsWith('1')) {
    digits = `880${digits}`;
  }
  if (digits.length < 7 || digits.length > 16) return '';
  return digits;
}

/**
 * Builds an absolute share URL for the public online invoice page (/i/:shareToken).
 */
export function buildPublicInvoiceUrl(shareToken?: string | null): string {
  const token = (shareToken || '').trim();
  if (!token) return '';
  const origin =
    typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
  return `${origin}/i/${encodeURIComponent(token)}`;
}

/**
 * Builds an absolute URL for the Client Portal (/client).
 */
export function buildClientPortalUrl(): string {
  const origin =
    typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
  return `${origin}/client`;
}

/**
 * Builds an absolute direct, passwordless Client Portal URL (/client/:portalToken).
 */
export function buildDirectClientPortalUrl(portalToken?: string | null): string {
  const token = (portalToken || '').trim();
  if (!token) return '';
  const origin =
    typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
  return `${origin}/client/${encodeURIComponent(token)}`;
}

/**
 * Generates a 24-character cryptographic random share token in browser environments.
 */
export function generateClientShareToken(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(12);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 14)}`.slice(0, 24);
}

/**
 * Renders the workspace's customizable WhatsApp message template with invoice details.
 */
export function renderInvoiceWhatsAppMessage(params: {
  template?: string;
  invoice: InvoiceRecord;
  businessName?: string;
  clientName?: string;
  statusLabel: string;
  lang: 'bn' | 'en';
}): string {
  const rawTemplate = (params.template || '').trim() || getDefaultWhatsAppTemplate(params.lang);
  const link = buildPublicInvoiceUrl(params.invoice.shareToken);
  const total = formatMoney(params.invoice.totalAmount, params.invoice.currency);
  const paidNum = getInvoicePaidAmount(params.invoice);
  const dueNum = getInvoiceBalanceDue(params.invoice);
  const paid = formatMoney(paidNum, params.invoice.currency);
  const balanceDue = formatMoney(dueNum, params.invoice.currency);
  const dueDate = formatDisplayDate(params.invoice.dueDate);
  const replacements: Record<string, string> = {
    '{client_name}': params.clientName || params.invoice.clientName || '',
    '{invoice_number}': params.invoice.invoiceNumber || '',
    '{total}': total,
    '{paid}': paid,
    '{balance_due}': balanceDue,
    '{status}': params.statusLabel || '',
    '{due_date}': dueDate,
    '{business_name}': params.businessName || params.invoice.profileName || '',
    '{link}': link,
  };

  let output = rawTemplate;
  for (const [token, val] of Object.entries(replacements)) {
    output = output.split(token).join(val);
  }
  return output.trim();
}

export function renderPaymentReceiptWhatsAppMessage(params: {
  invoice: InvoiceRecord;
  payment: InvoicePaymentRecord;
  businessName?: string;
  clientName?: string;
  methodLabel: string;
  lang: 'bn' | 'en';
}): string {
  const business = params.businessName || params.invoice.profileName || '';
  const client = params.clientName || params.invoice.clientName || '';
  const received = formatMoney(params.payment.amount, params.invoice.currency);
  const total = formatMoney(params.invoice.totalAmount, params.invoice.currency);
  const paidTotal = formatMoney(getInvoicePaidAmount(params.invoice), params.invoice.currency);
  const dueTotal = formatMoney(getInvoiceBalanceDue(params.invoice), params.invoice.currency);
  const link = buildPublicInvoiceUrl(params.invoice.shareToken);

  if (params.lang === 'bn') {
    const lines = [
      `আসসালামু আলাইকুম ${client},`,
      `${business}-এ আপনার পেমেন্ট রসিদ (${params.payment.receiptNumber}) নিশ্চিত হয়েছে।`,
      `ইনভয়েস নং: #${params.invoice.invoiceNumber}`,
      `জমা হয়েছে: ${received} (${params.methodLabel})`,
      `তারিখ: ${formatDisplayDate(params.payment.paymentDate)}`,
      params.payment.reference ? `রেফারেন্স: ${params.payment.reference}` : '',
      `মোট বিল: ${total} | মোট জমা: ${paidTotal} | অবশিষ্ট বকেয়া: ${dueTotal}`,
      link ? `বিস্তারিত দেখুন: ${link}` : '',
    ].filter(Boolean);
    return lines.join('\n');
  }

  const lines = [
    `Hello ${client},`,
    `Payment receipt (${params.payment.receiptNumber}) confirmed by ${business}.`,
    `Invoice: #${params.invoice.invoiceNumber}`,
    `Amount Received: ${received} (${params.methodLabel})`,
    `Date: ${formatDisplayDate(params.payment.paymentDate)}`,
    params.payment.reference ? `Ref: ${params.payment.reference}` : '',
    `Total Bill: ${total} | Paid: ${paidTotal} | Balance Due: ${dueTotal}`,
    link ? `View invoice: ${link}` : '',
  ].filter(Boolean);
  return lines.join('\n');
}

export function renderBulkPaymentReceiptWhatsAppMessage(params: {
  receiptNumber: string;
  paymentDate: string;
  methodLabel: string;
  reference?: string;
  currency: InvoiceRecord['currency'];
  totalReceived: number;
  previousTotalDue: number;
  remainingTotalDue: number;
  isCombined?: boolean;
  allocations: Array<{
    invoiceNumber: string;
    allocated: number;
    remainingAfter: number;
  }>;
  otherDueInvoices?: Array<{
    invoiceNumber: string;
    balanceDue: number;
  }>;
  directPortalUrl?: string;
  publicInvoiceUrl?: string;
  businessName?: string;
  clientName?: string;
  lang: 'en' | 'bn';
}): string {
  const business = params.businessName || 'Our Business';
  const client = params.clientName || (params.lang === 'bn' ? 'গ্রাহক' : 'Customer');
  const received = formatMoney(params.totalReceived, params.currency);
  const prevDue = formatMoney(params.previousTotalDue, params.currency);
  const nextDue = formatMoney(params.remainingTotalDue, params.currency);
  const isCombined = params.isCombined ?? params.allocations.length > 1;
  const otherDues = (params.otherDueInvoices || []).filter((item) => item.balanceDue > 0);
  const viewLink = (params.directPortalUrl || params.publicInvoiceUrl || '').trim();

  if (params.lang === 'bn') {
    const allocLines = params.allocations.map((a) => {
      const paidStr = formatMoney(a.allocated, params.currency);
      const dueStr =
        a.remainingAfter <= 0
          ? 'পরিশোধিত'
          : `বাকি ${formatMoney(a.remainingAfter, params.currency)}`;
      return `• #${a.invoiceNumber}: -${paidStr} (${dueStr})`;
    });
    const otherDueLines = otherDues.map(
      (item) => `• #${item.invoiceNumber}: বাকি ${formatMoney(item.balanceDue, params.currency)}`
    );
    const lines = [
      `আসসালামু আলাইকুম ${client},`,
      isCombined
        ? `${business}-এ আপনার সম্মিলিত পেমেন্ট রসিদ (${params.receiptNumber}) নিশ্চিত হয়েছে।`
        : `${business}-এ আপনার পেমেন্ট রসিদ (${params.receiptNumber}) নিশ্চিত হয়েছে।`,
      `জমা হয়েছে: ${received} (${params.methodLabel})`,
      `তারিখ: ${formatDisplayDate(params.paymentDate)}`,
      params.reference ? `রেফারেন্স: ${params.reference}` : '',
      isCombined ? `যে ইনভয়েসগুলো থেকে কাটা হয়েছে (পুরনো আগে):` : `যে ইনভয়েস থেকে কাটা হয়েছে:`,
      ...allocLines,
      ...(otherDueLines.length > 0 ? [`অন্যান্য বকেয়া ইনভয়েস:`, ...otherDueLines] : []),
      `পূর্বের মোট বকেয়া: ${prevDue} | বর্তমান মোট বকেয়া: ${nextDue}`,
      viewLink ? `সব হিসাব দেখুন: ${viewLink}` : '',
    ].filter(Boolean);
    return lines.join('\n');
  }

  const allocLines = params.allocations.map((a) => {
    const paidStr = formatMoney(a.allocated, params.currency);
    const dueStr =
      a.remainingAfter <= 0
        ? 'Paid'
        : `Due ${formatMoney(a.remainingAfter, params.currency)}`;
    return `• #${a.invoiceNumber}: -${paidStr} (${dueStr})`;
  });
  const otherDueLines = otherDues.map(
    (item) => `• #${item.invoiceNumber}: Due ${formatMoney(item.balanceDue, params.currency)}`
  );
  const lines = [
    `Hello ${client},`,
    isCombined
      ? `Combined payment receipt (${params.receiptNumber}) confirmed by ${business}.`
      : `Payment receipt (${params.receiptNumber}) confirmed by ${business}.`,
    `Amount Received: ${received} (${params.methodLabel})`,
    `Date: ${formatDisplayDate(params.paymentDate)}`,
    params.reference ? `Ref: ${params.reference}` : '',
    isCombined ? `Deducted From (Oldest First):` : `Deducted From:`,
    ...allocLines,
    ...(otherDueLines.length > 0 ? [`Other Due Invoices:`, ...otherDueLines] : []),
    `Previous Total Due: ${prevDue} | Remaining Total Due: ${nextDue}`,
    viewLink ? `View all invoices & dues: ${viewLink}` : '',
  ].filter(Boolean);
  return lines.join('\n');
}

/**
 * Strictly constructs a safe https://wa.me/ URL (never javascript: or data:).
 */
export function buildWhatsAppUrl(phone?: string | null, text?: string): string {
  const digits = normalizeWhatsAppPhone(phone);
  const trimmedText = (text || '').trim();
  if (!digits && !trimmedText) return '';
  const base = digits ? `https://wa.me/${digits}` : 'https://wa.me/';
  if (!trimmedText) return base;
  return `${base}?text=${encodeURIComponent(trimmedText)}`;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to textarea copy below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function sanitizeImageFileName(fileName: string): string {
  const cleaned = fileName.replace(/[^a-zA-Z0-9_\-\u0980-\u09FF]+/g, '_').replace(/^_+|_+$/g, '');
  return cleaned || 'invoice';
}

function triggerDataUrlDownload(dataUrl: string, fileName: string) {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

/**
 * Captures the rendered white-paper invoice element as a high-res PNG or JPEG data URL.
 */
export async function captureInvoiceImageDataUrl(
  element: HTMLElement,
  format: 'png' | 'jpeg' = 'png'
): Promise<string> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await document.fonts.ready.catch(() => {});
  }
  const { toPng, toJpeg } = await import('html-to-image');
  const target = (element.querySelector('.invoice-paper-sheet') as HTMLElement | null) || element;
  const width = Math.round(target.clientWidth || target.offsetWidth || target.scrollWidth);
  const height = Math.round(target.clientHeight || target.offsetHeight || target.scrollHeight);
  const options = {
    quality: 1,
    pixelRatio: 2,
    backgroundColor: '#ffffff',
    width,
    height,
    canvasWidth: width * 2,
    canvasHeight: height * 2,
    style: {
      margin: '0',
      marginTop: '0',
      marginRight: '0',
      marginBottom: '0',
      marginLeft: '0',
      boxShadow: 'none',
      borderRadius: '0',
      border: '0',
      borderWidth: '0',
      borderStyle: 'none',
      transform: 'none',
      boxSizing: 'border-box',
      width: `${width}px`,
      height: `${height}px`,
    },
  };
  return format === 'jpeg' ? toJpeg(target, options) : toPng(target, options);
}

/**
 * Copies the rendered invoice as a PNG image directly to the system clipboard so the user can
 * paste it into WhatsApp or any messenger. If the browser/iframe blocks image clipboard writes,
 * automatically downloads the PNG file instead so sharing never fails.
 */
export async function copyInvoiceAsImage(
  element: HTMLElement,
  fileName: string
): Promise<'copied' | 'downloaded'> {
  const dataUrl = await captureInvoiceImageDataUrl(element, 'png');
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.write === 'function' &&
      typeof ClipboardItem !== 'undefined'
    ) {
      const response = await fetch(dataUrl);
      const blob = await response.blob();
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      return 'copied';
    }
  } catch {
    // Clipboard image write denied (iframe policy or unsupported mobile browser) — fall back to file download
  }
  triggerDataUrlDownload(dataUrl, `${sanitizeImageFileName(fileName)}.png`);
  return 'downloaded';
}

/**
 * Downloads the rendered invoice sheet as a crisp PNG (or JPEG) image file.
 */
export async function downloadInvoiceAsImage(
  element: HTMLElement,
  fileName: string,
  format: 'png' | 'jpeg' = 'png'
): Promise<void> {
  const dataUrl = await captureInvoiceImageDataUrl(element, format);
  const ext = format === 'jpeg' ? 'jpg' : 'png';
  triggerDataUrlDownload(dataUrl, `${sanitizeImageFileName(fileName)}.${ext}`);
}

export function WhatsAppIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M12.031 2C6.51 2 2.02 6.49 2.02 12.01c0 1.76.46 3.48 1.33 4.99L2 22l5.15-1.35a9.97 9.97 0 0 0 4.88 1.25h.01c5.52 0 10.01-4.49 10.01-10.01A9.98 9.98 0 0 0 12.03 2Zm5.82 14.13c-.24.68-1.42 1.3-1.97 1.38-.51.08-1.15.11-1.85-.11-.43-.14-.98-.32-1.69-.63-2.97-1.28-4.91-4.29-5.06-4.49-.15-.2-1.21-1.61-1.21-3.07 0-1.46.76-2.18 1.03-2.48.27-.29.59-.37.79-.37.2 0 .4 0 .57.01.18.01.43-.07.67.51.24.59.84 2.05.91 2.2.08.15.13.32.03.52-.1.2-.15.32-.3.5-.15.17-.31.38-.44.51-.15.15-.3.31-.13.61.17.29.77 1.27 1.65 2.06 1.14 1.01 2.09 1.33 2.39 1.48.29.15.47.12.64-.07.17-.2.74-.86.94-1.16.2-.29.39-.24.66-.15.27.1 1.72.81 2.02.96.29.15.49.22.56.34.08.12.08.71-.17 1.39Z" />
    </svg>
  );
}

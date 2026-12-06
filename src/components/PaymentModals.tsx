import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Image as ImageIcon,
  Printer,
  Receipt,
  Wallet,
  X,
} from 'lucide-react';
import {
  BusinessProfile,
  ClientRecord,
  formatDisplayDate,
  formatMoney,
  getInvoiceBalanceDue,
  getInvoicePaidAmount,
  InvoicePaymentMethod,
  InvoicePaymentRecord,
  InvoiceRecord,
  roundCurrency,
} from '../types/invoice';
import type { InvoicePaymentInput } from '../lib/dataService';
import { tEn, TranslationKey, useLanguage } from '../lib/i18n';
import { PrettySelect } from './PrettySelect';
import { downloadInvoicePdf } from './InvoiceTemplates';
import {
  buildWhatsAppUrl,
  copyInvoiceAsImage,
  downloadInvoiceAsImage,
  renderPaymentReceiptWhatsAppMessage,
  WhatsAppIcon,
} from '../lib/shareUtils';

export function getPaymentMethodLabel(
  method: InvoicePaymentMethod,
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string
): string {
  switch (method) {
    case 'cash':
      return t('payments.methodCash');
    case 'bkash':
      return t('payments.methodBkash');
    case 'nagad':
      return t('payments.methodNagad');
    case 'bank':
      return t('payments.methodBank');
    case 'card':
      return t('payments.methodCard');
    default:
      return t('payments.methodOther');
  }
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

interface RecordPaymentModalProps {
  invoice: InvoiceRecord | null;
  onClose: () => void;
  onSubmit: (
    invoiceId: string,
    input: InvoicePaymentInput
  ) => Promise<{ invoice: InvoiceRecord; payment: InvoicePaymentRecord }>;
  onCompleted: (invoice: InvoiceRecord, payment: InvoicePaymentRecord) => void;
}

export function RecordPaymentModal({
  invoice,
  onClose,
  onSubmit,
  onCompleted,
}: RecordPaymentModalProps) {
  const { t } = useLanguage();
  const [amountInput, setAmountInput] = useState('');
  const [paymentDate, setPaymentDate] = useState(todayIso());
  const [method, setMethod] = useState<InvoicePaymentMethod>('cash');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const alreadyPaid = invoice ? getInvoicePaidAmount(invoice) : 0;
  const remainingDue = invoice ? getInvoiceBalanceDue(invoice) : 0;

  useEffect(() => {
    if (!invoice) return;
    const due = getInvoiceBalanceDue(invoice);
    setAmountInput(due > 0 ? String(due) : '');
    setPaymentDate(todayIso());
    setMethod('cash');
    setReference('');
    setNote('');
    setError('');
  }, [invoice?.id]);

  if (!invoice) return null;

  const numericAmount = roundCurrency(Number(amountInput) || 0);
  const isValidAmount = numericAmount > 0 && numericAmount <= remainingDue + 0.01;
  const clampedAmount = Math.min(remainingDue, Math.max(0, numericAmount));
  const afterPaymentDue = Math.max(0, roundCurrency(remainingDue - clampedAmount));
  const willSettleFull = isValidAmount && afterPaymentDue <= 0;

  const methodOptions: { value: InvoicePaymentMethod; label: string; dotClass: string }[] = [
    { value: 'cash', label: t('payments.methodCash'), dotClass: 'bg-[#BBF7D0]' },
    { value: 'bkash', label: t('payments.methodBkash'), dotClass: 'bg-[#FBCFE8]' },
    { value: 'nagad', label: t('payments.methodNagad'), dotClass: 'bg-[#FDE047]' },
    { value: 'bank', label: t('payments.methodBank'), dotClass: 'bg-[#C7D2FE]' },
    { value: 'card', label: t('payments.methodCard'), dotClass: 'bg-[#E5E7EB]' },
    { value: 'other', label: t('payments.methodOther'), dotClass: 'bg-[#CBD5E1]' },
  ];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!isValidAmount || remainingDue <= 0) {
      setError(t('payments.invalidAmount'));
      return;
    }

    setSaving(true);
    try {
      const result = await onSubmit(invoice.id, {
        amount: clampedAmount,
        paymentDate: paymentDate || todayIso(),
        method,
        reference: reference.trim(),
        note: note.trim(),
      });
      onCompleted(result.invoice, result.payment);
    } catch (err: any) {
      setError(err?.message || 'Failed to record payment.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[58] bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
      <div className="bg-white w-full max-w-lg rounded-[28px] shadow-2xl border border-slate-200/80 overflow-hidden my-auto">
        <div className="px-5 py-4 border-b border-slate-200/80 flex items-center justify-between gap-3 bg-[#F8F9FB]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
              <Wallet className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 truncate">
                {t('payments.collectTitle')}
              </h2>
              <p className="text-xs text-slate-500 font-mono tabular-nums truncate">
                {invoice.invoiceNumber} · {invoice.clientName}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="p-2 rounded-full text-slate-500 hover:text-slate-900 hover:bg-slate-200/60 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div className="px-3.5 py-2.5 rounded-2xl bg-red-50 border border-red-200 text-xs sm:text-sm text-red-700 font-medium">
              {error}
            </div>
          )}

          {/* Summary strip */}
          <div className="grid grid-cols-3 gap-2.5 bg-[#F4F5F7] rounded-2xl p-3">
            <div>
              <p className="text-[11px] font-medium text-slate-500">{t('payments.totalBill')}</p>
              <p className="text-sm font-mono font-bold text-slate-900 tabular-nums mt-0.5">
                {formatMoney(invoice.totalAmount, invoice.currency)}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-medium text-slate-500">{t('payments.alreadyPaid')}</p>
              <p className="text-sm font-mono font-bold text-emerald-700 tabular-nums mt-0.5">
                {formatMoney(alreadyPaid, invoice.currency)}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-medium text-slate-500">{t('payments.remainingDue')}</p>
              <p className="text-sm font-mono font-bold text-red-600 tabular-nums mt-0.5">
                {formatMoney(remainingDue, invoice.currency)}
              </p>
            </div>
          </div>

          {/* Amount Paying Now */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="text-xs font-semibold text-slate-700">
                {t('payments.amountLabel')}
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setAmountInput(String(roundCurrency(remainingDue / 2)))}
                  className="px-2.5 py-1 rounded-full bg-[#F4F5F7] hover:bg-slate-200 text-[11px] font-semibold text-slate-700 transition-colors cursor-pointer"
                >
                  {t('payments.halfDueBtn')}
                </button>
                <button
                  type="button"
                  onClick={() => setAmountInput(String(remainingDue))}
                  className="px-2.5 py-1 rounded-full bg-blue-50 hover:bg-blue-100 text-[11px] font-semibold text-[#1677FF] transition-colors cursor-pointer"
                >
                  {t('payments.fullDueBtn')}
                </button>
              </div>
            </div>

            <input
              type="number"
              min="0.01"
              max={remainingDue}
              step="any"
              required
              autoFocus
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
              className="no-number-spinner w-full px-4 py-2.5 rounded-2xl bg-[#F4F5F7] focus:bg-white border border-slate-200 focus:border-[#1677FF] text-base font-mono font-bold text-slate-900 tabular-nums outline-none"
            />

            {isValidAmount && (
              <div className="mt-2 flex items-center justify-between text-xs">
                <span className="text-slate-600">
                  {t('payments.afterPayment')}{' '}
                  <strong className="font-mono tabular-nums text-slate-900">
                    {formatMoney(afterPaymentDue, invoice.currency)}
                  </strong>
                </span>
                <span
                  className={`font-bold ${
                    willSettleFull ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  {willSettleFull ? t('payments.willSettleFull') : t('payments.willStayPartial')}
                </span>
              </div>
            )}
          </div>

          {/* Date + Method */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                {t('payments.dateLabel')}
              </label>
              <input
                type="date"
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                required
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#F4F5F7] focus:bg-white border border-slate-200 focus:border-[#1677FF] text-xs sm:text-sm font-mono tabular-nums text-slate-900 outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                {t('payments.methodLabel')}
              </label>
              <PrettySelect
                value={method}
                onChange={(next) => setMethod(next as InvoicePaymentMethod)}
                ariaLabel={t('payments.methodLabel')}
                align="right"
                showTriggerDot
                triggerClassName="w-full px-3.5 py-2.5 rounded-xl bg-[#F4F5F7] hover:bg-slate-200/70 border border-slate-200 focus:border-[#1677FF] text-xs sm:text-sm text-slate-900"
                options={methodOptions}
              />
            </div>
          </div>

          {/* Optional Reference & Note */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                {t('payments.refLabel')}
              </label>
              <input
                type="text"
                maxLength={120}
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder={t('payments.refPlaceholder')}
                className="w-full px-3.5 py-2 rounded-xl bg-[#F4F5F7] focus:bg-white border border-slate-200 focus:border-[#1677FF] text-xs sm:text-sm text-slate-900 outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                {t('payments.noteLabel')}
              </label>
              <input
                type="text"
                maxLength={400}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={t('payments.notePlaceholder')}
                className="w-full px-3.5 py-2 rounded-xl bg-[#F4F5F7] focus:bg-white border border-slate-200 focus:border-[#1677FF] text-xs sm:text-sm text-slate-900 outline-none"
              />
            </div>
          </div>

          <div className="pt-2 flex items-center justify-end gap-2.5 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-full bg-[#F4F5F7] hover:bg-slate-200 text-slate-700 text-xs sm:text-sm font-semibold transition-colors cursor-pointer"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={saving || !isValidAmount}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] disabled:opacity-55 text-white text-xs sm:text-sm font-semibold transition-colors cursor-pointer"
            >
              <Receipt className="w-4 h-4" />
              {saving ? t('payments.saving') : t('payments.saveAndSlip')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface PaymentReceiptModalProps {
  invoice: InvoiceRecord | null;
  payment: InvoicePaymentRecord | null;
  profile?: BusinessProfile;
  client?: ClientRecord;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export function PaymentReceiptModal({
  invoice,
  payment,
  profile,
  client,
  onClose,
  onNotify,
}: PaymentReceiptModalProps) {
  const { lang, t } = useLanguage();
  const sheetRef = useRef<HTMLDivElement>(null);
  const [downloading, setDownloading] = useState(false);
  const [copyingImage, setCopyingImage] = useState(false);
  const [savingPng, setSavingPng] = useState(false);

  if (!invoice || !payment) return null;

  const paidTotal = getInvoicePaidAmount(invoice);
  const balanceDue = getInvoiceBalanceDue(invoice);
  const methodLabel = getPaymentMethodLabel(payment.method, t);
  const slipMethodLabel = getPaymentMethodLabel(payment.method, tEn);
  const isSettled = balanceDue <= 0;

  const waMessage = renderPaymentReceiptWhatsAppMessage({
    invoice,
    payment,
    businessName: profile?.name || invoice.profileName,
    clientName: client?.name || invoice.clientName,
    methodLabel,
    lang,
  });
  const whatsappUrl = buildWhatsAppUrl(client?.phoneNumber, waMessage);

  const fileStem = `${payment.receiptNumber}_${invoice.invoiceNumber}`;

  const handleCopyImage = async () => {
    if (!sheetRef.current) return;
    setCopyingImage(true);
    try {
      const outcome = await copyInvoiceAsImage(sheetRef.current, fileStem);
      onNotify(
        outcome === 'copied' ? t('share.imageCopied') : t('share.imageDownloadedFallback')
      );
    } catch {
      onNotify(t('share.imageDownloadedFallback'));
    } finally {
      setCopyingImage(false);
    }
  };

  const handleSavePng = async () => {
    if (!sheetRef.current) return;
    setSavingPng(true);
    try {
      await downloadInvoiceAsImage(sheetRef.current, fileStem, 'png');
      onNotify(t('share.pngDownloaded'));
    } finally {
      setSavingPng(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (!sheetRef.current) return;
    setDownloading(true);
    try {
      await downloadInvoicePdf(sheetRef.current, fileStem);
      onNotify(t('toast.pdfDownloaded'));
    } catch {
      window.print();
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
      <div className="bg-[#F4F5F7] w-full max-w-2xl rounded-[28px] shadow-2xl max-h-[94vh] flex flex-col overflow-hidden">
        <div className="no-print px-5 py-4 bg-white border-b border-slate-200 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h2 className="text-base font-bold text-slate-900 truncate">
                  {t('receipt.modalTitle')}
                </h2>
                <p className="text-xs font-mono text-slate-500 tabular-nums truncate">
                  {payment.receiptNumber} · #{invoice.invoiceNumber}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label={t('common.close')}
              className="p-2 rounded-full text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center flex-wrap gap-2">
            {whatsappUrl && (
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#25D366] hover:bg-[#1EBE5D] text-white text-xs font-bold transition-colors whitespace-nowrap"
              >
                <WhatsAppIcon className="w-3.5 h-3.5" />
                {t('receipt.sendWhatsApp')}
              </a>
            )}
            <button
              type="button"
              disabled={copyingImage}
              onClick={() => void handleCopyImage()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#F4F5F7] hover:bg-slate-200 disabled:opacity-60 text-slate-800 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <ImageIcon className="w-3.5 h-3.5" />
              {copyingImage ? t('share.copyingImage') : t('share.copyImage')}
            </button>
            <button
              type="button"
              disabled={savingPng}
              onClick={() => void handleSavePng()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#F4F5F7] hover:bg-slate-200 disabled:opacity-60 text-slate-800 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              {savingPng ? t('share.copyingImage') : t('share.downloadPng')}
            </button>

            <div className="flex-1" />

            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#111216] hover:bg-slate-800 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              {t('details.print')}
            </button>
            <button
              type="button"
              disabled={downloading}
              onClick={() => void handleDownloadPdf()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              {downloading ? t('details.exporting') : t('details.downloadPdf')}
            </button>
          </div>
        </div>

        {/* Crisp White Paper Receipt Sheet */}
        <div className="overflow-y-auto flex-1 p-4 sm:p-6">
          <div ref={sheetRef} className="print-only-sheet max-w-[600px] mx-auto">
            <div className="invoice-paper-sheet bg-white text-slate-900 border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
              <div className="h-2 bg-[#1677FF]" />
              <div className="p-6 sm:p-8 space-y-6 text-sm">
                {/* Business & Receipt Meta Header */}
                <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-5">
                  <div>
                    <h3 className="text-lg sm:text-xl font-bold text-slate-900">
                      {profile?.name || invoice.profileName}
                    </h3>
                    {profile?.address && (
                      <p className="text-xs text-slate-500 mt-1 max-w-xs">{profile.address}</p>
                    )}
                    <div className="text-xs text-slate-500 mt-1 flex flex-wrap gap-x-3">
                      {profile?.phoneNumber && (
                        <span className="font-mono">{profile.phoneNumber}</span>
                      )}
                      {profile?.email && <span>{profile.email}</span>}
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <p className="text-xs font-bold tracking-widest text-[#1677FF] uppercase">
                      {tEn('receipt.title')}
                    </p>
                    <p className="font-mono font-bold text-slate-900 text-sm sm:text-base tabular-nums mt-0.5">
                      {payment.receiptNumber}
                    </p>
                    <p className="text-xs text-slate-500 mt-1 tabular-nums">
                      {tEn('receipt.date')}: {formatDisplayDate(payment.paymentDate)}
                    </p>
                  </div>
                </div>

                {/* Hero Amount Received Callout */}
                <div className="rounded-2xl bg-[#F4F5F7] p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <p className="text-xs font-semibold text-slate-500">
                      {tEn('receipt.amountReceived')}
                    </p>
                    <p className="text-2xl sm:text-3xl font-extrabold font-mono text-slate-900 tabular-nums mt-0.5">
                      {formatMoney(payment.amount, invoice.currency)}
                    </p>
                  </div>
                  <div className="text-right">
                    <span
                      className={`inline-block px-3 py-1 rounded-full text-xs font-bold ${
                        isSettled
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {isSettled ? tEn('receipt.fullyPaidBadge') : tEn('receipt.partialBadge')}
                    </span>
                  </div>
                </div>

                {/* Payment Details Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs sm:text-sm">
                  <div className="space-y-1">
                    <p className="text-xs font-semibold text-slate-400">
                      {tEn('receipt.receivedFrom')}
                    </p>
                    <p className="font-bold text-slate-900">
                      {client?.name || invoice.clientName}
                    </p>
                    {client?.phoneNumber && (
                      <p className="text-xs font-mono text-slate-600">{client.phoneNumber}</p>
                    )}
                    {client?.address && (
                      <p className="text-xs text-slate-500">{client.address}</p>
                    )}
                  </div>

                  <div className="space-y-2">
                    <div className="flex justify-between gap-3">
                      <span className="text-slate-500 text-xs">{tEn('receipt.forInvoice')}</span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {invoice.invoiceNumber}
                      </span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-slate-500 text-xs">{tEn('receipt.method')}</span>
                      <span className="font-semibold text-slate-900">{slipMethodLabel}</span>
                    </div>
                    {payment.reference && (
                      <div className="flex justify-between gap-3">
                        <span className="text-slate-500 text-xs">{tEn('receipt.reference')}</span>
                        <span className="font-mono text-slate-800">{payment.reference}</span>
                      </div>
                    )}
                    {payment.note && (
                      <div className="flex justify-between gap-3">
                        <span className="text-slate-500 text-xs">{tEn('sheet.notes')}</span>
                        <span className="text-slate-700 text-right">{payment.note}</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Invoice Running Balance Breakdown */}
                <div className="border-t border-b border-slate-200 py-4 grid grid-cols-3 gap-3 text-center">
                  <div>
                    <p className="text-[11px] font-medium text-slate-500">
                      {tEn('receipt.invoiceTotal')}
                    </p>
                    <p className="font-mono font-bold text-slate-900 text-sm sm:text-base tabular-nums mt-0.5">
                      {formatMoney(invoice.totalAmount, invoice.currency)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium text-slate-500">
                      {tEn('receipt.totalPaid')}
                    </p>
                    <p className="font-mono font-bold text-emerald-700 text-sm sm:text-base tabular-nums mt-0.5">
                      {formatMoney(paidTotal, invoice.currency)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium text-slate-500">
                      {tEn('receipt.remainingDue')}
                    </p>
                    <p
                      className={`font-mono font-bold text-sm sm:text-base tabular-nums mt-0.5 ${
                        balanceDue > 0 ? 'text-red-600' : 'text-emerald-700'
                      }`}
                    >
                      {formatMoney(balanceDue, invoice.currency)}
                    </p>
                  </div>
                </div>

                {/* Signatures & Footer */}
                <div className="flex items-end justify-between gap-6 pt-4">
                  <div className="text-xs text-slate-500">
                    {(payment.createdByName || profile?.name) && (
                      <p>
                        {tEn('receipt.receivedBy')}:{' '}
                        <span className="font-semibold text-slate-800">
                          {payment.createdByName || profile?.name}
                        </span>
                      </p>
                    )}
                    <p className="mt-1 text-[11px] text-slate-400">{tEn('receipt.footerNote')}</p>
                  </div>

                  <div className="text-center shrink-0 pt-4">
                    <div className="w-32 border-t border-slate-400 pt-1 text-[11px] font-medium text-slate-600">
                      {tEn('receipt.authorizedSig')}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

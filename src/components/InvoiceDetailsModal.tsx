import React, { useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Image as ImageIcon,
  Pencil,
  Printer,
  Receipt,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import {
  BusinessProfile,
  ClientRecord,
  formatDisplayDate,
  formatMoney,
  getEffectiveInvoiceStatus,
  getInvoiceBalanceDue,
  InvoicePaymentRecord,
  InvoiceRecord,
  InvoiceStatus,
  TemplateId,
} from '../types/invoice';
import { downloadInvoicePdf, InvoiceSheet, TEMPLATE_OPTIONS } from './InvoiceTemplates';
import { useLanguage } from '../lib/i18n';
import { PrettySelect } from './PrettySelect';
import { getPaymentMethodLabel } from './PaymentModals';
import {
  buildPublicInvoiceUrl,
  buildWhatsAppUrl,
  copyInvoiceAsImage,
  copyTextToClipboard,
  downloadInvoiceAsImage,
  renderInvoiceWhatsAppMessage,
  WhatsAppIcon,
} from '../lib/shareUtils';

interface InvoiceDetailsModalProps {
  invoice: InvoiceRecord | null;
  profile?: BusinessProfile;
  client?: ClientRecord;
  whatsappTemplate?: string;
  canManage?: boolean;
  onClose: () => void;
  onEdit: (invoice: InvoiceRecord) => void;
  onStatusChange: (invoiceId: string, status: InvoiceStatus) => Promise<void>;
  onTemplateChange: (invoiceId: string, templateId: TemplateId) => Promise<void>;
  onCollectPayment?: (invoice: InvoiceRecord) => void;
  onViewReceipt?: (invoice: InvoiceRecord, payment: InvoicePaymentRecord) => void;
  onDeletePayment?: (invoiceId: string, paymentId: string) => Promise<void>;
  onNotify: (msg: string) => void;
}

export function InvoiceDetailsModal({
  invoice,
  profile,
  client,
  whatsappTemplate,
  canManage = false,
  onClose,
  onEdit,
  onStatusChange,
  onTemplateChange,
  onCollectPayment,
  onViewReceipt,
  onDeletePayment,
  onNotify,
}: InvoiceDetailsModalProps) {
  const { lang, t } = useLanguage();
  const sheetRef = useRef<HTMLDivElement>(null);
  const [downloading, setDownloading] = useState(false);
  const [copyingImage, setCopyingImage] = useState(false);
  const [savingPng, setSavingPng] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [deletingPaymentId, setDeletingPaymentId] = useState<string | null>(null);

  if (!invoice) return null;

  const shareUrl = buildPublicInvoiceUrl(invoice.shareToken);
  const balanceDue = getInvoiceBalanceDue(invoice);
  const payments = invoice.payments || [];
  const effectiveStatus = getEffectiveInvoiceStatus(invoice);
  const statusLabel =
    effectiveStatus === 'paid'
      ? t('status.paid')
      : effectiveStatus === 'partial'
        ? t('status.partial')
        : effectiveStatus === 'draft'
          ? t('status.draft')
          : t('status.unpaid');
  const statusBadgeClass =
    effectiveStatus === 'paid'
      ? 'bg-[#22C55E] text-white'
      : effectiveStatus === 'partial'
        ? 'bg-[#F59E0B] text-white'
        : effectiveStatus === 'unpaid'
          ? 'bg-[#EF4444] text-white'
          : 'bg-slate-600 text-white';

  const waMessage = renderInvoiceWhatsAppMessage({
    template: whatsappTemplate,
    invoice,
    businessName: profile?.name || invoice.profileName,
    clientName: client?.name || invoice.clientName,
    statusLabel,
    lang,
  });
  const whatsappUrl = buildWhatsAppUrl(client?.phoneNumber, waMessage);

  const handleCopyLink = async () => {
    if (!shareUrl) {
      onNotify(t('share.linkNotReady'));
      return;
    }
    const ok = await copyTextToClipboard(shareUrl);
    if (ok) {
      setLinkCopied(true);
      onNotify(t('share.linkCopied'));
      window.setTimeout(() => setLinkCopied(false), 2000);
    }
  };

  const handleCopyImage = async () => {
    if (!sheetRef.current) return;
    setCopyingImage(true);
    try {
      const outcome = await copyInvoiceAsImage(
        sheetRef.current,
        `${invoice.invoiceNumber}_${invoice.clientName}`
      );
      onNotify(
        outcome === 'copied'
          ? t('share.imageCopied')
          : t('share.imageDownloadedFallback')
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
      await downloadInvoiceAsImage(
        sheetRef.current,
        `${invoice.invoiceNumber}_${invoice.clientName}`,
        'png'
      );
      onNotify(t('share.pngDownloaded'));
    } finally {
      setSavingPng(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (!sheetRef.current) return;
    setDownloading(true);
    try {
      await downloadInvoicePdf(sheetRef.current, `${invoice.invoiceNumber}_${invoice.clientName}`);
      onNotify(t('toast.pdfDownloaded'));
    } catch {
      window.print();
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[55] bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
      <div className="bg-[#F4F5F7] w-full max-w-4xl rounded-[28px] shadow-2xl max-h-[94vh] flex flex-col overflow-hidden">
        <div className="no-print px-5 py-4 bg-white border-b border-slate-200 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 flex-wrap">
              <h2 className="text-base font-bold text-slate-900 font-mono tabular-nums">
                {invoice.invoiceNumber}
              </h2>
              {invoice.createdByName && (
                <span className="text-xs font-medium text-slate-500">
                  {t('details.createdBy', { name: invoice.createdByName })}
                </span>
              )}

              <span
                className={`inline-flex items-center px-3.5 py-1.5 rounded-full text-xs font-bold whitespace-nowrap ${statusBadgeClass}`}
              >
                {statusLabel}
              </span>

              {effectiveStatus === 'draft' && (
                <button
                  type="button"
                  onClick={() => void onStatusChange(invoice.id, 'unpaid')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                >
                  {t('details.finalizeInvoice')}
                </button>
              )}

              <PrettySelect
                value={invoice.templateId}
                onChange={(next) => void onTemplateChange(invoice.id, next as TemplateId)}
                ariaLabel={t('builder.template')}
                showTriggerDot
                triggerClassName="px-3.5 py-1.5 rounded-full bg-[#F4F5F7] hover:bg-slate-200/80 text-xs font-semibold text-slate-700 whitespace-nowrap"
                options={TEMPLATE_OPTIONS.map((tpl) => ({
                  value: tpl.id,
                  label: t(tpl.nameKey),
                }))}
              />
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
            {onCollectPayment && balanceDue > 0 && invoice.status !== 'draft' && (
              <button
                type="button"
                onClick={() => onCollectPayment(invoice)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
              >
                <Wallet className="w-3.5 h-3.5" />
                {t('payments.collectBtn')} ({formatMoney(balanceDue, invoice.currency)})
              </button>
            )}
            {whatsappUrl && (
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#25D366] hover:bg-[#1EBE5D] text-white text-xs font-bold transition-colors whitespace-nowrap"
              >
                <WhatsAppIcon className="w-3.5 h-3.5" />
                {t('whatsapp.label')}
              </a>
            )}
            <button
              type="button"
              disabled={!shareUrl}
              onClick={() => void handleCopyLink()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#F4F5F7] hover:bg-slate-200 disabled:opacity-50 text-slate-800 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              {linkCopied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              {linkCopied ? t('share.linkCopied') : t('share.copyLink')}
            </button>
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
              onClick={() => {
                onClose();
                onEdit(invoice);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#F4F5F7] hover:bg-slate-200 text-slate-800 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <Pencil className="w-3.5 h-3.5" />
              {t('common.edit')}
            </button>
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
              onClick={handleDownloadPdf}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              {downloading ? t('details.exporting') : t('details.downloadPdf')}
            </button>
          </div>
        </div>

        <div className="overflow-y-auto flex-1 p-4 sm:p-8 space-y-5">
          {payments.length > 0 && (
            <div className="no-print max-w-[780px] mx-auto bg-white rounded-2xl border border-slate-200/80 p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-slate-800">
                  {t('payments.slipsTitle', { count: payments.length })}
                </p>
              </div>
              <div className="divide-y divide-slate-100">
                {payments.map((py) => (
                  <div
                    key={py.id}
                    className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 min-w-0">
                      <span className="font-mono font-bold text-slate-900 tabular-nums">
                        {py.receiptNumber}
                      </span>
                      <span className="text-slate-500 tabular-nums">
                        {formatDisplayDate(py.paymentDate)}
                      </span>
                      <span className="text-slate-700 font-medium">
                        {getPaymentMethodLabel(py.method, t)}
                      </span>
                      {py.reference && (
                        <span className="text-slate-400 font-mono truncate max-w-[140px]">
                          {py.reference}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono font-bold text-emerald-700 tabular-nums">
                        {formatMoney(py.amount, invoice.currency)}
                      </span>
                      {onViewReceipt && (
                        <button
                          type="button"
                          onClick={() => onViewReceipt(invoice, py)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-blue-50 hover:bg-blue-100 text-[#1677FF] text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <Receipt className="w-3 h-3" />
                          {t('payments.viewSlip')}
                        </button>
                      )}
                      {canManage && onDeletePayment && (
                        <button
                          type="button"
                          disabled={deletingPaymentId === py.id}
                          onClick={async () => {
                            setDeletingPaymentId(py.id);
                            try {
                              await onDeletePayment(invoice.id, py.id);
                            } finally {
                              setDeletingPaymentId(null);
                            }
                          }}
                          title={t('payments.deletePayment')}
                          aria-label={t('payments.deletePayment')}
                          className="w-6 h-6 rounded-full bg-red-50 hover:bg-red-100 text-red-600 flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="max-w-[780px] mx-auto shadow-sm rounded-2xl">
            <div ref={sheetRef} className="print-only-sheet">
              <InvoiceSheet invoice={invoice} profile={profile} client={client} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}


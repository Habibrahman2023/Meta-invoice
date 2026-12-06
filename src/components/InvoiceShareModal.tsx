import React, { useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Image as ImageIcon,
  X,
} from 'lucide-react';
import {
  BusinessProfile,
  ClientRecord,
  formatMoney,
  InvoiceRecord,
} from '../types/invoice';
import { useLanguage } from '../lib/i18n';
import {
  buildPublicInvoiceUrl,
  buildWhatsAppUrl,
  copyInvoiceAsImage,
  copyTextToClipboard,
  downloadInvoiceAsImage,
  renderInvoiceWhatsAppMessage,
  WhatsAppIcon,
} from '../lib/shareUtils';
import { downloadInvoicePdf, InvoiceSheet } from './InvoiceTemplates';

interface InvoiceShareModalProps {
  invoice: InvoiceRecord | null;
  profile?: BusinessProfile;
  client?: ClientRecord;
  whatsappTemplate?: string;
  onClose: () => void;
  onViewDetails: (invoice: InvoiceRecord) => void;
  onNotify: (msg: string) => void;
}

export function InvoiceShareModal({
  invoice,
  profile,
  client,
  whatsappTemplate,
  onClose,
  onViewDetails,
  onNotify,
}: InvoiceShareModalProps) {
  const { lang, t } = useLanguage();
  const sheetRef = useRef<HTMLDivElement>(null);
  const [linkCopied, setLinkCopied] = useState(false);
  const [copyingImage, setCopyingImage] = useState(false);
  const [savingPng, setSavingPng] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  if (!invoice) return null;

  const shareUrl = buildPublicInvoiceUrl(invoice.shareToken);
  const statusLabel =
    invoice.status === 'paid'
      ? t('status.paid')
      : invoice.status === 'draft'
        ? t('status.draft')
        : t('status.unpaid');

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
      window.setTimeout(() => setLinkCopied(false), 2200);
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
    setDownloadingPdf(true);
    try {
      await downloadInvoicePdf(sheetRef.current, `${invoice.invoiceNumber}_${invoice.clientName}`);
      onNotify(t('toast.pdfDownloaded'));
    } finally {
      setDownloadingPdf(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
      <div className="bg-white w-full max-w-2xl rounded-[28px] shadow-2xl border border-slate-200 overflow-hidden max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="px-6 py-5 border-b border-slate-200 flex items-start justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0 mt-0.5">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-slate-900">{t('share.modalTitle')}</h2>
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                {t('share.modalSubtitle')}
              </p>
              <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 text-xs text-slate-600 mt-2">
                <span className="font-mono font-bold text-slate-900 tabular-nums">
                  {invoice.invoiceNumber}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-medium truncate max-w-[180px]">
                  {client?.name || invoice.clientName}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono font-bold text-[#1677FF] tabular-nums">
                  {formatMoney(invoice.totalAmount, invoice.currency)}
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="p-2 rounded-full text-slate-400 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Share Controls */}
        <div className="p-6 space-y-5 overflow-y-auto flex-1">
          {/* Online Share Link */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-600">
              {t('share.onlineLinkLabel')}
            </label>
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <div className="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl bg-[#F4F5F7] border border-slate-200/80 text-xs font-mono text-slate-700 truncate select-all">
                {shareUrl || t('share.linkNotReady')}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={!shareUrl}
                  onClick={() => void handleCopyLink()}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] disabled:opacity-50 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                >
                  {linkCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {linkCopied ? t('share.linkCopied') : t('share.copyLink')}
                </button>
                {shareUrl && (
                  <a
                    href={shareUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-full bg-[#F4F5F7] hover:bg-slate-200 text-slate-800 text-xs font-semibold transition-colors whitespace-nowrap"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    {t('share.openOnline')}
                  </a>
                )}
              </div>
            </div>
          </div>

          {/* Primary Share Actions */}
          <div className="flex flex-wrap items-center gap-2.5">
            {whatsappUrl && (
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-[#25D366] hover:bg-[#1EBE5D] text-white text-xs font-bold transition-colors whitespace-nowrap shadow-xs"
              >
                <WhatsAppIcon className="w-4 h-4" />
                {t('whatsapp.sendInvoice')}
              </a>
            )}

            <button
              type="button"
              disabled={copyingImage}
              onClick={() => void handleCopyImage()}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-[#111216] hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <ImageIcon className="w-3.5 h-3.5" />
              {copyingImage ? t('share.copyingImage') : t('share.copyImage')}
            </button>

            <button
              type="button"
              disabled={savingPng}
              onClick={() => void handleSavePng()}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-[#F4F5F7] hover:bg-slate-200 disabled:opacity-60 text-slate-800 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              {savingPng ? t('share.copyingImage') : t('share.downloadPng')}
            </button>

            <button
              type="button"
              disabled={downloadingPdf}
              onClick={() => void handleDownloadPdf()}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-[#F4F5F7] hover:bg-slate-200 disabled:opacity-60 text-slate-800 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-[#1677FF]" />
              {downloadingPdf ? t('details.exporting') : t('details.downloadPdf')}
            </button>
          </div>

          {/* Crisp White Paper Preview (also serves as exact capture target for PNG/JPG/PDF) */}
          <div className="rounded-2xl bg-[#F4F5F7] p-3 sm:p-4 border border-slate-200/80 overflow-x-auto">
            <div className="min-w-[600px] max-w-[780px] mx-auto">
              <div ref={sheetRef}>
                <InvoiceSheet invoice={invoice} profile={profile} client={client} />
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-100 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              const target = invoice;
              onClose();
              onViewDetails(target);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#F4F5F7] hover:bg-slate-200 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <Eye className="w-3.5 h-3.5" />
            {t('share.viewDetails')}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-full bg-[#111216] hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            {t('common.close')}
          </button>
        </div>
      </div>
    </div>
  );
}

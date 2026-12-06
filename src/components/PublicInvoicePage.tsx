import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, Download, FileText, Printer } from 'lucide-react';
import { BusinessProfile, ClientRecord, PublicInvoicePayload } from '../types/invoice';
import { ApiClient } from '../lib/dataService';
import { LanguageSwitcher, ThemeToggleButton, useLanguage } from '../lib/i18n';
import { buildWhatsAppUrl, WhatsAppIcon } from '../lib/shareUtils';
import { downloadInvoicePdf, InvoiceSheet } from './InvoiceTemplates';

export function PublicInvoicePage({ shareToken }: { shareToken: string }) {
  const { lang, t } = useLanguage();
  const sheetRef = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [payload, setPayload] = useState<PublicInvoicePayload | null>(null);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    new ApiClient(null)
      .getPublicInvoice(shareToken)
      .then((data) => {
        if (!active) return;
        setPayload(data);
        if (data?.invoice?.invoiceNumber) {
          document.title = `${data.invoice.invoiceNumber} — ${data.profile?.name || data.invoice.profileName}`;
        }
      })
      .catch((err: any) => {
        if (!active) return;
        setError(err?.message || 'Invoice not found.');
        setPayload(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [shareToken]);

  const handleDownloadPdf = async () => {
    if (!sheetRef.current || !payload) return;
    setDownloading(true);
    try {
      await downloadInvoicePdf(
        sheetRef.current,
        `${payload.invoice.invoiceNumber}_${payload.invoice.clientName}`
      );
    } catch {
      window.print();
    } finally {
      setDownloading(false);
    }
  };

  const profileForSheet: BusinessProfile | undefined = payload?.profile
    ? {
        id: payload.invoice.profileId,
        name: payload.profile.name,
        address: payload.profile.address,
        phoneNumber: payload.profile.phoneNumber,
        email: payload.profile.email,
        taxId: payload.profile.taxId,
        paymentNotes: payload.profile.paymentNotes,
        createdAt: payload.invoice.createdAt,
      }
    : undefined;

  const clientForSheet: ClientRecord | undefined = payload?.client
    ? {
        id: payload.invoice.clientId,
        name: payload.client.name,
        address: payload.client.address,
        phoneNumber: payload.client.phoneNumber,
        email: payload.client.email,
        notes: '',
        createdAt: payload.invoice.createdAt,
      }
    : undefined;

  const businessPhone = payload?.profile?.phoneNumber || '';
  const contactText = payload
    ? lang === 'bn'
      ? `আসসালামু আলাইকুম, ইনভয়েস #${payload.invoice.invoiceNumber} সম্পর্কে জানতে চাই।`
      : `Hello, I have a question regarding invoice #${payload.invoice.invoiceNumber}.`
    : '';
  const businessWhatsappUrl = businessPhone ? buildWhatsAppUrl(businessPhone, contactText) : '';

  return (
    <div className="min-h-screen bg-[#F4F5F7] text-slate-900 flex flex-col">
      {/* Sticky Action Bar */}
      <header className="no-print sticky top-0 z-30 bg-white border-b border-slate-200 px-4 sm:px-6 py-3.5">
        <div className="max-w-4xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#1677FF] text-white flex items-center justify-center shrink-0">
              <FileText className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-slate-900 truncate">
                {payload?.profile?.name || payload?.invoice?.profileName || t('publicInvoice.onlineInvoice')}
              </p>
              {payload?.invoice?.invoiceNumber && (
                <p className="text-xs font-mono text-slate-500 tabular-nums">
                  {payload.invoice.invoiceNumber}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <LanguageSwitcher />
            <ThemeToggleButton compact />

            {payload && (
              <>
                {businessWhatsappUrl && (
                  <a
                    href={businessWhatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#25D366] hover:bg-[#1EBE5D] text-white text-xs font-bold transition-colors whitespace-nowrap"
                  >
                    <WhatsAppIcon className="w-3.5 h-3.5" />
                    {t('publicInvoice.contactWhatsapp')}
                  </a>
                )}

                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#111216] hover:bg-slate-800 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5" />
                  {t('publicInvoice.print')}
                </button>

                <button
                  type="button"
                  disabled={downloading}
                  onClick={() => void handleDownloadPdf()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  {downloading ? t('publicInvoice.exporting') : t('publicInvoice.downloadPdf')}
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <div className="flex-1 px-3 sm:px-6 py-6 sm:py-10">
        {loading ? (
          <div className="max-w-[780px] mx-auto bg-white rounded-2xl border border-slate-200 p-8 sm:p-10 space-y-6 animate-pulse">
            <div className="flex justify-between gap-6">
              <div className="space-y-2.5 w-1/2">
                <div className="h-6 bg-slate-200 rounded-lg w-2/3" />
                <div className="h-3.5 bg-slate-100 rounded-lg w-full" />
                <div className="h-3.5 bg-slate-100 rounded-lg w-1/2" />
              </div>
              <div className="w-20 h-20 bg-slate-200 rounded-xl" />
            </div>
            <div className="h-24 bg-slate-100 rounded-2xl" />
            <div className="space-y-3">
              <div className="h-10 bg-slate-100 rounded-xl" />
              <div className="h-10 bg-slate-100 rounded-xl" />
              <div className="h-10 bg-slate-100 rounded-xl" />
            </div>
            <p className="text-center text-xs text-slate-500 pt-2">{t('publicInvoice.loading')}</p>
          </div>
        ) : error || !payload ? (
          <div className="max-w-md mx-auto mt-10 bg-white rounded-3xl border border-slate-200 p-8 text-center space-y-3 shadow-xs">
            <div className="w-12 h-12 rounded-2xl bg-red-50 text-red-600 flex items-center justify-center mx-auto">
              <AlertCircle className="w-6 h-6" />
            </div>
            <h1 className="text-lg font-bold text-slate-900">
              {t('publicInvoice.notFoundTitle')}
            </h1>
            <p className="text-sm text-slate-500 leading-relaxed">
              {t('publicInvoice.notFoundDesc')}
            </p>
          </div>
        ) : (
          <div className="max-w-[780px] mx-auto space-y-5">
            <div className="shadow-sm rounded-2xl">
              <div ref={sheetRef} className="print-only-sheet">
                <InvoiceSheet
                  invoice={payload.invoice}
                  profile={profileForSheet}
                  client={clientForSheet}
                />
              </div>
            </div>

            <p className="no-print text-center text-xs text-slate-500">
              {t('publicInvoice.footerNote')}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

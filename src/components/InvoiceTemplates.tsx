import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  BusinessProfile,
  ClientRecord,
  formatDisplayDate,
  formatMoney,
  getEffectiveInvoiceStatus,
  getInvoiceBalanceDue,
  getInvoicePaidAmount,
  InvoiceRecord,
  TemplateId,
} from '../types/invoice';
import { tEn, TranslationKey } from '../lib/i18n';
import { buildPublicInvoiceUrl } from '../lib/shareUtils';
import { getPaymentMethodLabel } from './PaymentModals';

const qrDataUrlCache = new Map<string, string>();

function InvoiceHeaderQr({
  shareToken,
  compact,
  darkHeader = false,
}: {
  shareToken?: string;
  compact?: boolean;
  darkHeader?: boolean;
}) {
  const targetUrl = shareToken
    ? buildPublicInvoiceUrl(shareToken)
    : compact && typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : '';

  const [dataUrl, setDataUrl] = useState<string>(() =>
    targetUrl ? qrDataUrlCache.get(targetUrl) || '' : ''
  );

  useEffect(() => {
    if (!targetUrl) {
      setDataUrl('');
      return;
    }
    const cached = qrDataUrlCache.get(targetUrl);
    if (cached) {
      setDataUrl(cached);
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(targetUrl, {
      width: compact ? 112 : 168,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#0F172A',
        light: '#FFFFFF',
      },
    })
      .then((url) => {
        qrDataUrlCache.set(targetUrl, url);
        if (!cancelled) setDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [targetUrl, compact]);

  if (!targetUrl || !dataUrl) return null;

  const boxSize = compact ? 'w-12 h-12' : 'w-[74px] h-[74px]';

  return (
    <div className="flex flex-col items-center shrink-0">
      <div
        className={`rounded-xl bg-white p-1.5 ${
          darkHeader ? 'shadow-sm' : 'border border-slate-200'
        }`}
      >
        <img
          src={dataUrl}
          alt={tEn('share.qrScanLabel')}
          className={`${boxSize} block`}
          style={{ imageRendering: 'pixelated' }}
        />
      </div>
      {!compact && (
        <span
          className={`mt-1 text-[9px] font-semibold tracking-tight whitespace-nowrap ${
            darkHeader ? 'text-slate-300' : 'text-slate-500'
          }`}
        >
          {tEn('share.qrScanLabel')}
        </span>
      )}
    </div>
  );
}

export const TEMPLATE_OPTIONS: {
  id: TemplateId;
  nameKey: TranslationKey;
  subtitleKey: TranslationKey;
  accent: string;
}[] = [
  {
    id: 'classic',
    nameKey: 'templates.classicName',
    subtitleKey: 'templates.classicDesc',
    accent: '#1677FF',
  },
  {
    id: 'modern',
    nameKey: 'templates.modernName',
    subtitleKey: 'templates.modernDesc',
    accent: '#0F172A',
  },
  {
    id: 'executive',
    nameKey: 'templates.executiveName',
    subtitleKey: 'templates.executiveDesc',
    accent: '#111827',
  },
];

export async function downloadInvoicePdf(element: HTMLElement, fileName: string) {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await document.fonts.ready.catch(() => {});
  }
  const [{ toPng }, { jsPDF }] = await Promise.all([
    import('html-to-image'),
    import('jspdf'),
  ]);
  const target = (element.querySelector('.invoice-paper-sheet') as HTMLElement | null) || element;
  const width = Math.round(target.clientWidth || target.offsetWidth || target.scrollWidth);
  const height = Math.round(target.clientHeight || target.offsetHeight || target.scrollHeight);
  const dataUrl = await toPng(target, {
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
  });
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const imgProps = pdf.getImageProperties(dataUrl);
  const ratio = Math.min(pageWidth / imgProps.width, pageHeight / imgProps.height);
  const renderWidth = imgProps.width * ratio;
  const renderHeight = imgProps.height * ratio;
  const offsetX = (pageWidth - renderWidth) / 2;
  pdf.addImage(dataUrl, 'PNG', offsetX, 0, renderWidth, renderHeight);
  pdf.save(`${fileName.replace(/[^a-zA-Z0-9_\-]/g, '_')}.pdf`);
}

interface InvoiceSheetProps {
  invoice: InvoiceRecord;
  profile?: BusinessProfile;
  client?: ClientRecord;
  templateOverride?: TemplateId;
  compact?: boolean;
}

export function InvoiceSheet({
  invoice,
  profile,
  client,
  templateOverride,
  compact = false,
}: InvoiceSheetProps) {
  const tpl = templateOverride || invoice.templateId || 'classic';
  const docLabel = invoice.docType === 'estimate' ? tEn('sheet.estimate') : tEn('sheet.invoice');
  const effectiveStatus = getEffectiveInvoiceStatus(invoice);
  const statusText =
    effectiveStatus === 'paid'
      ? tEn('status.paid')
      : effectiveStatus === 'partial'
        ? tEn('status.partial')
        : effectiveStatus === 'draft'
          ? tEn('status.draft')
          : tEn('status.unpaid');
  const statusColor =
    effectiveStatus === 'paid'
      ? 'text-emerald-700'
      : effectiveStatus === 'partial'
        ? 'text-amber-700'
        : effectiveStatus === 'draft'
          ? 'text-slate-600'
          : 'text-red-600';

  const paidAmount = getInvoicePaidAmount(invoice);
  const balanceDue = getInvoiceBalanceDue(invoice);
  const paymentsList = invoice.payments || [];
  const showPaymentBreakdown =
    effectiveStatus !== 'draft' &&
    (paidAmount > 0 || effectiveStatus === 'partial' || paymentsList.length > 0);

  if (tpl === 'executive') {
    return (
      <div
        className={`invoice-paper-sheet bg-white text-slate-900 border border-slate-200 rounded-2xl overflow-hidden ${
          compact ? 'text-[11px]' : 'text-sm'
        }`}
      >
        <div className={`bg-[#0B0D12] text-white ${compact ? 'p-5' : 'p-8 sm:p-10'}`}>
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-xs font-semibold tracking-widest text-blue-400 uppercase mb-1">
                {docLabel}
              </p>
              <h2 className={`${compact ? 'text-lg' : 'text-2xl'} font-bold font-display`}>
                {profile?.name || invoice.profileName}
              </h2>
              {profile?.address && (
                <p className="text-slate-400 mt-1 max-w-xs leading-relaxed">{profile.address}</p>
              )}
              <div className="text-slate-400 mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
                {profile?.phoneNumber && <span className="font-mono">{profile.phoneNumber}</span>}
                {profile?.email && <span>{profile.email}</span>}
                {profile?.taxId && (
                  <span>
                    {tEn('sheet.taxId')}: {profile.taxId}
                  </span>
                )}
              </div>
            </div>
            <div className="flex items-start gap-3.5 shrink-0">
              <div className="text-right">
                <p className="font-mono font-semibold text-base sm:text-lg tabular-nums">
                  {invoice.invoiceNumber}
                </p>
                <p className="text-xs text-slate-400 mt-1">
                  {tEn('sheet.issued')}:{' '}
                  <span className="text-slate-200">{formatDisplayDate(invoice.issueDate)}</span>
                </p>
                <p className="text-xs text-slate-400 mt-0.5">
                  {tEn('sheet.due')}:{' '}
                  <span className="text-slate-200">{formatDisplayDate(invoice.dueDate)}</span>
                </p>
                <p className="mt-2 text-xs font-bold tracking-wider text-blue-300">{statusText}</p>
              </div>
              <InvoiceHeaderQr shareToken={invoice.shareToken} compact={compact} darkHeader />
            </div>
          </div>
        </div>

        <div className={compact ? 'p-5 space-y-4' : 'p-8 sm:p-10 space-y-7'}>
          <div className="flex items-start justify-between gap-6 border-b border-slate-200 pb-5">
            <div>
              <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">
                {tEn('sheet.billedTo')}
              </p>
              <p className="font-bold text-slate-900 text-base">
                {client?.name || invoice.clientName}
              </p>
              {client?.address && <p className="text-slate-600 mt-0.5">{client.address}</p>}
              <div className="text-slate-500 text-xs mt-1 space-x-3">
                {client?.phoneNumber && <span className="font-mono">{client.phoneNumber}</span>}
                {client?.email && <span>{client.email}</span>}
              </div>
            </div>
            <div className="text-right">
              <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">
                {tEn('sheet.amountDue')}
              </p>
              <p
                className={`${
                  compact ? 'text-xl' : 'text-3xl'
                } font-extrabold text-slate-900 tabular-nums`}
              >
                {formatMoney(
                  showPaymentBreakdown ? balanceDue : invoice.totalAmount,
                  invoice.currency
                )}
              </p>
              {showPaymentBreakdown && balanceDue > 0 && (
                <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                  {tEn('sheet.total')}: {formatMoney(invoice.totalAmount, invoice.currency)}
                </p>
              )}
            </div>
          </div>

          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b-2 border-slate-900 text-left text-xs font-bold text-slate-700">
                <th className="py-2.5 pr-3">{tEn('sheet.description')}</th>
                <th className="py-2.5 px-2 text-right">{tEn('sheet.qty')}</th>
                <th className="py-2.5 px-2 text-right">{tEn('sheet.rate')}</th>
                <th className="py-2.5 pl-2 text-right">{tEn('sheet.amount')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {invoice.lineItems.map((item, idx) => (
                <tr key={item.id || idx}>
                  <td className="py-3 pr-3">
                    <p className="font-semibold text-slate-900">{item.name}</p>
                    {item.description && (
                      <p className="text-xs text-slate-500 mt-0.5">{item.description}</p>
                    )}
                  </td>
                  <td className="py-3 px-2 text-right font-mono tabular-nums text-slate-700">
                    {item.quantity}
                  </td>
                  <td className="py-3 px-2 text-right font-mono tabular-nums text-slate-700">
                    {formatMoney(item.unitPrice, invoice.currency)}
                  </td>
                  <td className="py-3 pl-2 text-right font-mono font-semibold tabular-nums text-slate-900">
                    {formatMoney(item.lineTotal, invoice.currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="flex justify-end">
            <div className="w-full max-w-xs space-y-2 text-xs sm:text-sm">
              <div className="flex justify-between text-slate-600">
                <span>{tEn('sheet.subtotal')}</span>
                <span className="font-mono tabular-nums">
                  {formatMoney(invoice.subtotal, invoice.currency)}
                </span>
              </div>
              {invoice.taxRate > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>{tEn('sheet.taxLabel', { rate: invoice.taxRate })}</span>
                  <span className="font-mono tabular-nums">
                    {formatMoney(invoice.taxAmount, invoice.currency)}
                  </span>
                </div>
              )}
              {invoice.discountAmount > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <span>{tEn('sheet.discount')}</span>
                  <span className="font-mono tabular-nums">
                    -{formatMoney(invoice.discountAmount, invoice.currency)}
                  </span>
                </div>
              )}
              <div className="pt-2.5 border-t-2 border-slate-900 flex justify-between font-bold text-slate-900 text-base">
                <span>{tEn('sheet.grandTotal')}</span>
                <span className="font-mono tabular-nums">
                  {formatMoney(invoice.totalAmount, invoice.currency)}
                </span>
              </div>
              {showPaymentBreakdown && (
                <div className="flex justify-between text-emerald-700 font-semibold">
                  <span>{tEn('sheet.paid')}</span>
                  <span className="font-mono tabular-nums">
                    -{formatMoney(paidAmount, invoice.currency)}
                  </span>
                </div>
              )}
              {effectiveStatus !== 'draft' && (
                <div className="pt-2 border-t border-slate-200 flex justify-between font-bold text-slate-900">
                  <span>{tEn('sheet.totalDue')}</span>
                  <span
                    className={`font-mono tabular-nums ${
                      balanceDue > 0 ? 'text-red-600' : 'text-emerald-700'
                    }`}
                  >
                    {formatMoney(balanceDue, invoice.currency)}
                  </span>
                </div>
              )}
            </div>
          </div>

          {paymentsList.length > 0 && (
            <div className="pt-4 border-t border-slate-200 space-y-2">
              <p className="text-xs font-bold text-slate-800">{tEn('sheet.paymentHistory')}</p>
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b border-slate-200">
                    <th className="py-1.5 pr-2">{tEn('receipt.date')}</th>
                    <th className="py-1.5 px-2">{tEn('receipt.receiptNo')}</th>
                    <th className="py-1.5 px-2">{tEn('receipt.method')}</th>
                    <th className="py-1.5 pl-2 text-right">{tEn('sheet.amount')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paymentsList.map((py) => (
                    <tr key={py.id}>
                      <td className="py-1.5 pr-2 text-slate-600 tabular-nums">
                        {formatDisplayDate(py.paymentDate)}
                      </td>
                      <td className="py-1.5 px-2 font-mono text-slate-800 tabular-nums">
                        {py.receiptNumber}
                      </td>
                      <td className="py-1.5 px-2 text-slate-700">
                        {getPaymentMethodLabel(py.method, tEn)}
                        {py.reference ? ` (${py.reference})` : ''}
                      </td>
                      <td className="py-1.5 pl-2 text-right font-mono font-semibold text-emerald-700 tabular-nums">
                        {formatMoney(py.amount, invoice.currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {(invoice.notes || profile?.paymentNotes) && (
            <div className="pt-5 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs text-slate-600">
              {profile?.paymentNotes && (
                <div>
                  <p className="font-bold text-slate-800 mb-1">{tEn('sheet.paymentDetails')}</p>
                  <p className="whitespace-pre-line">{profile.paymentNotes}</p>
                </div>
              )}
              {invoice.notes && (
                <div>
                  <p className="font-bold text-slate-800 mb-1">{tEn('sheet.notes')}</p>
                  <p className="whitespace-pre-line">{invoice.notes}</p>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (tpl === 'modern') {
    return (
      <div
        className={`invoice-paper-sheet bg-white text-slate-900 border border-slate-200 rounded-2xl ${
          compact ? 'p-5 text-[11px] space-y-4' : 'p-8 sm:p-11 text-sm space-y-8'
        }`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-6">
          <div>
            <h2
              className={`${
                compact ? 'text-lg' : 'text-2xl'
              } font-bold tracking-tight text-slate-900`}
            >
              {profile?.name || invoice.profileName}
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              {[profile?.address, profile?.phoneNumber, profile?.email]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
          <div className="flex items-start gap-3.5 shrink-0">
            <div className="text-right">
              <p className="text-xs tracking-[0.2em] font-semibold text-slate-400 uppercase">
                {docLabel}
              </p>
              <p className="font-mono font-bold text-slate-900 text-base tabular-nums mt-0.5">
                {invoice.invoiceNumber}
              </p>
            </div>
            <InvoiceHeaderQr shareToken={invoice.shareToken} compact={compact} />
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
          <div className="col-span-2">
            <p className="text-slate-400 font-medium mb-1">{tEn('sheet.invoiceTo')}</p>
            <p className="font-bold text-slate-900 text-sm">
              {client?.name || invoice.clientName}
            </p>
            {client?.address && <p className="text-slate-600 mt-0.5">{client.address}</p>}
            {client?.phoneNumber && (
              <p className="text-slate-500 font-mono mt-0.5">{client.phoneNumber}</p>
            )}
          </div>
          <div>
            <p className="text-slate-400 font-medium mb-1">{tEn('sheet.issueDate')}</p>
            <p className="font-semibold text-slate-800">{formatDisplayDate(invoice.issueDate)}</p>
            <p className="text-slate-400 font-medium mt-3 mb-1">{tEn('sheet.dueDate')}</p>
            <p className="font-semibold text-slate-800">{formatDisplayDate(invoice.dueDate)}</p>
          </div>
          <div className="sm:text-right">
            <p className="text-slate-400 font-medium mb-1">{tEn('sheet.status')}</p>
            <p className={`font-bold ${statusColor}`}>{statusText}</p>
            <p className="text-slate-400 font-medium mt-3 mb-1">{tEn('sheet.currency')}</p>
            <p className="font-mono font-semibold text-slate-800">{invoice.currency}</p>
          </div>
        </div>

        <table className="w-full border-collapse">
          <thead>
            <tr className="border-y border-slate-200 text-left text-xs font-semibold text-slate-500">
              <th className="py-3 pr-3">{tEn('sheet.item')}</th>
              <th className="py-3 px-2 text-right">{tEn('sheet.qty')}</th>
              <th className="py-3 px-2 text-right">{tEn('sheet.unitPrice')}</th>
              <th className="py-3 pl-2 text-right">{tEn('sheet.total')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {invoice.lineItems.map((item, idx) => (
              <tr key={item.id || idx}>
                <td className="py-3.5 pr-3">
                  <p className="font-medium text-slate-900">{item.name}</p>
                  {item.description && <p className="text-xs text-slate-500">{item.description}</p>}
                </td>
                <td className="py-3.5 px-2 text-right font-mono tabular-nums text-slate-600">
                  {item.quantity}
                </td>
                <td className="py-3.5 px-2 text-right font-mono tabular-nums text-slate-600">
                  {formatMoney(item.unitPrice, invoice.currency)}
                </td>
                <td className="py-3.5 pl-2 text-right font-mono font-semibold tabular-nums text-slate-900">
                  {formatMoney(item.lineTotal, invoice.currency)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="flex flex-col sm:flex-row items-start justify-between gap-6 pt-2">
          <div className="text-xs text-slate-500 max-w-sm space-y-2">
            {profile?.paymentNotes && (
              <div>
                <span className="font-semibold text-slate-700">
                  {tEn('sheet.paymentDetails')}:{' '}
                </span>
                <span>{profile.paymentNotes}</span>
              </div>
            )}
            {invoice.notes && (
              <div>
                <span className="font-semibold text-slate-700">{tEn('sheet.notes')}: </span>
                <span>{invoice.notes}</span>
              </div>
            )}
          </div>
          <div className="w-full sm:w-64 space-y-2 text-xs sm:text-sm">
            <div className="flex justify-between text-slate-500">
              <span>{tEn('sheet.subtotal')}</span>
              <span className="font-mono tabular-nums text-slate-800">
                {formatMoney(invoice.subtotal, invoice.currency)}
              </span>
            </div>
            {invoice.taxRate > 0 && (
              <div className="flex justify-between text-slate-500">
                <span>{tEn('sheet.taxLabel', { rate: invoice.taxRate })}</span>
                <span className="font-mono tabular-nums text-slate-800">
                  {formatMoney(invoice.taxAmount, invoice.currency)}
                </span>
              </div>
            )}
            {invoice.discountAmount > 0 && (
              <div className="flex justify-between text-emerald-700">
                <span>{tEn('sheet.discount')}</span>
                <span className="font-mono tabular-nums">
                  -{formatMoney(invoice.discountAmount, invoice.currency)}
                </span>
              </div>
            )}
            <div className="pt-3 border-t border-slate-900 flex justify-between font-bold text-slate-900 text-base">
              <span>{tEn('sheet.grandTotal')}</span>
              <span className="font-mono tabular-nums">
                {formatMoney(invoice.totalAmount, invoice.currency)}
              </span>
            </div>
            {showPaymentBreakdown && (
              <div className="flex justify-between text-emerald-700 font-semibold">
                <span>{tEn('sheet.paid')}</span>
                <span className="font-mono tabular-nums">
                  -{formatMoney(paidAmount, invoice.currency)}
                </span>
              </div>
            )}
            {effectiveStatus !== 'draft' && (
              <div className="pt-2 border-t border-slate-200 flex justify-between font-bold text-slate-900">
                <span>{tEn('sheet.totalDue')}</span>
                <span
                  className={`font-mono tabular-nums ${
                    balanceDue > 0 ? 'text-red-600' : 'text-emerald-700'
                  }`}
                >
                  {formatMoney(balanceDue, invoice.currency)}
                </span>
              </div>
            )}
          </div>
        </div>

        {paymentsList.length > 0 && (
          <div className="pt-4 border-t border-slate-200 space-y-2">
            <p className="text-xs font-bold text-slate-800">{tEn('sheet.paymentHistory')}</p>
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b border-slate-200">
                  <th className="py-1.5 pr-2">{tEn('receipt.date')}</th>
                  <th className="py-1.5 px-2">{tEn('receipt.receiptNo')}</th>
                  <th className="py-1.5 px-2">{tEn('receipt.method')}</th>
                  <th className="py-1.5 pl-2 text-right">{tEn('sheet.amount')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paymentsList.map((py) => (
                  <tr key={py.id}>
                    <td className="py-1.5 pr-2 text-slate-600 tabular-nums">
                      {formatDisplayDate(py.paymentDate)}
                    </td>
                    <td className="py-1.5 px-2 font-mono text-slate-800 tabular-nums">
                      {py.receiptNumber}
                    </td>
                    <td className="py-1.5 px-2 text-slate-700">
                      {getPaymentMethodLabel(py.method, tEn)}
                      {py.reference ? ` (${py.reference})` : ''}
                    </td>
                    <td className="py-1.5 pl-2 text-right font-mono font-semibold text-emerald-700 tabular-nums">
                      {formatMoney(py.amount, invoice.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );
  }

  // Default: Classic Corporate
  return (
    <div
      className={`invoice-paper-sheet bg-white text-slate-900 border border-slate-200 rounded-2xl overflow-hidden ${
        compact ? 'text-[11px]' : 'text-sm'
      }`}
    >
      <div className="h-2 bg-[#1677FF]" />
      <div className={compact ? 'p-5 space-y-4' : 'p-8 sm:p-10 space-y-7'}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className={`${compact ? 'text-lg' : 'text-2xl'} font-bold text-slate-900`}>
              {profile?.name || invoice.profileName}
            </h2>
            {profile?.address && (
              <p className="text-xs text-slate-500 mt-1 max-w-xs">{profile.address}</p>
            )}
            <div className="text-xs text-slate-500 mt-1 flex flex-wrap gap-x-3">
              {profile?.phoneNumber && <span className="font-mono">{profile.phoneNumber}</span>}
              {profile?.email && <span>{profile.email}</span>}
              {profile?.taxId && (
                <span>
                  {tEn('sheet.taxId')}: {profile.taxId}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-start gap-3.5 shrink-0">
            <div className="text-right">
              <span className="text-xs font-bold tracking-widest text-[#1677FF] uppercase">
                {docLabel}
              </span>
              <p className="font-mono font-bold text-slate-900 text-lg tabular-nums mt-0.5">
                {invoice.invoiceNumber}
              </p>
              <p className={`text-xs font-bold mt-1 ${statusColor}`}>{statusText}</p>
            </div>
            <InvoiceHeaderQr shareToken={invoice.shareToken} compact={compact} />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-[#F4F5F7] rounded-2xl p-4 sm:p-5">
          <div>
            <p className="text-xs font-semibold text-slate-500 mb-1">{tEn('sheet.billTo')}</p>
            <p className="font-bold text-slate-900">{client?.name || invoice.clientName}</p>
            {client?.address && <p className="text-xs text-slate-600 mt-0.5">{client.address}</p>}
            <p className="text-xs text-slate-500 font-mono mt-0.5">
              {[client?.phoneNumber, client?.email].filter(Boolean).join(' · ')}
            </p>
          </div>
          <div className="sm:text-right flex flex-col justify-between">
            <div className="text-xs text-slate-600 space-y-1">
              <p>
                {tEn('sheet.issueDate')}:{' '}
                <span className="font-semibold text-slate-900">
                  {formatDisplayDate(invoice.issueDate)}
                </span>
              </p>
              <p>
                {tEn('sheet.dueDate')}:{' '}
                <span className="font-semibold text-slate-900">
                  {formatDisplayDate(invoice.dueDate)}
                </span>
              </p>
            </div>
            <div className="mt-3 sm:mt-0">
              <p className="text-xs text-slate-500">{tEn('sheet.totalAmount')}</p>
              <p className="text-xl font-extrabold text-[#1677FF] font-mono tabular-nums">
                {formatMoney(invoice.totalAmount, invoice.currency)}
              </p>
            </div>
          </div>
        </div>

        <table className="w-full border-collapse">
          <thead>
            <tr className="bg-[#1677FF] text-white text-left text-xs font-semibold">
              <th className="py-2.5 px-3.5 rounded-l-xl">{tEn('sheet.itemDesc')}</th>
              <th className="py-2.5 px-2 text-right">{tEn('sheet.qty')}</th>
              <th className="py-2.5 px-2 text-right">{tEn('sheet.rate')}</th>
              <th className="py-2.5 px-3.5 text-right rounded-r-xl">{tEn('sheet.amount')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {invoice.lineItems.map((item, idx) => (
              <tr key={item.id || idx}>
                <td className="py-3 px-3.5">
                  <p className="font-semibold text-slate-900">{item.name}</p>
                  {item.description && (
                    <p className="text-xs text-slate-500 mt-0.5">{item.description}</p>
                  )}
                </td>
                <td className="py-3 px-2 text-right font-mono tabular-nums text-slate-700">
                  {item.quantity}
                </td>
                <td className="py-3 px-2 text-right font-mono tabular-nums text-slate-700">
                  {formatMoney(item.unitPrice, invoice.currency)}
                </td>
                <td className="py-3 px-3.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                  {formatMoney(item.lineTotal, invoice.currency)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="flex justify-end">
          <div className="w-full max-w-xs space-y-2 text-xs sm:text-sm">
            <div className="flex justify-between text-slate-600">
              <span>{tEn('sheet.subtotal')}</span>
              <span className="font-mono tabular-nums">
                {formatMoney(invoice.subtotal, invoice.currency)}
              </span>
            </div>
            {invoice.taxRate > 0 && (
              <div className="flex justify-between text-slate-600">
                <span>{tEn('sheet.taxLabel', { rate: invoice.taxRate })}</span>
                <span className="font-mono tabular-nums">
                  {formatMoney(invoice.taxAmount, invoice.currency)}
                </span>
              </div>
            )}
            {invoice.discountAmount > 0 && (
              <div className="flex justify-between text-emerald-700">
                <span>{tEn('sheet.discount')}</span>
                <span className="font-mono tabular-nums">
                  -{formatMoney(invoice.discountAmount, invoice.currency)}
                </span>
              </div>
            )}
            <div className="pt-2.5 border-t border-slate-200 flex justify-between font-bold text-slate-900 text-base">
              <span>{tEn('sheet.grandTotal')}</span>
              <span className="font-mono tabular-nums text-[#1677FF]">
                {formatMoney(invoice.totalAmount, invoice.currency)}
              </span>
            </div>
            {showPaymentBreakdown && (
              <div className="flex justify-between text-emerald-700 font-semibold">
                <span>{tEn('sheet.paid')}</span>
                <span className="font-mono tabular-nums">
                  -{formatMoney(paidAmount, invoice.currency)}
                </span>
              </div>
            )}
            {effectiveStatus !== 'draft' && (
              <div className="pt-2 border-t border-slate-200 flex justify-between font-bold text-slate-900">
                <span>{tEn('sheet.totalDue')}</span>
                <span
                  className={`font-mono tabular-nums ${
                    balanceDue > 0 ? 'text-red-600' : 'text-emerald-700'
                  }`}
                >
                  {formatMoney(balanceDue, invoice.currency)}
                </span>
              </div>
            )}
          </div>
        </div>

        {paymentsList.length > 0 && (
          <div className="pt-4 border-t border-slate-200 space-y-2">
            <p className="text-xs font-bold text-slate-800">{tEn('sheet.paymentHistory')}</p>
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b border-slate-200">
                  <th className="py-1.5 pr-2">{tEn('receipt.date')}</th>
                  <th className="py-1.5 px-2">{tEn('receipt.receiptNo')}</th>
                  <th className="py-1.5 px-2">{tEn('receipt.method')}</th>
                  <th className="py-1.5 pl-2 text-right">{tEn('sheet.amount')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paymentsList.map((py) => (
                  <tr key={py.id}>
                    <td className="py-1.5 pr-2 text-slate-600 tabular-nums">
                      {formatDisplayDate(py.paymentDate)}
                    </td>
                    <td className="py-1.5 px-2 font-mono text-slate-800 tabular-nums">
                      {py.receiptNumber}
                    </td>
                    <td className="py-1.5 px-2 text-slate-700">
                      {getPaymentMethodLabel(py.method, tEn)}
                      {py.reference ? ` (${py.reference})` : ''}
                    </td>
                    <td className="py-1.5 pl-2 text-right font-mono font-semibold text-emerald-700 tabular-nums">
                      {formatMoney(py.amount, invoice.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {(invoice.notes || profile?.paymentNotes) && (
          <div className="pt-4 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs text-slate-600">
            {profile?.paymentNotes && (
              <div>
                <p className="font-bold text-slate-800 mb-1">{tEn('sheet.paymentInstructions')}</p>
                <p className="whitespace-pre-line">{profile.paymentNotes}</p>
              </div>
            )}
            {invoice.notes && (
              <div>
                <p className="font-bold text-slate-800 mb-1">{tEn('sheet.termsNotes')}</p>
                <p className="whitespace-pre-line">{invoice.notes}</p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

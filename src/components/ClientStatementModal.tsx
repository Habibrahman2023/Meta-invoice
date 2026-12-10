import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  Check,
  Download,
  FileText,
  Link2,
  Printer,
  Receipt,
  RotateCcw,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import {
  BusinessProfile,
  ClientRecord,
  CurrencyCode,
  formatDisplayDate,
  formatMoney,
  getInvoiceBalanceDue,
  getInvoicePaidAmount,
  InvoicePaymentRecord,
  InvoiceRecord,
  roundCurrency,
} from '../types/invoice';
import { useLanguage } from '../lib/i18n';
import {
  buildDirectClientPortalUrl,
  buildWhatsAppUrl,
  WhatsAppIcon,
} from '../lib/shareUtils';
import { downloadInvoicePdf } from './InvoiceTemplates';
import { getPaymentMethodLabel } from './PaymentModals';

interface ClientStatementModalProps {
  client: ClientRecord | null;
  invoices: InvoiceRecord[];
  profiles: BusinessProfile[];
  defaultCurrency: CurrencyCode;
  canManage: boolean;
  onClose: () => void;
  onViewInvoice: (invoice: InvoiceRecord) => void;
  onCollectPayment: (invoice: InvoiceRecord) => void;
  onCollectBulkPayment?: (clientId: string) => void;
  onCopyDirectPortalLink?: (client: ClientRecord) => Promise<void>;
  onResetDirectPortalLink?: (client: ClientRecord) => Promise<ClientRecord | null>;
  onViewReceipt: (invoice: InvoiceRecord, payment: InvoicePaymentRecord) => void;
  onDeletePayment?: (invoiceId: string, paymentId: string) => Promise<void>;
  onNotify?: (msg: string) => void;
}

interface LedgerRow {
  invoice: InvoiceRecord;
  payment: InvoicePaymentRecord;
}

interface BankLedgerEntry {
  id: string;
  date: string;
  sortPriority: number;
  createdAt: string;
  refNo: string;
  particulars: string;
  subtext?: string;
  debit: number;
  credit: number;
  runningBalance: number;
  currency: CurrencyCode;
  kind: 'invoice' | 'payment' | 'settled';
  invoice: InvoiceRecord;
  payment?: InvoicePaymentRecord;
}

export function ClientStatementModal({
  client,
  invoices,
  profiles,
  defaultCurrency,
  canManage,
  onClose,
  onViewInvoice,
  onCollectPayment,
  onCollectBulkPayment,
  onCopyDirectPortalLink,
  onResetDirectPortalLink,
  onViewReceipt,
  onDeletePayment,
  onNotify,
}: ClientStatementModalProps) {
  const { lang, t } = useLanguage();
  const [activeTab, setActiveTab] = useState<'invoices' | 'ledger' | 'statement'>('invoices');
  const [statementOrder, setStatementOrder] = useState<'oldest' | 'newest'>('oldest');
  const [exportingPdf, setExportingPdf] = useState(false);
  const [deletingPaymentId, setDeletingPaymentId] = useState<string | null>(null);
  const [directLinkCopied, setDirectLinkCopied] = useState(false);
  const [confirmingResetLink, setConfirmingResetLink] = useState(false);
  const [resettingLink, setResettingLink] = useState(false);
  const printableStatementRef = useRef<HTMLDivElement>(null);

  const clientInvoices = useMemo(() => {
    if (!client) return [];
    return invoices
      .filter((inv) => inv.clientId === client.id)
      .slice()
      .sort((a, b) => (b.issueDate || '').localeCompare(a.issueDate || ''));
  }, [client, invoices]);

  const primaryCurrency: CurrencyCode = clientInvoices[0]?.currency || defaultCurrency;

  const totals = useMemo(() => {
    let billed = 0;
    let paid = 0;
    let due = 0;
    let dueInvoicesCount = 0;

    for (const inv of clientInvoices) {
      if (inv.status === 'draft') continue;
      const invPaid = getInvoicePaidAmount(inv);
      const invDue = getInvoiceBalanceDue(inv);
      billed += inv.totalAmount;
      paid += invPaid;
      due += invDue;
      if (invDue > 0) dueInvoicesCount += 1;
    }

    return {
      billed: roundCurrency(billed),
      paid: roundCurrency(paid),
      due: roundCurrency(due),
      dueInvoicesCount,
    };
  }, [clientInvoices]);

  const ledgerRows: LedgerRow[] = useMemo(() => {
    const rows: LedgerRow[] = [];
    for (const inv of clientInvoices) {
      for (const payment of inv.payments || []) {
        rows.push({ invoice: inv, payment });
      }
    }
    return rows.sort((a, b) => {
      const dateCmp = (b.payment.paymentDate || '').localeCompare(a.payment.paymentDate || '');
      if (dateCmp !== 0) return dateCmp;
      return (b.payment.createdAt || '').localeCompare(a.payment.createdAt || '');
    });
  }, [clientInvoices]);

  const bankLedgerEntries: BankLedgerEntry[] = useMemo(() => {
    const raw: Omit<BankLedgerEntry, 'runningBalance'>[] = [];
    for (const inv of clientInvoices) {
      if (inv.status === 'draft') continue;
      raw.push({
        id: `inv-${inv.id}`,
        date: inv.issueDate || '',
        sortPriority: 0,
        createdAt: inv.createdAt || inv.issueDate || '',
        refNo: inv.invoiceNumber,
        particulars: t(
          inv.docType === 'estimate' ? 'statement.estimateDesc' : 'statement.invoiceDesc',
          { num: inv.invoiceNumber }
        ),
        debit: roundCurrency(inv.totalAmount),
        credit: 0,
        currency: inv.currency,
        kind: 'invoice',
        invoice: inv,
      });

      const payments = inv.payments || [];
      if (payments.length > 0) {
        for (const payment of payments) {
          raw.push({
            id: `pay-${payment.id}`,
            date: payment.paymentDate || inv.issueDate || '',
            sortPriority: 1,
            createdAt: payment.createdAt || payment.paymentDate || '',
            refNo: payment.receiptNumber,
            particulars: t('statement.paymentDesc', {
              method: getPaymentMethodLabel(payment.method, t),
              num: inv.invoiceNumber,
            }),
            subtext: [payment.reference, payment.note].filter(Boolean).join(' · ') || undefined,
            debit: 0,
            credit: roundCurrency(payment.amount),
            currency: inv.currency,
            kind: 'payment',
            invoice: inv,
            payment,
          });
        }
      } else {
        const paidFallback = roundCurrency(getInvoicePaidAmount(inv));
        if (paidFallback > 0) {
          raw.push({
            id: `settled-${inv.id}`,
            date: inv.issueDate || '',
            sortPriority: 1,
            createdAt: inv.createdAt || inv.issueDate || '',
            refNo: inv.invoiceNumber,
            particulars: t('statement.settledDesc', { num: inv.invoiceNumber }),
            debit: 0,
            credit: paidFallback,
            currency: inv.currency,
            kind: 'settled',
            invoice: inv,
          });
        }
      }
    }

    raw.sort((a, b) => {
      const dateCmp = a.date.localeCompare(b.date);
      if (dateCmp !== 0) return dateCmp;
      if (a.sortPriority !== b.sortPriority) return a.sortPriority - b.sortPriority;
      const createdCmp = a.createdAt.localeCompare(b.createdAt);
      if (createdCmp !== 0) return createdCmp;
      return a.refNo.localeCompare(b.refNo);
    });

    let running = 0;
    return raw.map((entry) => {
      running = roundCurrency(running + entry.debit - entry.credit);
      return { ...entry, runningBalance: running };
    });
  }, [clientInvoices, t]);

  const displayedBankEntries = useMemo(() => {
    return statementOrder === 'newest' ? bankLedgerEntries.slice().reverse() : bankLedgerEntries;
  }, [bankLedgerEntries, statementOrder]);

  if (!client) return null;

  const businessProfile =
    profiles.find((p) => p.id === clientInvoices[0]?.profileId) || profiles[0];
  const directPortalUrl = buildDirectClientPortalUrl(client.portalToken);
  const waPrefill = (() => {
    const biz = businessProfile?.name || '';
    if (lang === 'bn') {
      const parts = [
        `আসসালামু আলাইকুম ${client.name},`,
        totals.due > 0
          ? `${biz ? `${biz}-এ ` : ''}আপনার বর্তমান মোট বকেয়া ${formatMoney(totals.due, primaryCurrency)}।`
          : `${biz ? `${biz}-এ ` : ''}আপনার হিসাব স্টেটমেন্ট আপডেট করা হয়েছে।`,
        directPortalUrl ? `লগইন ছাড়াই সরাসরি আপনার সম্পূর্ণ হিসাব দেখুন: ${directPortalUrl}` : '',
      ].filter(Boolean);
      return parts.join('\n');
    }
    const parts = [
      `Hello ${client.name},`,
      totals.due > 0
        ? `Your current statement balance${biz ? ` with ${biz}` : ''} is ${formatMoney(totals.due, primaryCurrency)}.`
        : `Here is your updated account statement${biz ? ` from ${biz}` : ''}.`,
      directPortalUrl ? `View your full statement directly (no login required): ${directPortalUrl}` : '',
    ].filter(Boolean);
    return parts.join('\n');
  })();
  const waUrl = client.phoneNumber ? buildWhatsAppUrl(client.phoneNumber, waPrefill) : '';

  const handleCopyDirectLink = async () => {
    if (!onCopyDirectPortalLink) return;
    await onCopyDirectPortalLink(client);
    setDirectLinkCopied(true);
    window.setTimeout(() => setDirectLinkCopied(false), 2200);
  };

  const handleConfirmResetLink = async () => {
    if (!onResetDirectPortalLink || resettingLink) return;
    setResettingLink(true);
    try {
      await onResetDirectPortalLink(client);
      setConfirmingResetLink(false);
      setDirectLinkCopied(true);
      window.setTimeout(() => setDirectLinkCopied(false), 2200);
    } finally {
      setResettingLink(false);
    }
  };

  const handlePrintPdf = async () => {
    if (!printableStatementRef.current) return;
    setExportingPdf(true);
    try {
      await downloadInvoicePdf(
        printableStatementRef.current,
        `Statement_${client.name}_${new Date().toISOString().slice(0, 10)}`
      );
      onNotify?.(t('toast.pdfDownloaded'));
    } catch {
      window.print();
    } finally {
      setExportingPdf(false);
    }
  };

  const handleRemovePayment = async (invoiceId: string, paymentId: string) => {
    if (!onDeletePayment || !canManage) return;
    setDeletingPaymentId(paymentId);
    try {
      await onDeletePayment(invoiceId, paymentId);
    } finally {
      setDeletingPaymentId(null);
    }
  };

  const statusBadge = (inv: InvoiceRecord) => {
    if (inv.status === 'paid') {
      return (
        <span className="inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#22C55E] text-white">
          {t('status.paid')}
        </span>
      );
    }
    if (inv.status === 'partial') {
      return (
        <span className="inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#F59E0B] text-white">
          {t('status.partial')}
        </span>
      );
    }
    if (inv.status === 'draft') {
      return (
        <span className="inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-slate-600 text-white">
          {t('status.draft')}
        </span>
      );
    }
    return (
      <span className="inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#EF4444] text-white">
        {t('status.unpaid')}
      </span>
    );
  };

  return (
    <>
      <div className="no-print fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
        <div className="bg-white w-full max-w-4xl rounded-[28px] shadow-2xl max-h-[92vh] flex flex-col overflow-hidden border border-slate-200/80">
          {/* Header */}
          <div className="px-5 sm:px-6 py-4 bg-[#F8F9FB] border-b border-slate-200/80 flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-[#1677FF] uppercase tracking-wider">
                {t('statement.title')}
              </p>
              <h2 className="text-lg sm:text-xl font-bold text-slate-900 truncate mt-0.5">
                {client.name}
              </h2>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 mt-1">
                {client.phoneNumber && <span className="font-mono">{client.phoneNumber}</span>}
                {client.email && <span>{client.email}</span>}
                {client.address && <span className="truncate max-w-xs">{client.address}</span>}
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {totals.due > 0 && onCollectBulkPayment && (
                <button
                  type="button"
                  onClick={() => onCollectBulkPayment(client.id)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Wallet className="w-3.5 h-3.5" />
                  {t('payments.collectBulkBtn')}
                </button>
              )}
              {onCopyDirectPortalLink && (
                <button
                  type="button"
                  onClick={() => void handleCopyDirectLink()}
                  title={t('clients.directLinkTitle', { name: client.name })}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                    directLinkCopied
                      ? 'bg-emerald-100 text-emerald-700'
                      : 'bg-blue-50 hover:bg-blue-100 text-[#1677FF]'
                  }`}
                >
                  {directLinkCopied ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Link2 className="w-3.5 h-3.5" />
                  )}
                  {t('clients.directLinkBtn')}
                </button>
              )}
              {canManage && onResetDirectPortalLink && (
                <button
                  type="button"
                  onClick={() => setConfirmingResetLink((prev) => !prev)}
                  title={t('clients.resetDirectLinkBtn')}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{t('clients.resetDirectLinkBtn')}</span>
                </button>
              )}
              {waUrl && (
                <a
                  href={waUrl}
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
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#111216] hover:bg-slate-800 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                {t('details.print')}
              </button>
              <button
                type="button"
                disabled={exportingPdf}
                onClick={() => void handlePrintPdf()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                {exportingPdf ? t('details.exporting') : t('statement.printPdf')}
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label={t('common.close')}
                className="p-2 rounded-full text-slate-500 hover:text-slate-900 hover:bg-slate-200/60 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {confirmingResetLink && (
            <div className="px-5 sm:px-6 py-3 bg-amber-50 border-b border-amber-200/80 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs font-medium text-amber-900">
                {t('clients.resetDirectLinkConfirm', { name: client.name })}
              </p>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setConfirmingResetLink(false)}
                  className="px-3 py-1.5 rounded-full bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  disabled={resettingLink}
                  onClick={() => void handleConfirmResetLink()}
                  className="px-3.5 py-1.5 rounded-full bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
                >
                  {t('clients.resetDirectLinkBtn')}
                </button>
              </div>
            </div>
          )}

          {/* Summary Strip + Tabs */}
          <div className="px-5 sm:px-6 pt-4 pb-3 border-b border-slate-100 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="rounded-2xl bg-[#F4F5F7] p-3.5">
                <p className="text-xs font-medium text-slate-500">{t('statement.totalBilled')}</p>
                <p className="text-lg sm:text-xl font-extrabold font-mono text-slate-900 tabular-nums mt-0.5">
                  {formatMoney(totals.billed, primaryCurrency)}
                </p>
              </div>
              <div className="rounded-2xl bg-emerald-50/80 border border-emerald-200/70 p-3.5">
                <p className="text-xs font-medium text-emerald-800">{t('statement.totalPaid')}</p>
                <p className="text-lg sm:text-xl font-extrabold font-mono text-emerald-700 tabular-nums mt-0.5">
                  {formatMoney(totals.paid, primaryCurrency)}
                </p>
              </div>
              <div
                className={`rounded-2xl p-3.5 border ${
                  totals.due > 0
                    ? 'bg-red-50/70 border-red-200/80'
                    : 'bg-[#F4F5F7] border-transparent'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <p
                    className={`text-xs font-medium ${
                      totals.due > 0 ? 'text-red-700' : 'text-slate-500'
                    }`}
                  >
                    {t('statement.totalDue')}
                  </p>
                  {totals.dueInvoicesCount > 0 && (
                    <span className="text-[11px] font-semibold text-red-700 tabular-nums">
                      {t('statement.dueCountHint', { count: totals.dueInvoicesCount })}
                    </span>
                  )}
                </div>
                <p
                  className={`text-lg sm:text-xl font-extrabold font-mono tabular-nums mt-0.5 ${
                    totals.due > 0 ? 'text-red-600' : 'text-emerald-700'
                  }`}
                >
                  {formatMoney(totals.due, primaryCurrency)}
                </p>
              </div>
            </div>

            <div data-segmented="true" className="inline-flex flex-wrap p-1 rounded-2xl sm:rounded-full bg-[#F4F5F7] gap-1">
              <button
                type="button"
                onClick={() => setActiveTab('invoices')}
                className={`px-4 py-1.5 rounded-full text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  activeTab === 'invoices'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t('statement.tabInvoices', { count: clientInvoices.length })}
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('ledger')}
                className={`px-4 py-1.5 rounded-full text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  activeTab === 'ledger'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t('statement.tabLedger', { count: ledgerRows.length })}
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('statement')}
                className={`px-4 py-1.5 rounded-full text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  activeTab === 'statement'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t('statement.tabStatement', { count: bankLedgerEntries.length })}
              </button>
            </div>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-4">
            {activeTab === 'invoices' ? (
              clientInvoices.length === 0 ? (
                <div className="py-12 text-center text-sm text-slate-500">
                  {t('statement.noInvoices')}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[620px] border-collapse text-xs sm:text-sm">
                    <thead>
                      <tr className="text-left text-xs font-bold text-slate-600 border-b border-slate-200">
                        <th className="py-2.5 pr-3">{t('invoices.colNumber')}</th>
                        <th className="py-2.5 px-2">{t('invoices.colDate')}</th>
                        <th className="py-2.5 px-2 text-right">{t('payments.totalBill')}</th>
                        <th className="py-2.5 px-2 text-right">{t('statement.totalPaid')}</th>
                        <th className="py-2.5 px-2 text-right">{t('payments.remainingDue')}</th>
                        <th className="py-2.5 px-2">{t('invoices.colStatus')}</th>
                        <th className="py-2.5 pl-2 text-right">{t('common.actions')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {clientInvoices.map((inv) => {
                        const paid = getInvoicePaidAmount(inv);
                        const due = getInvoiceBalanceDue(inv);
                        return (
                          <tr key={inv.id} className="hover:bg-slate-50/90 transition-colors">
                            <td className="py-3 pr-3 font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                              {inv.invoiceNumber}
                            </td>
                            <td className="py-3 px-2 text-slate-600 tabular-nums whitespace-nowrap">
                              {formatDisplayDate(inv.issueDate)}
                            </td>
                            <td className="py-3 px-2 text-right font-mono text-slate-900 tabular-nums whitespace-nowrap">
                              {formatMoney(inv.totalAmount, inv.currency)}
                            </td>
                            <td className="py-3 px-2 text-right font-mono text-emerald-700 tabular-nums whitespace-nowrap">
                              {formatMoney(paid, inv.currency)}
                            </td>
                            <td
                              className={`py-3 px-2 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                                due > 0 ? 'text-red-600' : 'text-slate-400'
                              }`}
                            >
                              {formatMoney(due, inv.currency)}
                            </td>
                            <td className="py-3 px-2 whitespace-nowrap">{statusBadge(inv)}</td>
                            <td className="py-3 pl-2 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                {due > 0 && inv.status !== 'draft' && (
                                  <button
                                    type="button"
                                    onClick={() => onCollectPayment(inv)}
                                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                                  >
                                    <Wallet className="w-3.5 h-3.5" />
                                    {t('payments.collectBtn')}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => onViewInvoice(inv)}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#111216] hover:bg-slate-800 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                                >
                                  <FileText className="w-3 h-3" />
                                  {t('common.details')}
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )
            ) : activeTab === 'ledger' ? (
              ledgerRows.length === 0 ? (
                <div className="py-12 text-center text-sm text-slate-500">
                  {t('statement.noPayments')}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] border-collapse text-xs sm:text-sm">
                    <thead>
                      <tr className="text-left text-xs font-bold text-slate-600 border-b border-slate-200">
                        <th className="py-2.5 pr-3">{t('receipt.date')}</th>
                        <th className="py-2.5 px-2">{t('receipt.receiptNo')}</th>
                        <th className="py-2.5 px-2">{t('receipt.forInvoice')}</th>
                        <th className="py-2.5 px-2">{t('receipt.method')}</th>
                        <th className="py-2.5 px-2">{t('receipt.reference')}</th>
                        <th className="py-2.5 px-2 text-right">{t('sheet.amount')}</th>
                        <th className="py-2.5 pl-2 text-right">{t('common.actions')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {ledgerRows.map(({ invoice: inv, payment }) => (
                        <tr key={payment.id} className="hover:bg-slate-50/90 transition-colors">
                          <td className="py-3 pr-3 text-slate-700 tabular-nums whitespace-nowrap">
                            {formatDisplayDate(payment.paymentDate)}
                          </td>
                          <td className="py-3 px-2 font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                            {payment.receiptNumber}
                          </td>
                          <td className="py-3 px-2 font-mono text-slate-700 tabular-nums whitespace-nowrap">
                            {inv.invoiceNumber}
                          </td>
                          <td className="py-3 px-2 text-slate-700 whitespace-nowrap">
                            {getPaymentMethodLabel(payment.method, t)}
                          </td>
                          <td className="py-3 px-2 text-slate-500 max-w-[160px] truncate">
                            {payment.reference || payment.note || '—'}
                          </td>
                          <td className="py-3 px-2 text-right font-mono font-bold text-emerald-700 tabular-nums whitespace-nowrap">
                            {formatMoney(payment.amount, inv.currency)}
                          </td>
                          <td className="py-3 pl-2 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => onViewReceipt(inv, payment)}
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-blue-50 hover:bg-blue-100 text-[#1677FF] text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                              >
                                <Receipt className="w-3.5 h-3.5" />
                                {t('payments.viewSlip')}
                              </button>
                              {canManage && onDeletePayment && (
                                <button
                                  type="button"
                                  disabled={deletingPaymentId === payment.id}
                                  onClick={() => void handleRemovePayment(inv.id, payment.id)}
                                  title={t('payments.deletePayment')}
                                  aria-label={t('payments.deletePayment')}
                                  className="w-7 h-7 rounded-full bg-red-50 hover:bg-red-100 text-red-600 flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            ) : bankLedgerEntries.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-500">
                {t('statement.noStatement')}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-medium text-slate-500">
                    {t('statement.tabStatement', { count: bankLedgerEntries.length })}
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      setStatementOrder((prev) => (prev === 'oldest' ? 'newest' : 'oldest'))
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#F4F5F7] hover:bg-slate-200/70 text-slate-700 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <ArrowUpDown className="w-3.5 h-3.5" />
                    {statementOrder === 'oldest'
                      ? t('statement.sortOldestFirst')
                      : t('statement.sortNewestFirst')}
                  </button>
                </div>

                <div className="overflow-x-auto rounded-2xl border border-slate-200/80">
                  <table className="w-full min-w-[720px] border-collapse text-xs sm:text-sm">
                    <thead>
                      <tr className="bg-[#F8F9FB] text-left text-xs font-bold text-slate-600 border-b border-slate-200">
                        <th className="py-2.5 pl-4 pr-2">{t('receipt.date')}</th>
                        <th className="py-2.5 px-2">{t('statement.colParticulars')}</th>
                        <th className="py-2.5 px-2">{t('statement.colRef')}</th>
                        <th className="py-2.5 px-2 text-right">{t('statement.colDebit')}</th>
                        <th className="py-2.5 px-2 text-right">{t('statement.colCredit')}</th>
                        <th className="py-2.5 px-2 text-right">{t('statement.colBalance')}</th>
                        <th className="py-2.5 pl-2 pr-4 text-right">{t('common.actions')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {statementOrder === 'oldest' && (
                        <tr className="bg-slate-50/70 text-slate-500">
                          <td className="py-2.5 pl-4 pr-2 tabular-nums">—</td>
                          <td className="py-2.5 px-2 font-medium">{t('statement.openingBalance')}</td>
                          <td className="py-2.5 px-2 font-mono">—</td>
                          <td className="py-2.5 px-2 text-right font-mono tabular-nums">—</td>
                          <td className="py-2.5 px-2 text-right font-mono tabular-nums">—</td>
                          <td className="py-2.5 px-2 text-right font-mono font-semibold text-slate-700 tabular-nums whitespace-nowrap">
                            {formatMoney(0, primaryCurrency)}
                          </td>
                          <td className="py-2.5 pl-2 pr-4" />
                        </tr>
                      )}
                      {displayedBankEntries.map((entry) => (
                        <tr key={entry.id} className="hover:bg-slate-50/90 transition-colors">
                          <td className="py-3 pl-4 pr-2 text-slate-600 tabular-nums whitespace-nowrap">
                            {formatDisplayDate(entry.date)}
                          </td>
                          <td className="py-3 px-2">
                            <div className="font-medium text-slate-900">{entry.particulars}</div>
                            {entry.subtext && (
                              <div className="text-[11px] text-slate-500 truncate max-w-[240px] mt-0.5">
                                {entry.subtext}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-2 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                            {entry.refNo}
                          </td>
                          <td className="py-3 px-2 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                            {entry.debit > 0 ? formatMoney(entry.debit, entry.currency) : '—'}
                          </td>
                          <td className="py-3 px-2 text-right font-mono font-semibold text-emerald-700 tabular-nums whitespace-nowrap">
                            {entry.credit > 0 ? formatMoney(entry.credit, entry.currency) : '—'}
                          </td>
                          <td
                            className={`py-3 px-2 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                              entry.runningBalance > 0 ? 'text-red-600' : 'text-emerald-700'
                            }`}
                          >
                            {formatMoney(entry.runningBalance, entry.currency)}
                          </td>
                          <td className="py-3 pl-2 pr-4 text-right whitespace-nowrap">
                            {entry.payment ? (
                              <button
                                type="button"
                                onClick={() => onViewReceipt(entry.invoice, entry.payment!)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-blue-50 hover:bg-blue-100 text-[#1677FF] text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                              >
                                <Receipt className="w-3 h-3" />
                                {t('statement.slipBtn')}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => onViewInvoice(entry.invoice)}
                                title={t('common.details')}
                                aria-label={t('common.details')}
                                className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-[#F4F5F7] hover:bg-slate-200/70 text-slate-700 transition-colors cursor-pointer"
                              >
                                <FileText className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="bg-[#F8F9FB] border-t border-slate-200 font-bold text-slate-900">
                        <td colSpan={3} className="py-3 pl-4 pr-2 text-xs sm:text-sm">
                          {t('statement.closingBalance')}
                        </td>
                        <td className="py-3 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                          {formatMoney(totals.billed, primaryCurrency)}
                        </td>
                        <td className="py-3 px-2 text-right font-mono text-emerald-700 tabular-nums whitespace-nowrap">
                          {formatMoney(totals.paid, primaryCurrency)}
                        </td>
                        <td
                          className={`py-3 px-2 text-right font-mono tabular-nums whitespace-nowrap ${
                            totals.due > 0 ? 'text-red-600' : 'text-emerald-700'
                          }`}
                        >
                          {formatMoney(totals.due, primaryCurrency)}
                        </td>
                        <td className="py-3 pl-2 pr-4" />
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Hidden Printable / Exportable White-Paper Client Account Statement */}
      <div
        aria-hidden="true"
        className="print-only-sheet fixed -left-[9999px] top-0 w-[780px] pointer-events-none"
      >
        <div ref={printableStatementRef}>
          <div className="invoice-paper-sheet bg-white text-slate-900 border border-slate-200 rounded-2xl overflow-hidden">
            <div className="h-2 bg-[#1677FF]" />
            <div className="p-8 space-y-6 text-sm">
              <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-5">
                <div>
                  <h2 className="text-xl font-bold text-slate-900">
                    {businessProfile?.name || t('app.name')}
                  </h2>
                  {businessProfile?.address && (
                    <p className="text-xs text-slate-500 mt-1 max-w-xs">
                      {businessProfile.address}
                    </p>
                  )}
                  <div className="text-xs text-slate-500 mt-1 flex flex-wrap gap-x-3">
                    {businessProfile?.phoneNumber && (
                      <span className="font-mono">{businessProfile.phoneNumber}</span>
                    )}
                    {businessProfile?.email && <span>{businessProfile.email}</span>}
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <p className="text-xs font-bold tracking-widest text-[#1677FF] uppercase">
                    {t('statement.sheetHeader')}
                  </p>
                  <p className="text-xs text-slate-500 mt-1 tabular-nums">
                    {t('statement.generatedOn')}:{' '}
                    {formatDisplayDate(new Date().toISOString().slice(0, 10))}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 bg-[#F4F5F7] rounded-2xl p-4">
                <div>
                  <p className="text-xs font-semibold text-slate-500 mb-1">{t('sheet.billTo')}</p>
                  <p className="font-bold text-slate-900 text-base">{client.name}</p>
                  {client.address && <p className="text-xs text-slate-600 mt-0.5">{client.address}</p>}
                  <p className="text-xs text-slate-500 font-mono mt-0.5">
                    {[client.phoneNumber, client.email].filter(Boolean).join(' · ')}
                  </p>
                </div>
                <div className="grid grid-cols-3 gap-2 text-right items-center">
                  <div>
                    <p className="text-[11px] text-slate-500">{t('statement.totalBilled')}</p>
                    <p className="font-mono font-bold text-slate-900 text-sm tabular-nums">
                      {formatMoney(totals.billed, primaryCurrency)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500">{t('statement.totalPaid')}</p>
                    <p className="font-mono font-bold text-emerald-700 text-sm tabular-nums">
                      {formatMoney(totals.paid, primaryCurrency)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500">{t('statement.totalDue')}</p>
                    <p className="font-mono font-bold text-red-600 text-sm tabular-nums">
                      {formatMoney(totals.due, primaryCurrency)}
                    </p>
                  </div>
                </div>
              </div>

              {activeTab === 'statement' ? (
                <div>
                  <p className="text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                    {t('statement.tabStatement', { count: bankLedgerEntries.length })}
                  </p>
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#1677FF] text-white text-left font-semibold">
                        <th className="py-2 px-3 rounded-l-lg">{t('receipt.date')}</th>
                        <th className="py-2 px-2">{t('statement.colParticulars')}</th>
                        <th className="py-2 px-2">{t('statement.colRef')}</th>
                        <th className="py-2 px-2 text-right">{t('statement.colDebit')}</th>
                        <th className="py-2 px-2 text-right">{t('statement.colCredit')}</th>
                        <th className="py-2 px-3 text-right rounded-r-lg">{t('statement.colBalance')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      <tr className="bg-slate-50/70 text-slate-500">
                        <td className="py-2 px-3">—</td>
                        <td className="py-2 px-2 font-medium">{t('statement.openingBalance')}</td>
                        <td className="py-2 px-2 font-mono">—</td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums">—</td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums">—</td>
                        <td className="py-2 px-3 text-right font-mono font-semibold text-slate-700 tabular-nums">
                          {formatMoney(0, primaryCurrency)}
                        </td>
                      </tr>
                      {bankLedgerEntries.map((entry) => (
                        <tr key={entry.id}>
                          <td className="py-2 px-3 text-slate-600 whitespace-nowrap">
                            {formatDisplayDate(entry.date)}
                          </td>
                          <td className="py-2 px-2">
                            <div className="font-medium text-slate-900">{entry.particulars}</div>
                            {entry.subtext && (
                              <div className="text-[10px] text-slate-500 mt-0.5">{entry.subtext}</div>
                            )}
                          </td>
                          <td className="py-2 px-2 font-mono text-slate-700 whitespace-nowrap">
                            {entry.refNo}
                          </td>
                          <td className="py-2 px-2 text-right font-mono text-slate-900 tabular-nums whitespace-nowrap">
                            {entry.debit > 0 ? formatMoney(entry.debit, entry.currency) : '—'}
                          </td>
                          <td className="py-2 px-2 text-right font-mono text-emerald-700 tabular-nums whitespace-nowrap">
                            {entry.credit > 0 ? formatMoney(entry.credit, entry.currency) : '—'}
                          </td>
                          <td
                            className={`py-2 px-3 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                              entry.runningBalance > 0 ? 'text-red-600' : 'text-emerald-700'
                            }`}
                          >
                            {formatMoney(entry.runningBalance, entry.currency)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-slate-300 bg-[#F4F5F7] font-bold text-slate-900">
                        <td colSpan={3} className="py-2.5 px-3">
                          {t('statement.closingBalance')}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                          {formatMoney(totals.billed, primaryCurrency)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono text-emerald-700 tabular-nums whitespace-nowrap">
                          {formatMoney(totals.paid, primaryCurrency)}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap ${
                            totals.due > 0 ? 'text-red-600' : 'text-emerald-700'
                          }`}
                        >
                          {formatMoney(totals.due, primaryCurrency)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              ) : (
                <>
                  <div>
                    <p className="text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                      {t('statement.tabInvoices', { count: clientInvoices.length })}
                    </p>
                    <table className="w-full border-collapse text-xs">
                      <thead>
                        <tr className="bg-[#1677FF] text-white text-left font-semibold">
                          <th className="py-2 px-3 rounded-l-lg">{t('invoices.colNumber')}</th>
                          <th className="py-2 px-2">{t('invoices.colDate')}</th>
                          <th className="py-2 px-2 text-right">{t('payments.totalBill')}</th>
                          <th className="py-2 px-2 text-right">{t('statement.totalPaid')}</th>
                          <th className="py-2 px-3 text-right rounded-r-lg">{t('payments.remainingDue')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {clientInvoices.map((inv) => {
                          const paid = getInvoicePaidAmount(inv);
                          const due = getInvoiceBalanceDue(inv);
                          return (
                            <tr key={inv.id}>
                              <td className="py-2 px-3 font-mono font-semibold text-slate-900">
                                {inv.invoiceNumber}
                              </td>
                              <td className="py-2 px-2 text-slate-600">
                                {formatDisplayDate(inv.issueDate)}
                              </td>
                              <td className="py-2 px-2 text-right font-mono tabular-nums">
                                {formatMoney(inv.totalAmount, inv.currency)}
                              </td>
                              <td className="py-2 px-2 text-right font-mono text-emerald-700 tabular-nums">
                                {formatMoney(paid, inv.currency)}
                              </td>
                              <td className="py-2 px-3 text-right font-mono font-semibold text-red-600 tabular-nums">
                                {formatMoney(due, inv.currency)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {ledgerRows.length > 0 && (
                    <div>
                      <p className="text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                        {t('statement.tabLedger', { count: ledgerRows.length })}
                      </p>
                      <table className="w-full border-collapse text-xs">
                        <thead>
                          <tr className="border-y border-slate-300 text-left font-bold text-slate-700">
                            <th className="py-2 pr-2">{t('receipt.date')}</th>
                            <th className="py-2 px-2">{t('receipt.receiptNo')}</th>
                            <th className="py-2 px-2">{t('receipt.forInvoice')}</th>
                            <th className="py-2 px-2">{t('receipt.method')}</th>
                            <th className="py-2 px-2">{t('receipt.reference')}</th>
                            <th className="py-2 pl-2 text-right">{t('sheet.amount')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {ledgerRows.map(({ invoice: inv, payment }) => (
                            <tr key={payment.id}>
                              <td className="py-2 pr-2 text-slate-600">
                                {formatDisplayDate(payment.paymentDate)}
                              </td>
                              <td className="py-2 px-2 font-mono text-slate-900">
                                {payment.receiptNumber}
                              </td>
                              <td className="py-2 px-2 font-mono text-slate-700">
                                {inv.invoiceNumber}
                              </td>
                              <td className="py-2 px-2 text-slate-700">
                                {getPaymentMethodLabel(payment.method, t)}
                              </td>
                              <td className="py-2 px-2 text-slate-500">
                                {payment.reference || payment.note || '—'}
                              </td>
                              <td className="py-2 pl-2 text-right font-mono font-semibold text-emerald-700 tabular-nums">
                                {formatMoney(payment.amount, inv.currency)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

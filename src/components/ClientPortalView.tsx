import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  Building2,
  CheckCircle2,
  Download,
  FileText,
  LogOut,
  Phone,
  Printer,
  Receipt,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  BusinessProfile,
  ClientPortalBusinessMatch,
  ClientPortalStatementPayload,
  CurrencyCode,
  formatDisplayDate,
  formatMoney,
  getInvoiceBalanceDue,
  getInvoicePaidAmount,
  InvoicePaymentRecord,
  InvoiceRecord,
  roundCurrency,
} from '../types/invoice';
import { ApiClient } from '../lib/dataService';
import { LanguageSwitcher, ThemeToggleButton, useLanguage } from '../lib/i18n';
import { buildWhatsAppUrl, WhatsAppIcon } from '../lib/shareUtils';
import { downloadInvoicePdf, InvoiceSheet } from './InvoiceTemplates';
import { getPaymentMethodLabel, PaymentReceiptModal } from './PaymentModals';

interface ClientPortalSession {
  token: string;
  statement: ClientPortalStatementPayload;
}

interface ClientPortalViewProps {
  initialSession?: ClientPortalSession | null;
  directPortalToken?: string | null;
  standalone?: boolean;
  onSessionChange?: (next: ClientPortalSession | null) => void;
  onBackToStaffLogin?: () => void;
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

export function ClientPortalView({
  initialSession = null,
  directPortalToken = null,
  standalone = false,
  onSessionChange,
  onBackToStaffLogin,
}: ClientPortalViewProps) {
  const { lang, t } = useLanguage();
  const [session, setSession] = useState<ClientPortalSession | null>(initialSession);
  const [directLoading, setDirectLoading] = useState<boolean>(Boolean(directPortalToken && !initialSession));
  const [directError, setDirectError] = useState('');
  const [dismissedDirectError, setDismissedDirectError] = useState(false);
  const [phone, setPhone] = useState('');
  const [matches, setMatches] = useState<ClientPortalBusinessMatch[]>([]);
  const [lookupAttempted, setLookupAttempted] = useState(false);
  const [searching, setSearching] = useState(false);
  const [openingToken, setOpeningToken] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [authError, setAuthError] = useState('');

  const [activeTab, setActiveTab] = useState<'invoices' | 'ledger' | 'statement'>('invoices');
  const [statementOrder, setStatementOrder] = useState<'oldest' | 'newest'>('oldest');
  const [exportingPdf, setExportingPdf] = useState(false);
  const [viewingInvoice, setViewingInvoice] = useState<InvoiceRecord | null>(null);
  const [viewingInvoicePdf, setViewingInvoicePdf] = useState(false);
  const [viewingReceipt, setViewingReceipt] = useState<{
    invoice: InvoiceRecord;
    payment: InvoicePaymentRecord;
  } | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const printableStatementRef = useRef<HTMLDivElement>(null);
  const invoiceModalSheetRef = useRef<HTMLDivElement>(null);

  const notify = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3200);
  };

  const updateSession = (next: ClientPortalSession | null) => {
    setSession(next);
    onSessionChange?.(next);
  };

  useEffect(() => {
    if (!directPortalToken) return;
    let cancelled = false;
    setDirectLoading(true);
    setDirectError('');
    setDismissedDirectError(false);

    new ApiClient(null)
      .openDirectClientPortal(directPortalToken)
      .then((res) => {
        if (cancelled) return;
        setActiveTab('invoices');
        updateSession({ token: res.token, statement: res.statement });
      })
      .catch((err: any) => {
        if (cancelled) return;
        setDirectError(err?.message || t('clientPortal.directInvalidDesc'));
        updateSession(null);
      })
      .finally(() => {
        if (!cancelled) setDirectLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [directPortalToken]);

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    const digits = phone.replace(/[^\d]/g, '');
    if (digits.length < 7) {
      setAuthError(t('clientPortal.errInvalidPhone'));
      return;
    }

    setSearching(true);
    setLookupAttempted(false);
    try {
      const res = await new ApiClient(null).lookupClientPortal(phone.trim());
      setMatches(res.matches);
      setLookupAttempted(true);
      if (res.matches.length === 0) {
        setAuthError(t('clientPortal.errNoMatch'));
      } else if (res.matches.length === 1) {
        await handleSelectBusiness(res.matches[0]);
      }
    } catch (err: any) {
      setAuthError(err?.message || t('clientPortal.errNoMatch'));
      setMatches([]);
    } finally {
      setSearching(false);
    }
  };

  const handleSelectBusiness = async (match: ClientPortalBusinessMatch) => {
    setAuthError('');
    setOpeningToken(match.selectionToken);
    try {
      const res = await new ApiClient(null).createClientPortalSession(match.selectionToken);
      setActiveTab('invoices');
      updateSession({ token: res.token, statement: res.statement });
    } catch (err: any) {
      setAuthError(err?.message || 'Unable to open statement right now.');
    } finally {
      setOpeningToken(null);
    }
  };

  const handleRefreshStatement = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      if (directPortalToken) {
        const res = await new ApiClient(null).openDirectClientPortal(directPortalToken);
        updateSession({ token: res.token, statement: res.statement });
      } else if (session?.token) {
        const fresh = await new ApiClient(null).getClientPortalStatement(session.token);
        updateSession({ token: session.token, statement: fresh });
      }
    } catch (err: any) {
      setAuthError(err?.message || 'Session expired. Please search again.');
      updateSession(null);
    } finally {
      setRefreshing(false);
    }
  };

  const handleSignOut = () => {
    setViewingInvoice(null);
    setViewingReceipt(null);
    setAuthError('');
    updateSession(null);
  };

  const handleSwitchBusiness = () => {
    setViewingInvoice(null);
    setViewingReceipt(null);
    setAuthError('');
    updateSession(null);
  };

  const statement = session?.statement || null;
  const client = statement?.client || null;
  const profiles = statement?.profiles || [];
  const profileById = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);
  const defaultCurrency: CurrencyCode = statement?.defaultCurrency || 'BDT';

  const clientInvoices = useMemo(() => {
    if (!statement?.invoices) return [];
    return statement.invoices
      .filter((inv) => inv.status !== 'draft')
      .slice()
      .sort((a, b) => (b.issueDate || '').localeCompare(a.issueDate || ''));
  }, [statement]);

  const primaryCurrency: CurrencyCode = clientInvoices[0]?.currency || defaultCurrency;

  const totals = useMemo(() => {
    let billed = 0;
    let paid = 0;
    let due = 0;
    let dueInvoicesCount = 0;
    let oldestDueDate = '';

    for (const inv of clientInvoices) {
      const invPaid = getInvoicePaidAmount(inv);
      const invDue = getInvoiceBalanceDue(inv);
      billed += inv.totalAmount;
      paid += invPaid;
      due += invDue;
      if (invDue > 0) {
        dueInvoicesCount += 1;
        const candidateDate = inv.dueDate || inv.issueDate || '';
        if (candidateDate && (!oldestDueDate || candidateDate < oldestDueDate)) {
          oldestDueDate = candidateDate;
        }
      }
    }

    return {
      billed: roundCurrency(billed),
      paid: roundCurrency(paid),
      due: roundCurrency(due),
      dueInvoicesCount,
      oldestDueDate,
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

  // 0) Direct Link Loading or Invalid State
  if (directPortalToken && !session && directLoading) {
    return (
      <div className="min-h-screen bg-[#F4F5F7] flex items-center justify-center p-4">
        <div className="bg-white rounded-[28px] shadow-xl border border-slate-200/80 px-8 py-10 text-center space-y-4 max-w-sm w-full">
          <div className="w-10 h-10 rounded-full border-2 border-[#1677FF] border-t-transparent animate-spin mx-auto" />
          <p className="text-sm font-semibold text-slate-700">
            {t('clientPortal.directLoading')}
          </p>
        </div>
      </div>
    );
  }

  if (directPortalToken && !session && directError && !dismissedDirectError) {
    return (
      <div className="min-h-screen bg-[#070709] flex items-center justify-center p-4 sm:p-8">
        <div className="w-full max-w-md bg-white rounded-[28px] shadow-2xl border border-slate-200/80 p-6 sm:p-8 space-y-5 text-center">
          <div className="w-12 h-12 rounded-2xl bg-red-50 text-red-600 flex items-center justify-center mx-auto">
            <AlertCircle className="w-6 h-6" />
          </div>
          <div className="space-y-2">
            <h1 className="text-lg font-bold text-slate-900">
              {t('clientPortal.directInvalidTitle')}
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              {t('clientPortal.directInvalidDesc')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setDismissedDirectError(true);
              if (typeof window !== 'undefined') {
                window.history.replaceState(null, '', '/client');
              }
            }}
            className="w-full py-3 px-5 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] text-white text-sm font-semibold transition-colors cursor-pointer"
          >
            {t('clientPortal.usePhoneInstead')}
          </button>
        </div>
      </div>
    );
  }

  // 1) Passwordless Client Login View (shown on /client or after signing out)
  if (!session || !statement || !client) {
    return (
      <div className="min-h-screen bg-[#070709] flex items-center justify-center p-4 sm:p-8">
        <div className="w-full max-w-lg bg-white rounded-[28px] shadow-2xl border border-slate-200/80 p-6 sm:p-9 space-y-6">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-[#1677FF] text-white flex items-center justify-center shrink-0">
                <FileText className="w-4 h-4" />
              </div>
              <span className="text-base font-bold text-slate-900 truncate">{t('app.name')}</span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <ThemeToggleButton compact />
              <LanguageSwitcher compact />
            </div>
          </div>

          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
              {t('clientPortal.loginTitle')}
            </h1>
            <p className="text-sm text-slate-500 mt-1.5 leading-relaxed">
              {t('clientPortal.loginSubtitle')}
            </p>
          </div>

          {authError && (
            <div className="px-4 py-3 rounded-2xl border bg-red-50 border-red-200 text-red-700 text-sm flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{authError}</span>
            </div>
          )}

          {matches.length === 0 ? (
            <form onSubmit={handleLookup} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  {t('clientPortal.phoneLabel')}
                </label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder={t('clientPortal.phonePlaceholder')}
                    autoComplete="tel"
                    className="w-full pl-11 pr-4 py-3 rounded-2xl bg-[#F4F5F7] border border-transparent focus:border-[#1677FF] focus:bg-white text-sm text-slate-900 font-mono outline-none transition-colors"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={searching}
                className="w-full py-3.5 px-6 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <span>{searching ? t('clientPortal.searching') : t('clientPortal.findAccountBtn')}</span>
                {!searching && <ArrowRight className="w-4 h-4" />}
              </button>

              {lookupAttempted && matches.length === 0 && !authError && (
                <p className="text-xs text-slate-500 text-center">{t('clientPortal.errNoMatch')}</p>
              )}
            </form>
          ) : (
            <div className="space-y-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  {t('clientPortal.selectBusinessTitle')}
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  {t('clientPortal.selectBusinessDesc', { count: matches.length })}
                </p>
              </div>

              <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                {matches.map((match) => {
                  const isOpening = openingToken === match.selectionToken;
                  return (
                    <button
                      key={match.selectionToken}
                      type="button"
                      disabled={Boolean(openingToken)}
                      onClick={() => void handleSelectBusiness(match)}
                      className="w-full text-left p-4 rounded-2xl border border-slate-200 hover:border-[#1677FF] bg-[#F8F9FB] hover:bg-blue-50/40 transition-colors flex items-center justify-between gap-3 cursor-pointer disabled:opacity-60"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-white border border-slate-200/80 text-[#1677FF] flex items-center justify-center shrink-0">
                          <Building2 className="w-5 h-5" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-slate-900 truncate">
                            {match.businessName}
                          </p>
                          <p className="text-xs text-slate-600 truncate mt-0.5">{match.clientName}</p>
                          {(match.businessPhone || match.businessAddress) && (
                            <p className="text-[11px] text-slate-500 font-mono truncate mt-0.5">
                              {[match.businessPhone, match.businessAddress].filter(Boolean).join(' · ')}
                            </p>
                          )}
                        </div>
                      </div>
                      <span className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#1677FF] text-white text-xs font-semibold whitespace-nowrap">
                        {isOpening
                          ? t('clientPortal.openingStatement')
                          : t('clientPortal.openStatementBtn')}
                      </span>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => {
                  setMatches([]);
                  setLookupAttempted(false);
                  setAuthError('');
                }}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1677FF] hover:underline cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                {t('clientPortal.tryAnotherPhone')}
              </button>
            </div>
          )}

          {(standalone || onBackToStaffLogin) && (
            <div className="pt-4 border-t border-slate-100 flex items-center justify-between gap-3 text-xs">
              <button
                type="button"
                onClick={() => {
                  if (onBackToStaffLogin) {
                    onBackToStaffLogin();
                  } else if (typeof window !== 'undefined') {
                    window.location.href = '/';
                  }
                }}
                className="inline-flex items-center gap-1.5 font-semibold text-slate-600 hover:text-[#1677FF] cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                {t('clientPortal.staffLoginLink')}
              </button>
              <span className="text-slate-400 font-mono">/client</span>
            </div>
          )}
        </div>
      </div>
    );
  }

  // 2) Authenticated Read-Only Client Statement Portal
  const businessProfile: BusinessProfile | undefined =
    (clientInvoices[0]?.profileId ? profileById.get(clientInvoices[0].profileId) : undefined) ||
    profiles[0];

  const businessPhone = businessProfile?.phoneNumber || '';
  const waPrefill =
    totals.due > 0
      ? lang === 'bn'
        ? `আসসালামু আলাইকুম ${businessProfile?.name || ''}, আমি ${client.name}। আমার বকেয়া (${formatMoney(totals.due, primaryCurrency)}) সম্পর্কে কথা বলতে চাই।`
        : `Hello ${businessProfile?.name || ''}, this is ${client.name}. I have a question regarding my statement balance (${formatMoney(totals.due, primaryCurrency)}).`
      : lang === 'bn'
        ? `আসসালামু আলাইকুম ${businessProfile?.name || ''}, আমি ${client.name} বলছি।`
        : `Hello ${businessProfile?.name || ''}, this is ${client.name}.`;
  const whatsappContactUrl = businessPhone ? buildWhatsAppUrl(businessPhone, waPrefill) : '';

  const handleDownloadStatementPdf = async () => {
    if (!printableStatementRef.current) return;
    setExportingPdf(true);
    try {
      await downloadInvoicePdf(
        printableStatementRef.current,
        `Statement_${client.name}_${new Date().toISOString().slice(0, 10)}`
      );
      notify(t('toast.pdfDownloaded'));
    } catch {
      window.print();
    } finally {
      setExportingPdf(false);
    }
  };

  const handleDownloadViewedInvoicePdf = async () => {
    if (!invoiceModalSheetRef.current || !viewingInvoice) return;
    setViewingInvoicePdf(true);
    try {
      await downloadInvoicePdf(
        invoiceModalSheetRef.current,
        `${viewingInvoice.invoiceNumber}_${client.name}`
      );
      notify(t('toast.pdfDownloaded'));
    } catch {
      window.print();
    } finally {
      setViewingInvoicePdf(false);
    }
  };

  const renderStatusText = (inv: InvoiceRecord) => {
    if (inv.status === 'paid') {
      return <span className="text-xs font-bold text-emerald-700">{t('status.paid')}</span>;
    }
    if (inv.status === 'partial') {
      return <span className="text-xs font-bold text-amber-700">{t('status.partial')}</span>;
    }
    return <span className="text-xs font-bold text-red-600">{t('status.unpaid')}</span>;
  };

  return (
    <div className="min-h-screen bg-[#F4F5F7] text-slate-900 flex flex-col">
      {/* Top Bar */}
      <header className="no-print sticky top-0 z-30 bg-white border-b border-slate-200 px-4 sm:px-6 py-3.5">
        <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#1677FF] text-white flex items-center justify-center shrink-0">
              <FileText className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-sm sm:text-base font-bold text-slate-900 truncate">
                {businessProfile?.name || t('clientPortal.loginTitle')}
              </p>
              <p className="text-xs text-slate-500 font-mono truncate">
                {[client.name, client.phoneNumber].filter(Boolean).join(' · ')}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <LanguageSwitcher compact />
            <ThemeToggleButton compact />

            <button
              type="button"
              disabled={refreshing}
              onClick={() => void handleRefreshStatement()}
              title={t('clientPortal.refreshBtn')}
              aria-label={t('clientPortal.refreshBtn')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full bg-[#F4F5F7] hover:bg-slate-200 text-slate-700 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{t('clientPortal.refreshBtn')}</span>
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#111216] hover:bg-slate-800 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t('details.print')}</span>
            </button>

            <button
              type="button"
              disabled={exportingPdf}
              onClick={() => void handleDownloadStatementPdf()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{exportingPdf ? t('details.exporting') : t('statement.printPdf')}</span>
            </button>

            {matches.length > 1 && (
              <button
                type="button"
                onClick={handleSwitchBusiness}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full bg-[#F4F5F7] hover:bg-slate-200 text-slate-700 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
              >
                {t('clientPortal.switchBusiness')}
              </button>
            )}

            {!directPortalToken && (
              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>{t('clientPortal.signOut')}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main
        className={`no-print flex-1 px-4 sm:px-6 py-6 sm:py-8 ${
          viewingInvoice || viewingReceipt ? 'hidden' : ''
        }`}
      >
        <div className="max-w-5xl mx-auto space-y-6">
          {/* Payment Due Reminder or Settled Banner + WhatsApp Contact */}
          {totals.due > 0 ? (
            <div className="rounded-3xl bg-white border border-red-200/80 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3.5 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-red-50 text-red-600 flex items-center justify-center shrink-0">
                  <AlertCircle className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-900">
                    {t('clientPortal.dueReminderTitle')}
                  </p>
                  <p className="text-sm text-slate-700 mt-0.5">
                    {t('clientPortal.dueReminderText', {
                      amount: formatMoney(totals.due, primaryCurrency),
                      count: totals.dueInvoicesCount,
                    })}
                  </p>
                  {totals.oldestDueDate && (
                    <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                      {t('clientPortal.oldestDueHint', {
                        date: formatDisplayDate(totals.oldestDueDate),
                      })}
                    </p>
                  )}
                </div>
              </div>

              {whatsappContactUrl && (
                <a
                  href={whatsappContactUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-full bg-[#25D366] hover:bg-[#1EBE5D] text-white text-xs sm:text-sm font-bold transition-colors whitespace-nowrap shrink-0"
                >
                  <WhatsAppIcon className="w-4 h-4" />
                  {t('clientPortal.whatsappContactBtn')}
                </a>
              )}
            </div>
          ) : (
            <div className="rounded-3xl bg-white border border-emerald-200/70 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <p className="text-sm font-semibold text-emerald-800">
                  {t('clientPortal.settledNotice')}
                </p>
              </div>
              {whatsappContactUrl && (
                <a
                  href={whatsappContactUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-full bg-[#25D366] hover:bg-[#1EBE5D] text-white text-xs sm:text-sm font-bold transition-colors whitespace-nowrap shrink-0"
                >
                  <WhatsAppIcon className="w-4 h-4" />
                  {t('clientPortal.whatsappContactBtn')}
                </a>
              )}
            </div>
          )}

          {/* 3-Column Financial Summary Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="rounded-3xl bg-white border border-slate-200/80 p-5">
              <p className="text-xs font-medium text-slate-500">{t('statement.totalBilled')}</p>
              <p className="text-2xl font-extrabold font-mono text-slate-900 tabular-nums mt-1">
                {formatMoney(totals.billed, primaryCurrency)}
              </p>
            </div>
            <div className="rounded-3xl bg-white border border-emerald-200/70 p-5">
              <p className="text-xs font-medium text-emerald-800">{t('statement.totalPaid')}</p>
              <p className="text-2xl font-extrabold font-mono text-emerald-700 tabular-nums mt-1">
                {formatMoney(totals.paid, primaryCurrency)}
              </p>
            </div>
            <div
              className={`rounded-3xl bg-white border p-5 ${
                totals.due > 0 ? 'border-red-200/80' : 'border-slate-200/80'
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
                  <span className="text-xs font-semibold text-red-700 tabular-nums">
                    {t('statement.dueCountHint', { count: totals.dueInvoicesCount })}
                  </span>
                )}
              </div>
              <p
                className={`text-2xl font-extrabold font-mono tabular-nums mt-1 ${
                  totals.due > 0 ? 'text-red-600' : 'text-emerald-700'
                }`}
              >
                {formatMoney(totals.due, primaryCurrency)}
              </p>
            </div>
          </div>

          {/* 3-Tab Payment Statement Card */}
          <div className="rounded-3xl bg-white border border-slate-200/80 overflow-hidden">
            <div className="px-5 sm:px-6 pt-5 pb-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <div
                data-segmented="true"
                className="inline-flex flex-wrap p-1 rounded-2xl sm:rounded-full bg-[#F4F5F7] gap-1"
              >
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

              {activeTab === 'statement' && bankLedgerEntries.length > 0 && (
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
              )}
            </div>

            <div className="p-5 sm:p-6">
              {activeTab === 'invoices' ? (
                clientInvoices.length === 0 ? (
                  <div className="py-12 text-center text-sm text-slate-500">
                    {t('clientPortal.noInvoicesYet')}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[640px] border-collapse text-xs sm:text-sm">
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
                              <td className="py-3 px-2 whitespace-nowrap">{renderStatusText(inv)}</td>
                              <td className="py-3 pl-2 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => setViewingInvoice(inv)}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#111216] hover:bg-slate-800 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                                >
                                  <FileText className="w-3 h-3" />
                                  {t('clientPortal.viewInvoiceBtn')}
                                </button>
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
                            <td className="py-3 px-2 text-slate-500 max-w-[180px] truncate">
                              {payment.reference || payment.note || '—'}
                            </td>
                            <td className="py-3 px-2 text-right font-mono font-bold text-emerald-700 tabular-nums whitespace-nowrap">
                              {formatMoney(payment.amount, inv.currency)}
                            </td>
                            <td className="py-3 pl-2 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => setViewingReceipt({ invoice: inv, payment })}
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-blue-50 hover:bg-blue-100 text-[#1677FF] text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                              >
                                <Receipt className="w-3.5 h-3.5" />
                                {t('clientPortal.viewReceiptBtn')}
                              </button>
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
                                onClick={() =>
                                  setViewingReceipt({
                                    invoice: entry.invoice,
                                    payment: entry.payment!,
                                  })
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-blue-50 hover:bg-blue-100 text-[#1677FF] text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                              >
                                <Receipt className="w-3 h-3" />
                                {t('statement.slipBtn')}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setViewingInvoice(entry.invoice)}
                                title={t('clientPortal.viewInvoiceBtn')}
                                aria-label={t('clientPortal.viewInvoiceBtn')}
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
              )}
            </div>
          </div>
        </div>
      </main>

      {/* Hidden Printable / Exportable White-Paper Client Account Statement */}
      <div
        aria-hidden="true"
        className={
          viewingInvoice || viewingReceipt
            ? 'hidden no-print'
            : 'print-only-sheet fixed -left-[9999px] top-0 w-[780px] pointer-events-none'
        }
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

      {/* Read-Only Invoice View / PDF Modal */}
      {viewingInvoice && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
          <div className="bg-[#F4F5F7] w-full max-w-4xl rounded-[28px] shadow-2xl max-h-[94vh] flex flex-col overflow-hidden">
            <div className="no-print px-5 py-4 bg-white border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-base font-bold text-slate-900 truncate">
                  {viewingInvoice.invoiceNumber}
                </h2>
                <p className="text-xs text-slate-500 truncate">
                  {formatDisplayDate(viewingInvoice.issueDate)} ·{' '}
                  {formatMoney(viewingInvoice.totalAmount, viewingInvoice.currency)}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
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
                  disabled={viewingInvoicePdf}
                  onClick={() => void handleDownloadViewedInvoicePdf()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  {viewingInvoicePdf ? t('details.exporting') : t('details.downloadPdf')}
                </button>
                <button
                  type="button"
                  onClick={() => setViewingInvoice(null)}
                  aria-label={t('common.close')}
                  className="p-2 rounded-full text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="overflow-y-auto flex-1 p-4 sm:p-6">
              <div ref={invoiceModalSheetRef} className="print-only-sheet max-w-[760px] mx-auto shadow-sm rounded-2xl">
                <InvoiceSheet
                  invoice={viewingInvoice}
                  profile={profileById.get(viewingInvoice.profileId) || businessProfile}
                  client={client}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Read-Only Payment Receipt Modal */}
      {viewingReceipt && (
        <PaymentReceiptModal
          invoice={viewingReceipt.invoice}
          payment={viewingReceipt.payment}
          allClientInvoices={clientInvoices}
          profile={profileById.get(viewingReceipt.invoice.profileId) || businessProfile}
          client={client}
          onClose={() => setViewingReceipt(null)}
          onNotify={notify}
        />
      )}

      {toast && (
        <div className="no-print fixed bottom-6 right-6 z-[70] flex items-center gap-3 px-4 py-3 rounded-2xl shadow-xl text-sm font-medium text-white bg-[#111216] border border-white/10">
          <span>{toast}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label={t('common.close')}
            className="text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Eye,
  FileText,
  Layers,
  Package,
  Pencil,
  Plus,
  Receipt,
  StickyNote,
  Trash2,
} from 'lucide-react';
import {
  BusinessProfile,
  CatalogItem,
  ClientRecord,
  CURRENCY_META,
  CurrencyCode,
  DocumentType,
  formatMoney,
  getInvoicePaidAmount,
  InvoiceLineItem,
  InvoicePaymentMethod,
  InvoiceRecord,
  InvoiceStatus,
  roundCurrency,
  TemplateId,
} from '../types/invoice';
import { InvoiceInput } from '../lib/dataService';
import { InvoiceSheet, TEMPLATE_OPTIONS } from './InvoiceTemplates';
import { useLanguage } from '../lib/i18n';
import { getClientDotClass, PrettySelect } from './PrettySelect';

interface InvoiceBuilderModalProps {
  open: boolean;
  editingInvoice: InvoiceRecord | null;
  initialDocType?: DocumentType;
  profiles: BusinessProfile[];
  clients: ClientRecord[];
  items: CatalogItem[];
  defaultCurrency: CurrencyCode;
  defaultTemplate: TemplateId;
  invoicePrefix: string;
  defaultTaxRate: number;
  existingCount: number;
  onClose: () => void;
  onSave: (input: InvoiceInput, id?: string) => Promise<void>;
  onQuickCreateClient: () => void;
  onQuickCreateProfile: () => void;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function plusDaysIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export function InvoiceBuilderModal({
  open,
  editingInvoice,
  initialDocType = 'invoice',
  profiles,
  clients,
  items,
  defaultCurrency,
  defaultTemplate,
  invoicePrefix,
  defaultTaxRate,
  existingCount,
  onClose,
  onSave,
  onQuickCreateClient,
  onQuickCreateProfile,
}: InvoiceBuilderModalProps) {
  const { t, lang } = useLanguage();
  const [docType, setDocType] = useState<DocumentType>(initialDocType);
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [profileId, setProfileId] = useState('');
  const [clientId, setClientId] = useState('');
  const [issueDate, setIssueDate] = useState(todayIso());
  const [dueDate, setDueDate] = useState(plusDaysIso(15));
  const [currency, setCurrency] = useState<CurrencyCode>(defaultCurrency);
  const [templateId, setTemplateId] = useState<TemplateId>(defaultTemplate);
  const [taxRate, setTaxRate] = useState<number>(defaultTaxRate);
  const [discountAmount, setDiscountAmount] = useState<number>(0);
  const [advancePaid, setAdvancePaid] = useState<number>(0);
  const [initialPaymentMethod, setInitialPaymentMethod] = useState<InvoicePaymentMethod>('cash');
  const [notes, setNotes] = useState('');
  const [lineItems, setLineItems] = useState<InvoiceLineItem[]>([
    { name: '', description: '', quantity: 1, unitPrice: 0, lineTotal: 0 },
  ]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [clientFieldError, setClientFieldError] = useState(false);
  const [mobileTab, setMobileTab] = useState<'form' | 'preview'>('form');
  const [expandedDescRows, setExpandedDescRows] = useState<Set<number>>(() => new Set());
  const prevClientIdsRef = useRef<Set<string>>(new Set());
  const wasOpenRef = useRef(false);

  const hasExistingPaymentReceipts = Boolean(
    editingInvoice?.payments && editingInvoice.payments.length > 0
  );

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    const justOpened = !wasOpenRef.current;
    wasOpenRef.current = true;
    prevClientIdsRef.current = new Set(clients.map((c) => c.id));
    if (!justOpened && !editingInvoice) {
      return;
    }
    setError('');
    setClientFieldError(false);
    setMobileTab('form');
    setExpandedDescRows(new Set());
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    if (editingInvoice) {
      setDocType(editingInvoice.docType);
      setInvoiceNumber(editingInvoice.invoiceNumber);
      setProfileId(editingInvoice.profileId);
      setClientId(editingInvoice.clientId);
      setIssueDate(editingInvoice.issueDate);
      setDueDate(editingInvoice.dueDate);
      setCurrency(editingInvoice.currency);
      setTemplateId(editingInvoice.templateId);
      setTaxRate(editingInvoice.taxRate);
      setDiscountAmount(editingInvoice.discountAmount);
      setAdvancePaid(getInvoicePaidAmount(editingInvoice));
      setInitialPaymentMethod('cash');
      setNotes(editingInvoice.notes);
      setLineItems(
        editingInvoice.lineItems.length > 0
          ? editingInvoice.lineItems.map((li) => ({ ...li }))
          : [{ name: '', description: '', quantity: 1, unitPrice: 0, lineTotal: 0 }]
      );
    } else {
      const nextNum = 1001 + existingCount;
      const prefix = initialDocType === 'estimate' ? 'EST-' : invoicePrefix || 'INV-';
      setDocType(initialDocType);
      setInvoiceNumber(`${prefix}${nextNum}`);
      setProfileId(profiles[0]?.id || '');
      setClientId('');
      setIssueDate(todayIso());
      setDueDate(plusDaysIso(15));
      setCurrency(defaultCurrency);
      setTemplateId(defaultTemplate);
      setTaxRate(defaultTaxRate);
      setDiscountAmount(0);
      setAdvancePaid(0);
      setInitialPaymentMethod('cash');
      setNotes('');
      setLineItems([{ name: '', description: '', quantity: 1, unitPrice: 0, lineTotal: 0 }]);
    }
  }, [
    open,
    editingInvoice,
    initialDocType,
    defaultCurrency,
    defaultTemplate,
    invoicePrefix,
    defaultTaxRate,
    existingCount,
  ]);

  useEffect(() => {
    if (open && !profileId && profiles[0]) {
      setProfileId(profiles[0].id);
    }
  }, [open, profileId, profiles]);

  useEffect(() => {
    if (!open) return;
    const prevIds = prevClientIdsRef.current;
    const newlyAdded = clients.find((c) => !prevIds.has(c.id));
    prevClientIdsRef.current = new Set(clients.map((c) => c.id));
    if (newlyAdded) {
      setClientId(newlyAdded.id);
      setClientFieldError(false);
    }
  }, [open, clients]);

  const totals = useMemo(() => {
    const subtotal = lineItems.reduce((sum, li) => {
      const qty = Number(li.quantity) || 0;
      const price = Number(li.unitPrice) || 0;
      return sum + qty * price;
    }, 0);
    const roundedSub = Math.round(subtotal * 100) / 100;
    const taxAmount = Math.round(roundedSub * ((Number(taxRate) || 0) / 100) * 100) / 100;
    const disc = Number(discountAmount) || 0;
    const totalAmount = Math.max(0, Math.round((roundedSub + taxAmount - disc) * 100) / 100);
    return { subtotal: roundedSub, taxAmount, totalAmount };
  }, [lineItems, taxRate, discountAmount]);

  const safeAdvancePaid = useMemo(() => {
    const raw = Math.max(0, roundCurrency(Number(advancePaid) || 0));
    return Math.min(totals.totalAmount, raw);
  }, [advancePaid, totals.totalAmount]);

  const paymentDerivedStatus: InvoiceStatus = useMemo(() => {
    if (totals.totalAmount > 0 && safeAdvancePaid >= totals.totalAmount) return 'paid';
    if (safeAdvancePaid > 0) return 'partial';
    return 'unpaid';
  }, [safeAdvancePaid, totals.totalAmount]);

  const displayStatus: InvoiceStatus = useMemo(() => {
    if (!hasExistingPaymentReceipts && safeAdvancePaid === 0 && (editingInvoice?.status === 'draft' || (!editingInvoice && docType === 'estimate'))) {
      return 'draft';
    }
    return paymentDerivedStatus;
  }, [hasExistingPaymentReceipts, safeAdvancePaid, editingInvoice, docType, paymentDerivedStatus]);

  const balanceDuePreview = useMemo(
    () => Math.max(0, roundCurrency(totals.totalAmount - safeAdvancePaid)),
    [totals.totalAmount, safeAdvancePaid]
  );

  const handleAdvancePaidChange = (rawValue: number) => {
    const clean = Math.max(0, Math.min(totals.totalAmount, roundCurrency(Number(rawValue) || 0)));
    setAdvancePaid(clean);
  };

  const selectedProfile = useMemo(
    () => profiles.find((p) => p.id === profileId),
    [profiles, profileId]
  );

  const selectedClient = useMemo(
    () => clients.find((c) => c.id === clientId),
    [clients, clientId]
  );

  const previewInvoice: InvoiceRecord = useMemo(() => {
    const cleanLines: InvoiceLineItem[] = lineItems
      .filter((li) => li.name.trim().length > 0 || (Number(li.unitPrice) || 0) > 0)
      .map((li, idx) => {
        const qty = Number(li.quantity) || 0;
        const unit = Number(li.unitPrice) || 0;
        return {
          id: li.id || `preview-${idx}`,
          itemId: li.itemId,
          name: li.name.trim() || t('builder.itemPlaceholder'),
          description: li.description.trim(),
          quantity: qty,
          unitPrice: unit,
          lineTotal: Math.round(qty * unit * 100) / 100,
        };
      });

    return {
      id: editingInvoice?.id || 'live-preview',
      invoiceNumber: invoiceNumber.trim() || (docType === 'estimate' ? 'EST-1001' : 'INV-1001'),
      docType,
      clientId: selectedClient?.id || '',
      clientName: selectedClient?.name || t('builder.client'),
      profileId: selectedProfile?.id || '',
      profileName: selectedProfile?.name || t('builder.profile'),
      issueDate: issueDate || todayIso(),
      dueDate: dueDate || issueDate || todayIso(),
      currency,
      status: displayStatus,
      templateId,
      subtotal: totals.subtotal,
      taxRate: Math.max(0, Math.min(100, Number(taxRate) || 0)),
      taxAmount: totals.taxAmount,
      discountAmount: Math.max(0, Number(discountAmount) || 0),
      totalAmount: totals.totalAmount,
      paidAmount: safeAdvancePaid,
      payments: editingInvoice?.payments,
      notes: notes.trim(),
      shareToken: editingInvoice?.shareToken,
      lineItems:
        cleanLines.length > 0
          ? cleanLines
          : [
              {
                id: 'preview-empty',
                name: t('builder.itemPlaceholder'),
                description: '',
                quantity: 1,
                unitPrice: 0,
                lineTotal: 0,
              },
            ],
      createdAt: editingInvoice?.createdAt || new Date().toISOString(),
    };
  }, [
    editingInvoice,
    invoiceNumber,
    docType,
    selectedClient,
    selectedProfile,
    issueDate,
    dueDate,
    currency,
    displayStatus,
    templateId,
    totals,
    taxRate,
    discountAmount,
    safeAdvancePaid,
    notes,
    lineItems,
    t,
  ]);

  if (!open) return null;

  const updateLine = (idx: number, patch: Partial<InvoiceLineItem>) => {
    setLineItems((prev) =>
      prev.map((li, i) => {
        if (i !== idx) return li;
        const next = { ...li, ...patch };
        next.lineTotal =
          Math.round((Number(next.quantity) || 0) * (Number(next.unitPrice) || 0) * 100) / 100;
        return next;
      })
    );
  };

  const applyCatalogItem = (idx: number, catalogId: string) => {
    const found = items.find((it) => it.id === catalogId);
    if (!found) return;
    updateLine(idx, {
      itemId: found.id,
      name: found.name,
      description: found.description,
      unitPrice: found.unitPrice,
    });
  };

  const toggleDescRow = (idx: number) => {
    setExpandedDescRows((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) {
        next.delete(idx);
      } else {
        next.add(idx);
      }
      return next;
    });
  };

  const removeLine = (idx: number) => {
    setLineItems((prev) => prev.filter((_, i) => i !== idx));
    setExpandedDescRows((prev) => {
      const next = new Set<number>();
      prev.forEach((rowIdx) => {
        if (rowIdx < idx) next.add(rowIdx);
        else if (rowIdx > idx) next.add(rowIdx - 1);
      });
      return next;
    });
  };

  const submitDocument = async (targetMode: 'issue' | 'draft') => {
    setError('');

    if (!invoiceNumber.trim()) {
      setError('Invoice number is required.');
      setMobileTab('form');
      return;
    }
    const chosenProfile = profiles.find((p) => p.id === profileId);
    if (!chosenProfile) {
      setError('Please select or create a Business Profile first.');
      setMobileTab('form');
      return;
    }
    const chosenClient = clients.find((c) => c.id === clientId);
    if (!chosenClient) {
      setClientFieldError(true);
      setError(t('builder.errSelectClient'));
      setMobileTab('form');
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
      return;
    }
    setClientFieldError(false);
    const validLines = lineItems
      .filter((li) => li.name.trim().length > 0)
      .map((li) => ({
        ...li,
        name: li.name.trim(),
        description: li.description.trim(),
        quantity: Math.max(0.01, Number(li.quantity) || 1),
        unitPrice: Math.max(0, Number(li.unitPrice) || 0),
        lineTotal:
          Math.round(
            Math.max(0.01, Number(li.quantity) || 1) * Math.max(0, Number(li.unitPrice) || 0) * 100
          ) / 100,
      }));
    if (validLines.length === 0) {
      setError('Please add at least one line item with a name.');
      setMobileTab('form');
      return;
    }

    const saveAsDraft = targetMode === 'draft' && !hasExistingPaymentReceipts;
    const finalStatus: InvoiceStatus = saveAsDraft ? 'draft' : paymentDerivedStatus;
    const finalPaidAmount = saveAsDraft ? 0 : safeAdvancePaid;

    setSaving(true);
    try {
      await onSave(
        {
          invoiceNumber: invoiceNumber.trim(),
          docType,
          clientId: chosenClient.id,
          clientName: chosenClient.name,
          profileId: chosenProfile.id,
          profileName: chosenProfile.name,
          issueDate,
          dueDate: dueDate || issueDate,
          currency,
          status: finalStatus,
          templateId,
          taxRate: Math.max(0, Math.min(100, Number(taxRate) || 0)),
          discountAmount: Math.max(0, Number(discountAmount) || 0),
          notes: notes.trim(),
          lineItems: validLines,
          paidAmount: finalPaidAmount,
          initialPayment:
            !hasExistingPaymentReceipts && !saveAsDraft && finalPaidAmount > 0
              ? {
                  amount: finalPaidAmount,
                  paymentDate: issueDate || todayIso(),
                  method: initialPaymentMethod,
                }
              : undefined,
        },
        editingInvoice?.id
      );
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to save invoice.');
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const defaultMode: 'issue' | 'draft' =
      !editingInvoice && docType === 'estimate' && safeAdvancePaid === 0 ? 'draft' : 'issue';
    await submitDocument(defaultMode);
  };

  const statusBadgeLabel =
    displayStatus === 'paid'
      ? t('status.paid')
      : displayStatus === 'partial'
        ? t('status.partial')
        : displayStatus === 'draft'
          ? t('status.draft')
          : t('status.unpaid');
  const statusBadgeClass =
    displayStatus === 'paid'
      ? 'bg-[#22C55E] text-white'
      : displayStatus === 'partial'
        ? 'bg-[#F59E0B] text-white'
        : displayStatus === 'unpaid'
          ? 'bg-[#EF4444] text-white'
          : 'bg-slate-600 text-white';

  return (
    <div className="space-y-5 lg:space-y-6 pb-4">
      {/* Full-Page Header */}
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-blue-200/70 dark:border-blue-500/20">
        <div className="flex items-center gap-3 flex-wrap">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#F4F5F7] hover:bg-blue-50 dark:hover:bg-blue-500/15 text-slate-700 hover:text-[#1677FF] border border-transparent hover:border-blue-200 dark:hover:border-blue-500/30 text-xs sm:text-sm font-semibold transition-colors cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{t('common.back')}</span>
          </button>

          <div className="flex items-center gap-2.5">
            <span
              className={`w-9 h-9 rounded-xl flex items-center justify-center text-white shadow-sm shrink-0 ${
                docType === 'estimate'
                  ? 'bg-gradient-to-br from-violet-600 to-fuchsia-600 shadow-violet-500/25'
                  : 'bg-gradient-to-br from-[#1677FF] to-indigo-600 shadow-blue-500/25'
              }`}
            >
              <Receipt className="w-4 h-4" />
            </span>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
              {editingInvoice
                ? t('builder.editTitle')
                : docType === 'estimate'
                  ? t('builder.createEstimate')
                  : t('builder.createInvoice')}
            </h1>
          </div>

          <div
            data-segmented="true"
            className="inline-flex p-0.5 rounded-full bg-slate-200/80"
          >
            <button
              type="button"
              onClick={() => setDocType('invoice')}
              className={`px-3.5 py-1 rounded-full text-xs font-semibold transition-colors cursor-pointer ${
                docType === 'invoice' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              {t('builder.invoice')}
            </button>
            <button
              type="button"
              onClick={() => setDocType('estimate')}
              className={`px-3.5 py-1 rounded-full text-xs font-semibold transition-colors cursor-pointer ${
                docType === 'estimate' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              {t('builder.estimate')}
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between sm:justify-end gap-2.5 flex-wrap">
          {/* Mobile / Tablet Form <-> Live Preview Switcher */}
          <div
            data-segmented="true"
            className="lg:hidden inline-flex p-0.5 rounded-full bg-slate-200/80"
          >
            <button
              type="button"
              onClick={() => setMobileTab('form')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer ${
                mobileTab === 'form' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              <Pencil className="w-3 h-3" />
              {t('builder.editForm')}
            </button>
            <button
              type="button"
              onClick={() => setMobileTab('preview')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer ${
                mobileTab === 'preview' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              <Eye className="w-3 h-3" />
              {t('builder.livePreview')}
            </button>
          </div>

          <div className="hidden lg:inline-flex items-center gap-2">
            <span
              className={`inline-flex items-center px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap ${statusBadgeClass}`}
            >
              {statusBadgeLabel}
            </span>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-full bg-[#F4F5F7] hover:bg-slate-200/80 text-slate-700 text-sm font-semibold transition-colors cursor-pointer"
            >
              {t('common.cancel')}
            </button>
            {!hasExistingPaymentReceipts && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void submitDocument('draft')}
                className="px-4 py-2 rounded-full bg-amber-50 hover:bg-amber-100/80 dark:bg-amber-500/15 dark:hover:bg-amber-500/25 border border-amber-200 dark:border-amber-500/35 disabled:opacity-60 text-amber-800 dark:text-amber-300 text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
              >
                {t('builder.saveAsDraft')}
              </button>
            )}
            <button
              type="submit"
              form="invoice-builder-form"
              disabled={saving}
              className="px-5 py-2 rounded-full bg-gradient-to-r from-[#1677FF] to-indigo-600 hover:from-[#0E63E0] hover:to-indigo-700 disabled:opacity-60 text-white text-sm font-semibold transition-all shadow-md shadow-blue-500/25 cursor-pointer whitespace-nowrap"
            >
              {saving
                ? t('common.saving')
                : editingInvoice?.status === 'draft'
                  ? t('builder.issueAndSave')
                  : editingInvoice
                    ? t('builder.saveChanges')
                    : t('builder.saveInvoice')}
            </button>
          </div>
        </div>
      </header>

      {/* Split-View Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 xl:gap-6 items-start">
        {/* Left Pane: Full Editing Form */}
        <form
          id="invoice-builder-form"
          onSubmit={handleSubmit}
          className={`${
            mobileTab === 'form' ? 'block' : 'hidden lg:block'
          } lg:col-span-7 space-y-3.5`}
        >
          {error && (
            <div className="px-4 py-3 rounded-2xl bg-red-50 border border-red-200 text-sm text-red-700">
              {error}
            </div>
          )}

          {/* Compact 2-Row Metadata, Dates, Currency & Parties */}
          <section className="rounded-2xl sm:rounded-3xl bg-gradient-to-br from-blue-50/90 via-sky-50/40 to-indigo-50/40 dark:from-[#12223d] dark:via-[#141d31] dark:to-[#181b33] border border-blue-200/80 dark:border-blue-500/30 p-3.5 sm:p-4 space-y-3 shadow-xs">
            {/* Row 1: Invoice No + Issue Date + Due Date + Currency */}
            <div className="grid grid-cols-2 sm:grid-cols-[minmax(0,0.95fr)_minmax(0,1.25fr)_minmax(0,1.25fr)_minmax(0,0.95fr)] gap-2.5">
              <div>
                <label className="block text-[11px] font-bold text-blue-700 dark:text-blue-300 mb-1">
                  {docType === 'estimate' ? t('builder.estimateNo') : t('builder.invoiceNo')}
                </label>
                <input
                  type="text"
                  value={invoiceNumber}
                  onChange={(e) => setInvoiceNumber(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-xl bg-white border border-blue-200/80 dark:border-blue-500/25 focus:border-[#1677FF] text-xs sm:text-sm font-mono font-semibold tabular-nums outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-sky-700 dark:text-sky-300 mb-1">
                  {t('builder.issueDate')}
                </label>
                <input
                  type="date"
                  value={issueDate}
                  onChange={(e) => setIssueDate(e.target.value)}
                  required
                  className="w-full px-2.5 py-2 rounded-xl bg-white border border-sky-200/80 dark:border-sky-500/25 focus:border-sky-500 text-xs sm:text-sm font-mono tabular-nums outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-amber-700 dark:text-amber-300 mb-1">
                  {t('builder.dueDate')}
                </label>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  required
                  className="w-full px-2.5 py-2 rounded-xl bg-white border border-amber-200/80 dark:border-amber-500/25 focus:border-amber-500 text-xs sm:text-sm font-mono tabular-nums outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-emerald-700 dark:text-emerald-300 mb-1">
                  {t('builder.currency')}
                </label>
                <PrettySelect
                  value={currency}
                  onChange={(next) => setCurrency(next as CurrencyCode)}
                  ariaLabel={t('builder.currency')}
                  align="right"
                  showTriggerDot
                  triggerClassName="w-full px-2.5 py-2 rounded-xl bg-white hover:border-emerald-300 border border-emerald-200/80 dark:border-emerald-500/25 focus:border-emerald-500 text-xs sm:text-sm text-slate-900"
                  options={(Object.keys(CURRENCY_META) as CurrencyCode[]).map((code) => ({
                    value: code,
                    label: CURRENCY_META[code].label,
                    dotClass:
                      code === 'BDT'
                        ? 'bg-emerald-400'
                        : code === 'USD'
                          ? 'bg-blue-400'
                          : code === 'EUR'
                            ? 'bg-indigo-400'
                            : 'bg-violet-400',
                  }))}
                />
              </div>
            </div>

            {/* Row 2: Business Profile + Client */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-bold text-indigo-700 dark:text-indigo-300">
                    {t('builder.profile')}
                  </label>
                  <button
                    type="button"
                    onClick={onQuickCreateProfile}
                    className="px-2 py-0.5 rounded-full bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-500/15 dark:hover:bg-indigo-500/25 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 transition-colors cursor-pointer"
                  >
                    {t('builder.newProfile')}
                  </button>
                </div>
                <PrettySelect
                  value={profileId}
                  onChange={setProfileId}
                  ariaLabel={t('builder.profile')}
                  placeholder={t('builder.noProfiles')}
                  showTriggerDot
                  triggerClassName="w-full px-3 py-2 rounded-xl bg-white hover:border-indigo-300 border border-indigo-200/80 dark:border-indigo-500/25 focus:border-indigo-500 text-xs sm:text-sm text-slate-900"
                  options={
                    profiles.length > 0
                      ? profiles.map((p) => ({
                          value: p.id,
                          label: p.name,
                          dotClass: 'bg-indigo-400',
                        }))
                      : [{ value: '', label: t('builder.noProfiles'), dotClass: 'bg-[#E5E7EB]' }]
                  }
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-bold text-violet-700 dark:text-violet-300">
                    {t('builder.client')}
                  </label>
                  <button
                    type="button"
                    onClick={onQuickCreateClient}
                    className="px-2 py-0.5 rounded-full bg-violet-50 hover:bg-violet-100 dark:bg-violet-500/15 dark:hover:bg-violet-500/25 text-[11px] font-semibold text-violet-700 dark:text-violet-300 transition-colors cursor-pointer"
                  >
                    {t('builder.newClient')}
                  </button>
                </div>
                <PrettySelect
                  value={clientId}
                  onChange={(next) => {
                    setClientId(next);
                    if (next) {
                      setClientFieldError(false);
                      setError('');
                    }
                  }}
                  ariaLabel={t('builder.client')}
                  placeholder={clients.length > 0 ? t('builder.selectCustomer') : t('builder.noClients')}
                  showTriggerDot
                  searchable={clients.length > 0}
                  searchPlaceholder={t('builder.searchClientPlaceholder')}
                  emptySearchText={t('builder.noMatchingClient')}
                  triggerClassName={`w-full px-3 py-2 rounded-xl bg-white text-xs sm:text-sm text-slate-900 border ${
                    clientFieldError
                      ? 'border-red-500 ring-2 ring-red-500/20'
                      : 'hover:border-violet-300 border-violet-200/80 dark:border-violet-500/25 focus:border-violet-500'
                  }`}
                  options={
                    clients.length > 0
                      ? clients.map((c) => ({
                          value: c.id,
                          label: c.name,
                          sublabel: c.phoneNumber || undefined,
                          searchText: [c.name, c.phoneNumber, c.email].filter(Boolean).join(' '),
                          dotClass: getClientDotClass(c.id || c.name),
                        }))
                      : []
                  }
                />
              </div>
            </div>
          </section>

          {/* Line Items Section (Single-Line Compact Table) */}
          <section className="rounded-3xl bg-gradient-to-br from-indigo-50/70 via-white to-violet-50/45 dark:from-[#191c36] dark:via-[#141929] dark:to-[#1d1730] border border-indigo-200/80 dark:border-indigo-500/30 p-3.5 sm:p-5 space-y-2.5 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-7 h-7 rounded-lg bg-gradient-to-br from-indigo-500 to-violet-600 text-white flex items-center justify-center shadow-xs shrink-0">
                  <Layers className="w-3.5 h-3.5" />
                </span>
                <h2 className="text-sm font-bold text-slate-900">{t('builder.lineItems')}</h2>
                <span className="px-2.5 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-500/20 border border-indigo-200/80 dark:border-indigo-400/30 text-[11px] font-bold text-indigo-700 dark:text-indigo-300 tabular-nums">
                  {t('builder.lineCount', {
                    count:
                      lang === 'bn'
                        ? String(lineItems.length).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)])
                        : lineItems.length,
                  })}
                </span>
              </div>
              <button
                type="button"
                onClick={() =>
                  setLineItems((prev) => [
                    ...prev,
                    { name: '', description: '', quantity: 1, unitPrice: 0, lineTotal: 0 },
                  ])
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-gradient-to-r from-[#1677FF] to-indigo-600 hover:from-[#0E63E0] hover:to-indigo-700 text-white text-xs font-bold shadow-sm shadow-indigo-500/20 transition-all cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                {t('builder.addLine')}
              </button>
            </div>

            {/* Desktop Single-Line Column Headers */}
            <div className="hidden sm:grid sm:grid-cols-[22px_minmax(0,1fr)_58px_92px_82px_28px] xl:grid-cols-[24px_minmax(0,1fr)_68px_112px_94px_30px] gap-2 px-2.5 pt-1 text-[11px] font-bold text-indigo-700/80 dark:text-indigo-300/80">
              <span className="text-center">#</span>
              <span>{t('sheet.item')}</span>
              <span className="text-right">{t('sheet.qty')}</span>
              <span className="text-right">
                {t('sheet.rate')} ({CURRENCY_META[currency].symbol})
              </span>
              <span className="text-right text-emerald-700 dark:text-emerald-300">{t('sheet.amount')}</span>
              <span />
            </div>

            <div className="space-y-1.5">
              {lineItems.map((li, idx) => {
                const descOpen = expandedDescRows.has(idx);
                const hasDesc = li.description.trim().length > 0;
                const pickerItems = items.filter(
                  (it) => it.showInInvoice !== false || it.id === li.itemId
                );
                return (
                  <div
                    key={idx}
                    className="px-2.5 py-2 rounded-xl bg-[#F8F9FB] border border-indigo-200/70 dark:border-indigo-500/20 hover:border-indigo-300 dark:hover:border-indigo-400/40 transition-colors"
                  >
                    <div className="grid grid-cols-12 sm:grid-cols-[22px_minmax(0,1fr)_58px_92px_82px_28px] xl:grid-cols-[24px_minmax(0,1fr)_68px_112px_94px_30px] gap-2 items-center">
                      {/* Index # */}
                      <span className="hidden sm:flex w-5 h-5 mx-auto rounded-full bg-indigo-50 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 items-center justify-center text-[11px] font-mono font-bold tabular-nums">
                        {idx + 1}
                      </span>

                      {/* Item Name + Catalog Picker Button + Description Toggle */}
                      <div className="col-span-10 sm:col-span-1 order-1 sm:order-none flex items-center gap-1.5 min-w-0">
                        {pickerItems.length > 0 && (
                          <PrettySelect
                            value={li.itemId || ''}
                            onChange={(next) => applyCatalogItem(idx, next)}
                            ariaLabel={t('builder.pickItem')}
                            triggerClassName="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/35 hover:border-[#1677FF] text-blue-700 dark:text-blue-300 !justify-center !gap-0 shrink-0"
                            customTrigger={<Package className="w-3.5 h-3.5" />}
                            options={[
                              { value: '', label: t('builder.pickItem'), dotClass: 'bg-[#E5E7EB]' },
                              ...pickerItems.map((it) => {
                                const pricePart = formatMoney(it.unitPrice, currency);
                                const stockQty = Math.round(Number(it.stockQty ?? 0) * 100) / 100;
                                const stockPart = it.trackStock
                                  ? stockQty <= 0
                                    ? ` · ${t('items.outOfStock')}${stockQty < 0 ? ` (${stockQty})` : ''}`
                                    : ` · ${t('items.inStock', { qty: stockQty })}`
                                  : '';
                                return {
                                  value: it.id,
                                  label: it.name,
                                  sublabel: `${pricePart}${stockPart}`,
                                };
                              }),
                            ]}
                          />
                        )}

                        <input
                          type="text"
                          placeholder={t('builder.itemPlaceholder')}
                          value={li.name}
                          onChange={(e) => updateLine(idx, { name: e.target.value })}
                          required
                          className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-xs sm:text-sm text-slate-900 outline-none focus:border-[#1677FF]"
                        />

                        <button
                          type="button"
                          onClick={() => toggleDescRow(idx)}
                          title={t('builder.toggleDesc')}
                          aria-label={t('builder.toggleDesc')}
                          aria-expanded={descOpen}
                          className={`relative w-8 h-8 rounded-lg border flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
                            descOpen || hasDesc
                              ? 'bg-blue-50 border-blue-200 text-[#1677FF]'
                              : 'bg-white border-slate-200 text-slate-400 hover:text-slate-700 hover:border-slate-300'
                          }`}
                        >
                          <FileText className="w-3.5 h-3.5" />
                          {hasDesc && !descOpen && (
                            <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-[#1677FF]" />
                          )}
                        </button>
                      </div>

                      {/* Quantity */}
                      <div className="col-span-3 sm:col-span-1 order-3 sm:order-none">
                        <span className="block sm:hidden text-[10px] font-semibold text-slate-500 mb-0.5">
                          {t('sheet.qty')}
                        </span>
                        <input
                          type="number"
                          min="0.01"
                          step="any"
                          placeholder="1"
                          value={li.quantity}
                          onChange={(e) => updateLine(idx, { quantity: Number(e.target.value) })}
                          className="no-number-spinner w-full px-2 py-1.5 rounded-lg bg-white border border-slate-200 text-xs sm:text-sm font-mono tabular-nums text-right text-slate-900 outline-none focus:border-[#1677FF]"
                        />
                      </div>

                      {/* Rate */}
                      <div className="col-span-5 sm:col-span-1 order-4 sm:order-none">
                        <span className="block sm:hidden text-[10px] font-semibold text-slate-500 mb-0.5">
                          {t('sheet.rate')} ({CURRENCY_META[currency].symbol})
                        </span>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          placeholder="0"
                          value={li.unitPrice}
                          onChange={(e) =>
                            updateLine(idx, { unitPrice: Number(e.target.value) })
                          }
                          className="no-number-spinner w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-xs sm:text-sm font-mono tabular-nums text-right text-slate-900 outline-none focus:border-[#1677FF]"
                        />
                      </div>

                      {/* Line Amount */}
                      <div className="col-span-4 sm:col-span-1 order-5 sm:order-none text-right">
                        <span className="block sm:hidden text-[10px] font-semibold text-slate-500 mb-0.5">
                          {t('sheet.amount')}
                        </span>
                        <div
                          className={`text-xs sm:text-sm font-mono font-bold tabular-nums truncate py-1.5 ${
                            (Number(li.quantity) || 0) * (Number(li.unitPrice) || 0) > 0
                              ? 'text-emerald-700 dark:text-emerald-300'
                              : 'text-slate-900'
                          }`}
                        >
                          {formatMoney(
                            (Number(li.quantity) || 0) * (Number(li.unitPrice) || 0),
                            currency
                          )}
                        </div>
                      </div>

                      {/* Remove Row */}
                      <div className="col-span-2 sm:col-span-1 order-2 sm:order-none flex justify-end">
                        <button
                          type="button"
                          disabled={lineItems.length <= 1}
                          onClick={() => removeLine(idx)}
                          aria-label="Remove line item"
                          className="p-1.5 rounded-full text-slate-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-30 transition-colors cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* On-demand Optional Description */}
                    {descOpen && (
                      <div className="mt-2 sm:pl-[30px] xl:pl-[32px] sm:pr-[36px]">
                        <input
                          type="text"
                          placeholder={t('builder.descPlaceholder')}
                          value={li.description}
                          onChange={(e) => updateLine(idx, { description: e.target.value })}
                          className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-200/80 text-xs text-slate-600 outline-none focus:border-[#1677FF]"
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Compact Side-by-Side Notes & Financial Summary */}
          <section className="rounded-2xl sm:rounded-3xl bg-gradient-to-br from-amber-50/70 via-white to-emerald-50/60 dark:from-[#211c16]/75 dark:via-[#141a27] dark:to-[#102421]/80 border border-emerald-200/75 dark:border-emerald-500/25 p-3.5 sm:p-4 shadow-xs">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5 items-stretch">
              {/* Left: Notes & Payment Terms */}
              <div className="sm:col-span-6 flex flex-col">
                <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-amber-700 dark:text-amber-300 mb-1.5">
                  <StickyNote className="w-3.5 h-3.5" />
                  <span>{t('builder.notes')}</span>
                </label>
                <textarea
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={t('builder.notesPlaceholder')}
                  className="flex-1 w-full px-3 py-2 rounded-xl bg-white border border-amber-200/80 dark:border-amber-500/25 focus:border-amber-500 text-xs sm:text-sm text-slate-800 outline-none resize-none"
                />
              </div>

              {/* Right: Compact Financial Summary */}
              <div className="sm:col-span-6 rounded-2xl bg-gradient-to-b from-blue-50/55 via-white to-emerald-50/45 dark:from-[#142035] dark:via-[#131a29] dark:to-[#102124] p-3 sm:p-3.5 border border-blue-200/80 dark:border-blue-500/30 space-y-2 flex flex-col justify-center">
                <div className="flex items-center justify-between text-xs sm:text-sm text-slate-600">
                  <span>{t('builder.subtotal')}</span>
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                    {formatMoney(totals.subtotal, currency)}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 text-xs sm:text-sm text-slate-600">
                  <label className="whitespace-nowrap text-sky-700 dark:text-sky-300 font-medium">
                    {t('builder.tax')}
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min="0"
                      max="100"
                      step="0.5"
                      value={taxRate}
                      onChange={(e) => setTaxRate(Number(e.target.value))}
                      className="no-number-spinner w-16 sm:w-20 px-2.5 py-1 rounded-lg bg-[#F8F9FB] border border-sky-200/80 dark:border-sky-500/25 text-xs sm:text-sm font-mono text-right tabular-nums outline-none focus:border-sky-500"
                    />
                    <span className="font-mono text-xs text-sky-700 dark:text-sky-300 tabular-nums min-w-[64px] text-right">
                      {formatMoney(totals.taxAmount, currency)}
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 text-xs sm:text-sm text-slate-600">
                  <label className="whitespace-nowrap text-rose-600 dark:text-rose-300 font-medium">
                    {t('builder.discount', { symbol: CURRENCY_META[currency].symbol })}
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={discountAmount}
                    onChange={(e) => setDiscountAmount(Number(e.target.value))}
                    className="no-number-spinner w-24 sm:w-28 px-2.5 py-1 rounded-lg bg-[#F8F9FB] border border-rose-200/80 dark:border-rose-500/25 text-xs sm:text-sm font-mono text-right tabular-nums outline-none focus:border-rose-500"
                  />
                </div>

                <div className="px-3 py-2 rounded-xl bg-blue-50/90 dark:bg-blue-500/15 border border-blue-200/80 dark:border-blue-400/25 flex items-center justify-between text-xs sm:text-sm font-bold text-blue-900 dark:text-blue-200">
                  <span>{t('builder.grandTotal')}</span>
                  <span className="font-mono text-[#1677FF] text-sm sm:text-base tabular-nums">
                    {formatMoney(totals.totalAmount, currency)}
                  </span>
                </div>

                <>
                  <div className="pt-1 flex items-center justify-between gap-2 text-xs sm:text-sm text-slate-700">
                      <label className="whitespace-nowrap font-semibold text-emerald-700 dark:text-emerald-300">
                        {hasExistingPaymentReceipts
                          ? t('builder.paidRecorded')
                          : t('builder.advancePaid', { symbol: CURRENCY_META[currency].symbol })}
                      </label>
                      {hasExistingPaymentReceipts ? (
                        <span className="font-mono font-semibold text-emerald-700 tabular-nums">
                          {formatMoney(safeAdvancePaid, currency)}
                        </span>
                      ) : (
                        <input
                          type="number"
                          min="0"
                          max={totals.totalAmount}
                          step="any"
                          value={advancePaid}
                          onChange={(e) => handleAdvancePaidChange(Number(e.target.value))}
                          className="no-number-spinner w-24 sm:w-28 px-2.5 py-1 rounded-lg bg-[#F8F9FB] border border-emerald-200/80 dark:border-emerald-500/25 text-xs sm:text-sm font-mono text-right tabular-nums outline-none focus:border-emerald-500"
                        />
                      )}
                    </div>

                    {!hasExistingPaymentReceipts && safeAdvancePaid > 0 && (
                      <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
                        <span className="whitespace-nowrap">{t('builder.paymentMethod')}</span>
                        <PrettySelect
                          value={initialPaymentMethod}
                          onChange={(next) =>
                            setInitialPaymentMethod(next as InvoicePaymentMethod)
                          }
                          ariaLabel={t('builder.paymentMethod')}
                          align="right"
                          showTriggerDot
                          triggerClassName="px-2.5 py-1 rounded-lg bg-[#F8F9FB] border border-slate-200 text-xs font-medium text-slate-800 whitespace-nowrap"
                          options={[
                            {
                              value: 'cash',
                              label: t('payments.methodCash'),
                              dotClass: 'bg-[#BBF7D0]',
                            },
                            {
                              value: 'bkash',
                              label: t('payments.methodBkash'),
                              dotClass: 'bg-[#FBCFE8]',
                            },
                            {
                              value: 'nagad',
                              label: t('payments.methodNagad'),
                              dotClass: 'bg-[#FDE047]',
                            },
                            {
                              value: 'bank',
                              label: t('payments.methodBank'),
                              dotClass: 'bg-[#C7D2FE]',
                            },
                            {
                              value: 'card',
                              label: t('payments.methodCard'),
                              dotClass: 'bg-[#E5E7EB]',
                            },
                            {
                              value: 'other',
                              label: t('payments.methodOther'),
                              dotClass: 'bg-[#CBD5E1]',
                            },
                          ]}
                        />
                      </div>
                    )}

                    <div
                      className={`px-3 py-2 rounded-xl border flex items-center justify-between text-xs sm:text-sm font-bold ${
                        balanceDuePreview > 0
                          ? 'bg-red-50/90 dark:bg-red-500/15 border-red-200/80 dark:border-red-400/25'
                          : 'bg-emerald-50/90 dark:bg-emerald-500/15 border-emerald-200/80 dark:border-emerald-400/25'
                      }`}
                    >
                      <span
                        className={
                          balanceDuePreview > 0
                            ? 'text-red-700 dark:text-red-300'
                            : 'text-emerald-800 dark:text-emerald-300'
                        }
                      >
                        {t('builder.totalDue')}
                      </span>
                      <span
                        className={`font-mono tabular-nums ${
                          balanceDuePreview > 0 ? 'text-red-600' : 'text-emerald-700'
                        }`}
                      >
                        {formatMoney(balanceDuePreview, currency)}
                      </span>
                    </div>
                  </>
              </div>
            </div>
          </section>

          {/* Slim Bottom Action Bar */}
          <div className="rounded-2xl bg-gradient-to-r from-blue-50/90 via-indigo-50/60 to-emerald-50/70 dark:from-[#13213a] dark:via-[#161c32] dark:to-[#102421] border border-blue-200/80 dark:border-blue-500/30 px-3.5 sm:px-4 py-3 flex flex-wrap items-center justify-between gap-2.5 shadow-xs">
            <div className="flex flex-col gap-0.5 text-xs sm:text-sm text-slate-600">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-blue-800 dark:text-blue-200">{t('builder.grandTotal')}:</span>
                <span className="font-mono font-extrabold text-[#1677FF] text-base sm:text-lg tabular-nums">
                  {formatMoney(totals.totalAmount, currency)}
                </span>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <span className="font-semibold">{t('builder.totalDue')}:</span>
                <span
                  className={`font-mono font-bold tabular-nums ${
                    balanceDuePreview > 0 ? 'text-red-600' : 'text-emerald-700'
                  }`}
                >
                  {formatMoney(balanceDuePreview, currency)}
                </span>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 ml-auto">
              <span
                className={`inline-flex items-center px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap ${statusBadgeClass}`}
              >
                {statusBadgeLabel}
              </span>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-full bg-[#F4F5F7] hover:bg-slate-200 text-slate-700 text-xs sm:text-sm font-semibold transition-colors cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              {!hasExistingPaymentReceipts && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void submitDocument('draft')}
                  className="px-4 py-2 rounded-full bg-amber-50 hover:bg-amber-100/80 dark:bg-amber-500/15 dark:hover:bg-amber-500/25 border border-amber-200 dark:border-amber-500/35 disabled:opacity-60 text-amber-800 dark:text-amber-300 text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
                >
                  {t('builder.saveAsDraft')}
                </button>
              )}
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 rounded-full bg-gradient-to-r from-[#1677FF] to-indigo-600 hover:from-[#0E63E0] hover:to-indigo-700 disabled:opacity-60 text-white text-xs sm:text-sm font-semibold transition-all shadow-md shadow-blue-500/25 cursor-pointer whitespace-nowrap"
              >
                {saving
                  ? t('common.saving')
                  : editingInvoice?.status === 'draft'
                    ? t('builder.issueAndSave')
                    : editingInvoice
                      ? t('builder.saveChanges')
                      : t('builder.saveInvoice')}
              </button>
            </div>
          </div>
        </form>

        {/* Right Pane: Real-Time Template Preview (Sticky on Desktop) */}
        <aside
          className={`${
            mobileTab === 'preview' ? 'block' : 'hidden lg:block'
          } lg:col-span-5 lg:sticky lg:top-6 rounded-3xl bg-[#F4F5F7] border border-indigo-200/75 dark:border-indigo-500/25 overflow-hidden shadow-xs`}
        >
          <div className="px-4 sm:px-5 py-3.5 border-b border-indigo-200/70 dark:border-indigo-500/25 flex items-center justify-between gap-2 flex-wrap bg-gradient-to-r from-emerald-50/80 via-blue-50/50 to-indigo-50/75 dark:from-[#102421]/80 dark:via-[#141d31] dark:to-[#1a1c36]">
            <div className="inline-flex items-center gap-2 text-xs font-bold text-slate-800">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 ring-4 ring-emerald-500/20 shrink-0" />
              <span>{t('builder.livePreview')}</span>
            </div>

            <div
              data-segmented="true"
              className="inline-flex items-center gap-1 p-0.5 rounded-full bg-slate-200/80 flex-wrap"
            >
              {TEMPLATE_OPTIONS.map((tpl) => {
                const active = templateId === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => setTemplateId(tpl.id)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {t(tpl.nameKey)}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="p-3.5 sm:p-5 lg:max-h-[calc(100vh-11rem)] lg:overflow-y-auto">
            <div className="max-w-2xl mx-auto shadow-sm rounded-2xl">
              <InvoiceSheet
                invoice={previewInvoice}
                profile={selectedProfile}
                client={selectedClient}
                compact
              />
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  Download,
  Edit3,
  Landmark,
  Plus,
  ReceiptText,
  Search,
  ShieldAlert,
  Trash2,
  TrendingDown,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import type { AccountingEntryInput } from '../lib/dataService';
import { useLanguage } from '../lib/i18n';
import {
  AccountingEntryRecord,
  AccountingEntryType,
  CatalogItem,
  ClientRecord,
  CURRENCY_META,
  CurrencyCode,
  formatDisplayDate,
  formatMoney,
  getInvoiceBalanceDue,
  getInvoicePaidAmount,
  InvoicePaymentMethod,
  InvoiceFilters,
  InvoiceRecord,
  isInventoryPurchaseAccountingEntry,
  roundCurrency,
} from '../types/invoice';
import { FilterPopover } from './FilterPopover';
import { PaginationBar } from './PaginationBar';
import { PrettySelect } from './PrettySelect';

const PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const;

const PAYMENT_METHODS: InvoicePaymentMethod[] = [
  'cash',
  'bkash',
  'nagad',
  'bank',
  'card',
  'other',
];

type AccountingTab = 'overview' | 'cashbook' | 'receivables' | 'tax';
type CashbookTypeFilter = 'all' | AccountingEntryType | 'invoice_payment';

const CATEGORY_PRESETS: Record<
  AccountingEntryType,
  Array<{ en: string; bn: string }>
> = {
  expense: [
    { en: 'Inventory Purchase', bn: 'পণ্য ক্রয়' },
    { en: 'Office Rent', bn: 'অফিস ভাড়া' },
    { en: 'Staff Salaries', bn: 'স্টাফ বেতন' },
    { en: 'Utilities & Internet', bn: 'বিদ্যুৎ ও ইন্টারনেট' },
    { en: 'Software & Hosting', bn: 'সফটওয়্যার ও হোস্টিং' },
    { en: 'Marketing & Ads', bn: 'মার্কেটিং ও বিজ্ঞাপন' },
    { en: 'Transport & Delivery', bn: 'যাতায়াত ও ডেলিভারি' },
    { en: 'Other Expense', bn: 'অন্যান্য খরচ' },
  ],
  income: [
    { en: 'Service Commission', bn: 'সার্ভিস কমিশন' },
    { en: 'Consultancy / Bonus', bn: 'পরামর্শ / বোনাস' },
    { en: 'Refund / Cashback', bn: 'রিফান্ড / ক্যাশব্যাক' },
    { en: 'Other Income', bn: 'অন্যান্য আয়' },
  ],
  capital: [
    { en: 'Owner Investment', bn: 'মালিকের মূলধন' },
    { en: 'Partner Equity', bn: 'পার্টনার মূলধন' },
    { en: 'Business Loan', bn: 'ব্যবসায়িক ঋণ' },
  ],
  drawing: [
    { en: 'Owner Withdrawal', bn: 'মালিকের উত্তোলন' },
    { en: 'Profit Distribution', bn: 'মুনাফা উত্তোলন' },
  ],
};

function toLocalIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function escapeCsvCell(val: unknown): string {
  const s = String(val ?? '');
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function downloadCsvFile(filename: string, headers: string[], rows: unknown[][]) {
  const bom = '\uFEFF';
  const csv = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((r) => r.map(escapeCsvCell).join(',')),
  ].join('\r\n');
  const blob = new Blob([bom + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function getMethodLabel(
  method: InvoicePaymentMethod,
  t: ReturnType<typeof useLanguage>['t']
): string {
  switch (method) {
    case 'bkash':
      return t('payments.methodBkash');
    case 'nagad':
      return t('payments.methodNagad');
    case 'bank':
      return t('payments.methodBank');
    case 'card':
      return t('payments.methodCard');
    case 'other':
      return t('payments.methodOther');
    default:
      return t('payments.methodCash');
  }
}

export function AccountingEntryModal({
  open,
  editing,
  defaultCurrency,
  onClose,
  onSave,
}: {
  open: boolean;
  editing: AccountingEntryRecord | null;
  defaultCurrency: CurrencyCode;
  onClose: () => void;
  onSave: (input: AccountingEntryInput, id?: string) => Promise<void>;
}) {
  const { lang, t } = useLanguage();
  const [entryType, setEntryType] = useState<AccountingEntryType>('expense');
  const [category, setCategory] = useState('');
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<CurrencyCode>(defaultCurrency);
  const [paymentMethod, setPaymentMethod] = useState<InvoicePaymentMethod>('cash');
  const [entryDate, setEntryDate] = useState(() => toLocalIsoDate(new Date()));
  const [partyName, setPartyName] = useState('');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    if (editing) {
      setEntryType(editing.entryType);
      setCategory(editing.category);
      setTitle(editing.title);
      setAmount(String(editing.amount));
      setCurrency(editing.currency);
      setPaymentMethod(editing.paymentMethod);
      setEntryDate(editing.entryDate || toLocalIsoDate(new Date()));
      setPartyName(editing.partyName || '');
      setReference(editing.reference || '');
      setNote(editing.note || '');
    } else {
      setEntryType('expense');
      setCategory(lang === 'bn' ? 'অফিস ভাড়া' : 'Office Rent');
      setTitle('');
      setAmount('');
      setCurrency(defaultCurrency);
      setPaymentMethod('cash');
      setEntryDate(toLocalIsoDate(new Date()));
      setPartyName('');
      setReference('');
      setNote('');
    }
  }, [open, editing, defaultCurrency, lang]);

  if (!open) return null;

  const presets = CATEGORY_PRESETS[entryType];

  const handleTypeChange = (nextType: AccountingEntryType) => {
    setEntryType(nextType);
    if (!editing) {
      const firstPreset = CATEGORY_PRESETS[nextType][0];
      if (firstPreset) {
        setCategory(lang === 'bn' ? firstPreset.bn : firstPreset.en);
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmount = Number(amount);
    if (!title.trim()) {
      setError('Description / title is required.');
      return;
    }
    if (!category.trim()) {
      setError('Category is required.');
      return;
    }
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setError('Amount must be greater than zero.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave(
        {
          entryType,
          category: category.trim(),
          title: title.trim(),
          amount: roundCurrency(numericAmount),
          currency,
          paymentMethod,
          entryDate: entryDate || toLocalIsoDate(new Date()),
          partyName: partyName.trim(),
          reference: reference.trim(),
          note: note.trim(),
          linkedItemId: editing?.linkedItemId,
          linkedMovementId: editing?.linkedMovementId,
        },
        editing?.id
      );
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to save transaction.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="bg-white w-full max-w-lg rounded-[28px] shadow-2xl border border-slate-200 overflow-hidden max-h-[92vh] flex flex-col">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
          <h2 className="text-lg font-bold text-slate-900">
            {editing ? t('accounting.modalEditTitle') : t('accounting.modalAddTitle')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="p-2 rounded-full text-slate-400 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto">
          {error && (
            <div className="px-4 py-2.5 rounded-xl bg-red-50 text-red-700 text-xs">{error}</div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5">
              {t('accounting.fieldType')}
            </label>
            <div
              data-segmented="true"
              className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1 rounded-2xl bg-[#F4F5F7]"
            >
              {(
                [
                  { id: 'expense', label: t('accounting.typeExpense') },
                  { id: 'income', label: t('accounting.typeIncome') },
                  { id: 'capital', label: t('accounting.typeCapital') },
                  { id: 'drawing', label: t('accounting.typeDrawing') },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleTypeChange(opt.id)}
                  className={`py-2 px-2 rounded-xl text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                    entryType === opt.id
                      ? 'bg-[#1677FF] text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5">
              {t('accounting.fieldCategory')}
            </label>
            <input
              type="text"
              required
              maxLength={80}
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full px-4 py-2.5 rounded-xl bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-sm outline-none"
            />
            <div className="flex flex-wrap gap-1.5 mt-2">
              {presets.map((p) => {
                const label = lang === 'bn' ? p.bn : p.en;
                const active = category.trim().toLowerCase() === label.toLowerCase();
                return (
                  <button
                    key={p.en}
                    type="button"
                    onClick={() => setCategory(label)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#1677FF] text-white'
                        : 'bg-[#F4F5F7] hover:bg-slate-200 text-slate-700'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5">
              {t('accounting.fieldTitle')}
            </label>
            <input
              type="text"
              required
              maxLength={180}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full px-4 py-2.5 rounded-xl bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-sm outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                {t('accounting.fieldAmount')}
              </label>
              <input
                type="number"
                min="0.01"
                step="any"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-sm font-mono tabular-nums outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                {t('accounting.fieldCurrency')}
              </label>
              <PrettySelect
                value={currency}
                onChange={(v) => setCurrency(v as CurrencyCode)}
                ariaLabel={t('accounting.fieldCurrency')}
                triggerClassName="w-full px-4 py-2.5 rounded-xl bg-[#F4F5F7] hover:bg-slate-200/70 text-sm font-semibold text-slate-900 justify-between"
                options={(Object.keys(CURRENCY_META) as CurrencyCode[]).map((code) => ({
                  value: code,
                  label: CURRENCY_META[code].label,
                }))}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                {t('accounting.fieldMethod')}
              </label>
              <PrettySelect
                value={paymentMethod}
                onChange={(v) => setPaymentMethod(v as InvoicePaymentMethod)}
                ariaLabel={t('accounting.fieldMethod')}
                triggerClassName="w-full px-4 py-2.5 rounded-xl bg-[#F4F5F7] hover:bg-slate-200/70 text-sm font-semibold text-slate-900 justify-between"
                options={PAYMENT_METHODS.map((m) => ({
                  value: m,
                  label: getMethodLabel(m, t),
                }))}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                {t('accounting.fieldDate')}
              </label>
              <input
                type="date"
                required
                value={entryDate}
                onChange={(e) => setEntryDate(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-sm font-mono outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                {t('accounting.fieldParty')}
              </label>
              <input
                type="text"
                maxLength={140}
                value={partyName}
                onChange={(e) => setPartyName(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-sm outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                {t('accounting.fieldReference')}
              </label>
              <input
                type="text"
                maxLength={120}
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-sm font-mono outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5">
              {t('accounting.fieldNote')}
            </label>
            <textarea
              rows={2}
              maxLength={600}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="w-full px-4 py-2.5 rounded-xl bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-sm outline-none resize-none"
            />
          </div>

          <div className="pt-2 flex justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2.5 rounded-full bg-[#F4F5F7] hover:bg-slate-200 text-slate-700 text-sm font-semibold cursor-pointer"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-6 py-2.5 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] disabled:opacity-60 text-white text-sm font-semibold cursor-pointer whitespace-nowrap"
            >
              {saving
                ? t('common.saving')
                : editing
                  ? t('accounting.updateEntryBtn')
                  : t('accounting.saveEntryBtn')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface CashbookRow {
  id: string;
  source: 'entry' | 'invoice_payment';
  date: string;
  createdAt: string;
  kind: AccountingEntryType | 'invoice_payment';
  category: string;
  title: string;
  reference: string;
  party: string;
  method: InvoicePaymentMethod;
  amount: number;
  isInflow: boolean;
  entry?: AccountingEntryRecord;
  invoice?: InvoiceRecord;
}

export const AccountingView = React.memo(function AccountingView({
  invoices,
  items,
  clients,
  entries,
  currency,
  canAccess,
  onSaveEntry,
  onDeleteEntry,
  onOpenClientStatement,
  onCollectInvoicePayment,
  onCollectBulkPayment,
  onViewInvoice,
}: {
  invoices: InvoiceRecord[];
  items: CatalogItem[];
  clients: ClientRecord[];
  entries: AccountingEntryRecord[];
  currency: CurrencyCode;
  canAccess: boolean;
  onSaveEntry: (input: AccountingEntryInput, id?: string) => Promise<void>;
  onDeleteEntry: (entry: AccountingEntryRecord) => void;
  onOpenClientStatement: (clientId: string) => void;
  onCollectInvoicePayment: (invoice: InvoiceRecord) => void;
  onCollectBulkPayment?: (clientId: string) => void;
  onViewInvoice: (invoice: InvoiceRecord) => void;
}) {
  const { lang, t, stripedRows } = useLanguage();
  const [activeTab, setActiveTab] = useState<AccountingTab>('overview');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [timeFrom, setTimeFrom] = useState('');
  const [timeTo, setTimeTo] = useState('');
  const [minAmount, setMinAmount] = useState('');
  const [clientId, setClientId] = useState('');
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<CashbookTypeFilter>('all');
  const [methodFilter, setMethodFilter] = useState<'all' | InvoicePaymentMethod>('all');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(10);
  const [entryModalOpen, setEntryModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<AccountingEntryRecord | null>(null);

  const filterPopoverState = useMemo<InvoiceFilters>(
    () => ({
      search: '',
      status: 'all',
      clientId,
      dateFrom,
      dateTo,
      timeFrom,
      timeTo,
      amount: minAmount,
    }),
    [clientId, dateFrom, dateTo, timeFrom, timeTo, minAmount]
  );

  const clientById = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);

  const selectedClientName = useMemo(() => {
    if (!clientId) return '';
    return (clientById.get(clientId)?.name || '').trim().toLowerCase();
  }, [clientById, clientId]);

  const parsedMinAmount = useMemo(() => {
    if (!minAmount.trim()) return null;
    const n = Number(minAmount);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }, [minAmount]);

  const itemsCostLookup = useMemo(() => {
    const byId = new Map<string, CatalogItem>();
    const byName = new Map<string, CatalogItem>();
    for (const it of items) {
      byId.set(it.id, it);
      if (it.name) {
        byName.set(it.name.trim().toLowerCase(), it);
      }
    }
    return { byId, byName };
  }, [items]);

  const activeCurrencyInvoices = useMemo(
    () =>
      invoices.filter(
        (inv) =>
          inv.currency === currency && inv.docType === 'invoice' && inv.status !== 'draft'
      ),
    [invoices, currency]
  );

  const inDateTimeRange = (dateStr: string, createdAtStr?: string): boolean => {
    const d = (dateStr || createdAtStr || '').slice(0, 10);
    const hasTimeFilter = Boolean(timeFrom || timeTo);
    if (!d) return !dateFrom && !dateTo && !hasTimeFilter;
    if (dateFrom && d < dateFrom) return false;
    if (dateTo && d > dateTo) return false;

    if (hasTimeFilter) {
      if (!createdAtStr || !createdAtStr.includes('T')) return false;
      const created = new Date(createdAtStr);
      if (Number.isNaN(created.getTime())) return false;
      const hh = String(created.getHours()).padStart(2, '0');
      const mm = String(created.getMinutes()).padStart(2, '0');
      const itemTime = `${hh}:${mm}`;

      if (dateFrom && dateTo && dateFrom !== dateTo) {
        if (d === dateFrom && timeFrom && itemTime < timeFrom) return false;
        if (d === dateTo && timeTo && itemTime > timeTo) return false;
      } else {
        if (timeFrom && itemTime < timeFrom) return false;
        if (timeTo && itemTime > timeTo) return false;
      }
    }

    return true;
  };

  const filteredInvoices = useMemo(
    () =>
      activeCurrencyInvoices.filter((inv) => {
        if (clientId && inv.clientId !== clientId) return false;
        if (!inDateTimeRange(inv.issueDate, inv.createdAt)) return false;
        if (parsedMinAmount !== null && Number(inv.totalAmount || 0) < parsedMinAmount) return false;
        return true;
      }),
    [activeCurrencyInvoices, clientId, dateFrom, dateTo, timeFrom, timeTo, parsedMinAmount]
  );

  const filteredEntries = useMemo(
    () =>
      entries.filter((e) => {
        if (e.currency !== currency) return false;
        if (clientId) {
          if (!selectedClientName) return false;
          if ((e.partyName || '').trim().toLowerCase() !== selectedClientName) return false;
        }
        if (!inDateTimeRange(e.entryDate || e.createdAt, e.createdAt)) return false;
        if (parsedMinAmount !== null && Number(e.amount || 0) < parsedMinAmount) return false;
        return true;
      }),
    [entries, currency, clientId, selectedClientName, dateFrom, dateTo, timeFrom, timeTo, parsedMinAmount]
  );

  const normalizedPayments = useMemo(() => {
    const out: Array<{
      id: string;
      invoice: InvoiceRecord;
      amount: number;
      date: string;
      createdAt: string;
      method: InvoicePaymentMethod;
      reference: string;
      note: string;
    }> = [];

    for (const inv of activeCurrencyInvoices) {
      if (clientId && inv.clientId !== clientId) continue;

      if (Array.isArray(inv.payments) && inv.payments.length > 0) {
        for (const p of inv.payments) {
          const pDate = (p.paymentDate || inv.issueDate || p.createdAt).slice(0, 10);
          const pCreatedAt = p.createdAt || inv.createdAt || pDate;
          if (!inDateTimeRange(pDate, pCreatedAt)) continue;
          const amt = roundCurrency(Number(p.amount || 0));
          if (parsedMinAmount !== null && amt < parsedMinAmount) continue;
          out.push({
            id: p.id,
            invoice: inv,
            amount: amt,
            date: pDate,
            createdAt: pCreatedAt,
            method: p.method || 'cash',
            reference: p.receiptNumber || p.reference || '',
            note: p.note || '',
          });
        }
      } else {
        const paid = getInvoicePaidAmount(inv);
        if (
          paid > 0 &&
          inDateTimeRange(inv.issueDate, inv.createdAt) &&
          (parsedMinAmount === null || paid >= parsedMinAmount)
        ) {
          out.push({
            id: `legacy-${inv.id}`,
            invoice: inv,
            amount: paid,
            date: inv.issueDate,
            createdAt: inv.createdAt || inv.issueDate,
            method: 'cash',
            reference: inv.invoiceNumber,
            note: '',
          });
        }
      }
    }
    return out;
  }, [activeCurrencyInvoices, clientId, dateFrom, dateTo, timeFrom, timeTo, parsedMinAmount]);

  const computeInvoiceCogs = (inv: InvoiceRecord): number => {
    let cogs = 0;
    for (const li of inv.lineItems || []) {
      const matched =
        (li.itemId ? itemsCostLookup.byId.get(li.itemId) : undefined) ||
        itemsCostLookup.byName.get((li.name || '').trim().toLowerCase());
      if (matched && (matched.trackStock || Number(matched.costPrice || 0) > 0)) {
        cogs += Number(li.quantity || 0) * Number(matched.costPrice || 0);
      }
    }
    return roundCurrency(cogs);
  };

  const financialSummary = useMemo(() => {
    let invoicedSales = 0;
    let cogs = 0;
    for (const inv of filteredInvoices) {
      invoicedSales += Number(inv.totalAmount || 0);
      cogs += computeInvoiceCogs(inv);
    }
    let cashCollected = 0;
    for (const p of normalizedPayments) {
      cashCollected += p.amount;
    }

    let otherIncome = 0;
    let operatingExpenses = 0;
    let inventoryPurchases = 0;
    let ownerCapital = 0;
    let ownerDrawings = 0;

    for (const e of filteredEntries) {
      const amt = Number(e.amount || 0);
      if (e.entryType === 'income') otherIncome += amt;
      else if (e.entryType === 'expense') {
        if (isInventoryPurchaseAccountingEntry(e)) {
          inventoryPurchases += amt;
        } else {
          operatingExpenses += amt;
        }
      }
      else if (e.entryType === 'capital') ownerCapital += amt;
      else if (e.entryType === 'drawing') ownerDrawings += amt;
    }

    const totalRevenue = roundCurrency(invoicedSales + otherIncome);
    const totalExpensesAndCogs = roundCurrency(operatingExpenses + cogs);
    const netProfit = roundCurrency(totalRevenue - totalExpensesAndCogs);

    return {
      invoicedSales: roundCurrency(invoicedSales),
      otherIncome: roundCurrency(otherIncome),
      totalRevenue,
      cogs: roundCurrency(cogs),
      operatingExpenses: roundCurrency(operatingExpenses),
      inventoryPurchases: roundCurrency(inventoryPurchases),
      totalExpensesAndCogs,
      cashCollected: roundCurrency(cashCollected + otherIncome),
      netProfit,
      ownerCapital: roundCurrency(ownerCapital),
      ownerDrawings: roundCurrency(ownerDrawings),
    };
  }, [filteredInvoices, normalizedPayments, filteredEntries, itemsCostLookup]);

  const walletBalances = useMemo(() => {
    const map = new Map<InvoicePaymentMethod, { inflow: number; outflow: number }>();
    for (const m of PAYMENT_METHODS) {
      map.set(m, { inflow: 0, outflow: 0 });
    }
    for (const p of normalizedPayments) {
      const bucket = map.get(p.method) || map.get('other')!;
      bucket.inflow = roundCurrency(bucket.inflow + p.amount);
    }
    for (const e of filteredEntries) {
      const bucket = map.get(e.paymentMethod) || map.get('other')!;
      if (e.entryType === 'income' || e.entryType === 'capital') {
        bucket.inflow = roundCurrency(bucket.inflow + Number(e.amount || 0));
      } else {
        bucket.outflow = roundCurrency(bucket.outflow + Number(e.amount || 0));
      }
    }
    return PAYMENT_METHODS.map((method) => {
      const b = map.get(method)!;
      return {
        method,
        inflow: b.inflow,
        outflow: b.outflow,
        net: roundCurrency(b.inflow - b.outflow),
      };
    });
  }, [normalizedPayments, filteredEntries]);

  const monthlyTrend = useMemo(() => {
    const anchor = dateTo ? new Date(`${dateTo}T00:00:00`) : new Date();
    const validAnchor = Number.isNaN(anchor.getTime()) ? new Date() : anchor;
    const months: Array<{ key: string; label: string; revenue: number; expense: number }> = [];
    for (let i = 5; i >= 0; i -= 1) {
      const d = new Date(validAnchor.getFullYear(), validAnchor.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const label = d.toLocaleDateString(lang === 'bn' ? 'bn-BD' : 'en-US', {
        month: 'short',
      });
      months.push({ key, label, revenue: 0, expense: 0 });
    }
    const byKey = new Map(months.map((m) => [m.key, m]));

    for (const inv of filteredInvoices) {
      const mk = (inv.issueDate || '').slice(0, 7);
      const slot = byKey.get(mk);
      if (slot) {
        slot.revenue = roundCurrency(slot.revenue + Number(inv.totalAmount || 0));
        slot.expense = roundCurrency(slot.expense + computeInvoiceCogs(inv));
      }
    }
    for (const e of filteredEntries) {
      const mk = (e.entryDate || '').slice(0, 7);
      const slot = byKey.get(mk);
      if (!slot) continue;
      if (e.entryType === 'income') {
        slot.revenue = roundCurrency(slot.revenue + Number(e.amount || 0));
      } else if (e.entryType === 'expense' && !isInventoryPurchaseAccountingEntry(e)) {
        slot.expense = roundCurrency(slot.expense + Number(e.amount || 0));
      }
    }
    const maxVal = Math.max(1, ...months.flatMap((m) => [m.revenue, m.expense]));
    const hasData = months.some((m) => m.revenue > 0 || m.expense > 0);
    return { months, maxVal, hasData };
  }, [filteredInvoices, filteredEntries, dateTo, lang, itemsCostLookup]);

  const cashbookRows = useMemo<CashbookRow[]>(() => {
    const rows: CashbookRow[] = [];
    for (const e of filteredEntries) {
      rows.push({
        id: e.id,
        source: 'entry',
        date: (e.entryDate || e.createdAt).slice(0, 10),
        createdAt: e.createdAt,
        kind: e.entryType,
        category: e.category || 'General',
        title: e.title,
        reference: e.reference || '',
        party: e.partyName || '',
        method: e.paymentMethod,
        amount: Number(e.amount || 0),
        isInflow: e.entryType === 'income' || e.entryType === 'capital',
        entry: e,
      });
    }
    for (const p of normalizedPayments) {
      rows.push({
        id: `pay-${p.id}`,
        source: 'invoice_payment',
        date: p.date,
        createdAt: p.createdAt,
        kind: 'invoice_payment',
        category: t('accounting.typeInvoicePayment'),
        title: `${p.invoice.invoiceNumber} — ${p.invoice.clientName}`,
        reference: p.reference || p.invoice.invoiceNumber,
        party: p.invoice.clientName,
        method: p.method,
        amount: p.amount,
        isInflow: true,
        invoice: p.invoice,
      });
    }
    return rows.sort((a, b) => {
      const cmp = b.date.localeCompare(a.date);
      if (cmp !== 0) return cmp;
      return b.createdAt.localeCompare(a.createdAt);
    });
  }, [filteredEntries, normalizedPayments, t]);

  const filteredCashbookRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return cashbookRows.filter((row) => {
      if (typeFilter !== 'all' && row.kind !== typeFilter) return false;
      if (methodFilter !== 'all' && row.method !== methodFilter) return false;
      if (!q) return true;
      return (
        row.title.toLowerCase().includes(q) ||
        row.category.toLowerCase().includes(q) ||
        row.party.toLowerCase().includes(q) ||
        row.reference.toLowerCase().includes(q)
      );
    });
  }, [cashbookRows, typeFilter, methodFilter, search]);

  const receivablesData = useMemo(() => {
    const todayStr = toLocalIsoDate(new Date());
    const todayMs = Date.parse(`${todayStr}T00:00:00Z`);
    const q = search.trim().toLowerCase();

    const buckets = {
      current: 0,
      days30: 0,
      days60: 0,
      days60Plus: 0,
      totalDue: 0,
    };

    const byClient = new Map<
      string,
      {
        clientId: string;
        clientName: string;
        openInvoices: InvoiceRecord[];
        oldestDueDate: string;
        totalDue: number;
      }
    >();

    for (const inv of activeCurrencyInvoices) {
      if (clientId && inv.clientId !== clientId) continue;
      const due = getInvoiceBalanceDue(inv);
      if (due <= 0) continue;
      if (parsedMinAmount !== null && due < parsedMinAmount) continue;

      const dueDateStr = (inv.dueDate || inv.issueDate || todayStr).slice(0, 10);
      const dueMs = Date.parse(`${dueDateStr}T00:00:00Z`);
      const daysOverdue = Number.isFinite(dueMs)
        ? Math.floor((todayMs - dueMs) / 86_400_000)
        : 0;

      buckets.totalDue = roundCurrency(buckets.totalDue + due);
      if (daysOverdue <= 0) buckets.current = roundCurrency(buckets.current + due);
      else if (daysOverdue <= 30) buckets.days30 = roundCurrency(buckets.days30 + due);
      else if (daysOverdue <= 60) buckets.days60 = roundCurrency(buckets.days60 + due);
      else buckets.days60Plus = roundCurrency(buckets.days60Plus + due);

      const clientName =
        clientById.get(inv.clientId)?.name || inv.clientName || 'Client';
      const existing = byClient.get(inv.clientId);
      if (existing) {
        existing.openInvoices.push(inv);
        existing.totalDue = roundCurrency(existing.totalDue + due);
        if (dueDateStr < existing.oldestDueDate) {
          existing.oldestDueDate = dueDateStr;
        }
      } else {
        byClient.set(inv.clientId, {
          clientId: inv.clientId,
          clientName,
          openInvoices: [inv],
          oldestDueDate: dueDateStr,
          totalDue: due,
        });
      }
    }

    const clientRows = Array.from(byClient.values())
      .filter((row) => !q || row.clientName.toLowerCase().includes(q))
      .sort((a, b) => b.totalDue - a.totalDue);

    return { buckets, clientRows };
  }, [activeCurrencyInvoices, clientById, search, clientId, parsedMinAmount]);

  const taxSummary = useMemo(() => {
    let taxableSubtotal = 0;
    let totalTaxBilled = 0;
    let collectedTax = 0;
    let pendingTax = 0;
    const byRate = new Map<
      number,
      { taxRate: number; count: number; taxableSubtotal: number; taxAmount: number }
    >();

    for (const inv of filteredInvoices) {
      const rate = Number(inv.taxRate || 0);
      const taxAmt = Number(inv.taxAmount || 0);
      const sub = Number(inv.subtotal || 0);
      if (rate <= 0 && taxAmt <= 0) continue;

      taxableSubtotal = roundCurrency(taxableSubtotal + sub);
      totalTaxBilled = roundCurrency(totalTaxBilled + taxAmt);

      const paid = getInvoicePaidAmount(inv);
      const total = Number(inv.totalAmount || 0);
      const paidRatio = total > 0 ? Math.min(1, Math.max(0, paid / total)) : 0;
      const taxPaidPart = roundCurrency(taxAmt * paidRatio);
      collectedTax = roundCurrency(collectedTax + taxPaidPart);
      pendingTax = roundCurrency(pendingTax + Math.max(0, taxAmt - taxPaidPart));

      const slot = byRate.get(rate) || {
        taxRate: rate,
        count: 0,
        taxableSubtotal: 0,
        taxAmount: 0,
      };
      slot.count += 1;
      slot.taxableSubtotal = roundCurrency(slot.taxableSubtotal + sub);
      slot.taxAmount = roundCurrency(slot.taxAmount + taxAmt);
      byRate.set(rate, slot);
    }

    return {
      taxableSubtotal,
      totalTaxBilled,
      collectedTax,
      pendingTax,
      rateRows: Array.from(byRate.values()).sort((a, b) => a.taxRate - b.taxRate),
    };
  }, [filteredInvoices]);

  const pageSizeOptions = useMemo(
    () =>
      PAGE_SIZE_OPTIONS.map((size) => ({
        value: String(size),
        label: t('pagination.perPage', {
          count: lang === 'bn' ? String(size).replace(/[0-9]/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]) : size,
        }),
      })),
    [lang, t]
  );

  const activeTotal =
    activeTab === 'cashbook'
      ? filteredCashbookRows.length
      : activeTab === 'receivables'
        ? receivablesData.clientRows.length
        : 0;
  const safePage = Math.min(page, Math.max(1, Math.ceil(activeTotal / pageSize)));
  const pagedCashbook = filteredCashbookRows.slice((safePage - 1) * pageSize, safePage * pageSize);
  const pagedReceivables = receivablesData.clientRows.slice(
    (safePage - 1) * pageSize,
    safePage * pageSize
  );

  if (!canAccess) {
    return (
      <div className="py-20 px-6 max-w-lg mx-auto text-center">
        <div className="w-14 h-14 rounded-3xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto mb-4">
          <ShieldAlert className="w-7 h-7" />
        </div>
        <h2 className="text-xl font-bold text-slate-900 mb-2">
          {t('accounting.managerOnlyTitle')}
        </h2>
        <p className="text-sm text-slate-500">{t('accounting.managerOnlyDesc')}</p>
      </div>
    );
  }

  const handleExportCsv = () => {
    const today = toLocalIsoDate(new Date());
    downloadCsvFile(
      `accounting-ledger-${currency}-${today}.csv`,
      ['Date', 'Type', 'Category', 'Title', 'Party', 'Method', 'Reference', 'Direction', 'Amount', 'Currency'],
      filteredCashbookRows.map((row) => [
        row.date,
        row.kind,
        row.category,
        row.title,
        row.party,
        row.method,
        row.reference,
        row.isInflow ? 'Inflow' : 'Outflow',
        row.amount,
        currency,
      ])
    );
  };

  return (
    <div className="space-y-7">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl sm:text-[28px] font-bold text-slate-900 tracking-tight">
            {t('accounting.title')}
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            {t('accounting.subtitle')}
            <span className="block sm:inline sm:ml-2 text-xs font-medium text-slate-400">
              • {t('accounting.currencyNotice', { currency: CURRENCY_META[currency].label })}
            </span>
          </p>
        </div>

        <div className="flex items-center gap-2 sm:gap-2.5 flex-nowrap shrink-0 overflow-x-auto max-w-full">
          <FilterPopover
            filters={filterPopoverState}
            clients={clients}
            currency={currency}
            onApply={(patch) => {
              if (patch.dateFrom !== undefined) setDateFrom(patch.dateFrom);
              if (patch.dateTo !== undefined) setDateTo(patch.dateTo);
              if (patch.timeFrom !== undefined) setTimeFrom(patch.timeFrom);
              if (patch.timeTo !== undefined) setTimeTo(patch.timeTo);
              if (patch.amount !== undefined) setMinAmount(patch.amount);
              if (patch.clientId !== undefined) setClientId(patch.clientId);
              setPage(1);
            }}
          />

          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-2.5 rounded-full bg-[#F4F5F7] hover:bg-slate-200 text-slate-800 text-xs sm:text-sm font-semibold cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            {t('accounting.exportCsvBtn')}
          </button>

          <button
            type="button"
            onClick={() => {
              setEditingEntry(null);
              setEntryModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 sm:px-5 py-2.5 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] text-white text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            {t('accounting.addEntryBtn')}
          </button>
        </div>
      </div>

      {/* Top KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 xl:gap-5">
        <div className="rounded-[24px] bg-[#1677FF] text-white p-5 flex flex-col justify-between min-h-[136px]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-blue-100">
              {t('accounting.kpiInvoicedRevenue')}
            </span>
            <div className="w-9 h-9 rounded-full bg-white/20 flex items-center justify-center">
              <ReceiptText className="w-4 h-4 text-white" />
            </div>
          </div>
          <p className="text-xl sm:text-2xl font-extrabold font-mono tabular-nums mt-3 truncate">
            {formatMoney(financialSummary.totalRevenue, currency)}
          </p>
        </div>

        <div className="rounded-[24px] bg-[#F4F5F7] p-5 flex flex-col justify-between min-h-[136px]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">
              {t('accounting.kpiCashCollected')}
            </span>
            <div className="w-9 h-9 rounded-full bg-white flex items-center justify-center">
              <Wallet className="w-4 h-4 text-emerald-600" />
            </div>
          </div>
          <p className="text-xl sm:text-2xl font-extrabold font-mono tabular-nums text-emerald-700 mt-3 truncate">
            {formatMoney(financialSummary.cashCollected, currency)}
          </p>
        </div>

        <div className="rounded-[24px] bg-[#F4F5F7] p-5 flex flex-col justify-between min-h-[136px]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">
              {t('accounting.kpiExpensesCogs')}
            </span>
            <div className="w-9 h-9 rounded-full bg-white flex items-center justify-center">
              <TrendingDown className="w-4 h-4 text-amber-600" />
            </div>
          </div>
          <p className="text-xl sm:text-2xl font-extrabold font-mono tabular-nums text-slate-900 mt-3 truncate">
            {formatMoney(financialSummary.totalExpensesAndCogs, currency)}
          </p>
        </div>

        <div className="rounded-[24px] bg-[#08090C] text-white p-5 flex flex-col justify-between min-h-[136px]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-300">
              {financialSummary.netProfit >= 0
                ? t('accounting.kpiNetProfit')
                : t('accounting.kpiNetLoss')}
            </span>
            <div className="w-9 h-9 rounded-full bg-white/10 flex items-center justify-center">
              {financialSummary.netProfit >= 0 ? (
                <TrendingUp className="w-4 h-4 text-emerald-400" />
              ) : (
                <TrendingDown className="w-4 h-4 text-red-400" />
              )}
            </div>
          </div>
          <p
            className={`text-xl sm:text-2xl font-extrabold font-mono tabular-nums mt-3 truncate ${
              financialSummary.netProfit >= 0 ? 'text-emerald-400' : 'text-red-400'
            }`}
          >
            {formatMoney(financialSummary.netProfit, currency)}
          </p>
        </div>
      </section>

      {/* Main Sub-Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          data-segmented="true"
          className="inline-flex flex-wrap items-center p-1 rounded-2xl sm:rounded-full bg-[#F4F5F7] border border-slate-200/80"
        >
          {(
            [
              { id: 'overview', label: t('accounting.tabOverview') },
              { id: 'cashbook', label: `${t('accounting.tabCashbook')} (${cashbookRows.length})` },
              {
                id: 'receivables',
                label: `${t('accounting.tabReceivables')} (${receivablesData.clientRows.length})`,
              },
              { id: 'tax', label: t('accounting.tabTax') },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
                setPage(1);
              }}
              className={`px-4 py-2 rounded-full text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === tab.id
                  ? 'bg-[#1677FF] text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {(activeTab === 'cashbook' || activeTab === 'receivables') && (
          <div className="flex items-center gap-2 flex-wrap">
            <div className="relative w-48 sm:w-56">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder={t('common.search')}
                className="w-full pl-9 pr-3.5 py-2 rounded-full bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-xs outline-none"
              />
            </div>

            {activeTab === 'cashbook' && (
              <>
                <PrettySelect
                  value={typeFilter}
                  onChange={(v) => {
                    setTypeFilter(v as CashbookTypeFilter);
                    setPage(1);
                  }}
                  ariaLabel={t('accounting.colType')}
                  align="right"
                  triggerClassName="px-3.5 py-2 rounded-full bg-[#F4F5F7] hover:bg-slate-200/80 text-xs font-semibold text-slate-800 whitespace-nowrap"
                  options={[
                    { value: 'all', label: t('accounting.typeAll') },
                    { value: 'expense', label: t('accounting.typeExpense') },
                    { value: 'income', label: t('accounting.typeIncome') },
                    { value: 'invoice_payment', label: t('accounting.typeInvoicePayment') },
                    { value: 'capital', label: t('accounting.typeCapital') },
                    { value: 'drawing', label: t('accounting.typeDrawing') },
                  ]}
                />

                <PrettySelect
                  value={methodFilter}
                  onChange={(v) => {
                    setMethodFilter(v as 'all' | InvoicePaymentMethod);
                    setPage(1);
                  }}
                  ariaLabel={t('accounting.colMethod')}
                  align="right"
                  triggerClassName="px-3.5 py-2 rounded-full bg-[#F4F5F7] hover:bg-slate-200/80 text-xs font-semibold text-slate-800 whitespace-nowrap"
                  options={[
                    { value: 'all', label: t('status.all') },
                    ...PAYMENT_METHODS.map((m) => ({
                      value: m,
                      label: getMethodLabel(m, t),
                    })),
                  ]}
                />
              </>
            )}

            <PrettySelect
              value={String(pageSize)}
              onChange={(next) => {
                setPageSize(Number(next));
                setPage(1);
              }}
              ariaLabel={t('pagination.perPageAria')}
              align="right"
              showTriggerDot
              triggerClassName="px-3.5 py-2 rounded-full bg-[#F4F5F7] hover:bg-slate-200/80 text-xs font-semibold text-slate-800 whitespace-nowrap"
              options={pageSizeOptions}
            />
          </div>
        )}
      </div>

      {/* TAB 1: OVERVIEW & P&L */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Profit & Loss Statement */}
            <div className="lg:col-span-5 rounded-3xl bg-[#F8F9FB] border border-slate-200/80 p-5 sm:p-6 space-y-4">
              <div className="flex items-center gap-2.5 pb-3 border-b border-slate-200/80">
                <div className="w-8 h-8 rounded-xl bg-[#1677FF] text-white flex items-center justify-center">
                  <Landmark className="w-4 h-4" />
                </div>
                <h2 className="text-base font-bold text-slate-900">{t('accounting.pnlTitle')}</h2>
              </div>

              <div className="space-y-2.5 text-sm">
                <div className="flex items-center justify-between py-1">
                  <span className="text-slate-600">{t('accounting.pnlInvoicedSales')}</span>
                  <span className="font-mono font-semibold tabular-nums text-slate-900">
                    {formatMoney(financialSummary.invoicedSales, currency)}
                  </span>
                </div>
                <div className="flex items-center justify-between py-1">
                  <span className="text-slate-600">{t('accounting.pnlOtherIncome')}</span>
                  <span className="font-mono font-semibold tabular-nums text-slate-900">
                    {formatMoney(financialSummary.otherIncome, currency)}
                  </span>
                </div>
                <div className="flex items-center justify-between py-2 border-y border-slate-200/80 font-bold text-slate-900">
                  <span>{t('accounting.pnlGrossIncome')}</span>
                  <span className="font-mono tabular-nums text-[#1677FF]">
                    {formatMoney(financialSummary.totalRevenue, currency)}
                  </span>
                </div>

                <div className="flex items-center justify-between py-1 pt-2">
                  <span className="text-slate-600">{t('accounting.pnlCogs')}</span>
                  <span className="font-mono font-semibold tabular-nums text-amber-700">
                    −{formatMoney(financialSummary.cogs, currency)}
                  </span>
                </div>
                <div className="flex items-center justify-between py-1">
                  <span className="text-slate-600">{t('accounting.pnlOperatingExpense')}</span>
                  <span className="font-mono font-semibold tabular-nums text-amber-700">
                    −{formatMoney(financialSummary.operatingExpenses, currency)}
                  </span>
                </div>
                <div className="flex items-center justify-between py-2 border-y border-slate-200/80 font-bold text-slate-900">
                  <span>{t('accounting.pnlTotalCost')}</span>
                  <span className="font-mono tabular-nums text-red-600">
                    −{formatMoney(financialSummary.totalExpensesAndCogs, currency)}
                  </span>
                </div>

                <div className="flex items-center justify-between py-2.5 px-3.5 rounded-2xl bg-white border border-slate-200/80 font-extrabold text-base">
                  <span className="text-slate-900">{t('accounting.pnlNetProfit')}</span>
                  <span
                    className={`font-mono tabular-nums ${
                      financialSummary.netProfit >= 0 ? 'text-emerald-600' : 'text-red-600'
                    }`}
                  >
                    {formatMoney(financialSummary.netProfit, currency)}
                  </span>
                </div>

                {(financialSummary.inventoryPurchases > 0 ||
                  financialSummary.ownerCapital > 0 ||
                  financialSummary.ownerDrawings > 0) && (
                  <div className="pt-2 space-y-1.5 text-xs text-slate-500">
                    {financialSummary.inventoryPurchases > 0 && (
                      <div className="flex items-center justify-between gap-2">
                        <span>{t('accounting.pnlInventoryPurchases')}</span>
                        <span className="font-mono font-semibold tabular-nums text-slate-700 whitespace-nowrap">
                          {formatMoney(financialSummary.inventoryPurchases, currency)}
                        </span>
                      </div>
                    )}
                    {financialSummary.ownerCapital > 0 && (
                      <div className="flex items-center justify-between gap-2">
                        <span>{t('accounting.pnlOwnerCapital')}</span>
                        <span className="font-mono font-semibold tabular-nums text-slate-700 whitespace-nowrap">
                          +{formatMoney(financialSummary.ownerCapital, currency)}
                        </span>
                      </div>
                    )}
                    {financialSummary.ownerDrawings > 0 && (
                      <div className="flex items-center justify-between gap-2">
                        <span>{t('accounting.pnlOwnerDrawings')}</span>
                        <span className="font-mono font-semibold tabular-nums text-slate-700 whitespace-nowrap">
                          −{formatMoney(financialSummary.ownerDrawings, currency)}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* 6-Month Revenue vs Expense SVG Chart */}
            <div className="lg:col-span-7 rounded-3xl bg-[#F8F9FB] border border-slate-200/80 p-5 sm:p-6 flex flex-col justify-between">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-200/80">
                <h2 className="text-base font-bold text-slate-900">{t('accounting.chartTitle')}</h2>
                <div className="flex items-center gap-4 text-xs font-semibold">
                  <span className="inline-flex items-center gap-1.5 text-slate-700">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#1677FF]" />
                    {t('accounting.chartRevenue')}
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-slate-700">
                    <span className="w-2.5 h-2.5 rounded-xs bg-amber-500" />
                    {t('accounting.chartExpense')}
                  </span>
                </div>
              </div>

              {!monthlyTrend.hasData ? (
                <div className="py-16 text-center text-sm text-slate-500">
                  {t('accounting.chartNoData')}
                </div>
              ) : (
                <div className="pt-5">
                  <svg
                    viewBox="0 0 600 220"
                    className="w-full h-52 overflow-visible"
                    role="img"
                    aria-label={t('accounting.chartTitle')}
                  >
                    {[0.25, 0.5, 0.75, 1].map((step) => {
                      const y = 180 - step * 150;
                      return (
                        <line
                          key={step}
                          x1={20}
                          x2={585}
                          y1={y}
                          y2={y}
                          stroke="#CBD5E1"
                          strokeOpacity={0.35}
                          strokeDasharray="4 4"
                        />
                      );
                    })}
                    <line x1={20} x2={585} y1={180} y2={180} stroke="#94A3B8" strokeOpacity={0.5} />

                    {monthlyTrend.months.map((m, idx) => {
                      const groupWidth = 540 / monthlyTrend.months.length;
                      const cx = 30 + idx * groupWidth + groupWidth / 2;
                      const barW = 20;
                      const revH = Math.max(
                        m.revenue > 0 ? 4 : 0,
                        (m.revenue / monthlyTrend.maxVal) * 148
                      );
                      const expH = Math.max(
                        m.expense > 0 ? 4 : 0,
                        (m.expense / monthlyTrend.maxVal) * 148
                      );
                      return (
                        <g key={m.key}>
                          <rect
                            x={cx - barW - 3}
                            y={180 - revH}
                            width={barW}
                            height={revH}
                            rx={6}
                            fill="#1677FF"
                          >
                            <title>{`${m.label} — ${t('accounting.chartRevenue')}: ${formatMoney(m.revenue, currency)}`}</title>
                          </rect>
                          <rect
                            x={cx + 3}
                            y={180 - expH}
                            width={barW}
                            height={expH}
                            rx={6}
                            fill="#F59E0B"
                          >
                            <title>{`${m.label} — ${t('accounting.chartExpense')}: ${formatMoney(m.expense, currency)}`}</title>
                          </rect>
                          <text
                            x={cx}
                            y={202}
                            textAnchor="middle"
                            fill="#64748B"
                            fontSize="12"
                            fontWeight="600"
                          >
                            {m.label}
                          </text>
                        </g>
                      );
                    })}
                  </svg>

                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 mt-3 pt-3 border-t border-slate-200/70">
                    {monthlyTrend.months.map((m) => {
                      const monthNet = roundCurrency(m.revenue - m.expense);
                      return (
                        <div key={m.key} className="text-center">
                          <p className="text-[11px] font-bold text-slate-500">{m.label}</p>
                          <p className="text-[11px] font-mono font-semibold tabular-nums text-[#1677FF] truncate">
                            +{formatMoney(m.revenue, currency)}
                          </p>
                          <p className="text-[11px] font-mono tabular-nums text-amber-600 truncate">
                            -{formatMoney(m.expense, currency)}
                          </p>
                          <p
                            className={`text-[11px] font-mono font-bold tabular-nums truncate mt-0.5 ${
                              monthNet >= 0 ? 'text-emerald-700' : 'text-red-600'
                            }`}
                            title={monthNet >= 0 ? t('accounting.kpiNetProfit') : t('accounting.kpiNetLoss')}
                          >
                            {monthNet >= 0
                              ? `+${formatMoney(monthNet, currency)}`
                              : `-${formatMoney(Math.abs(monthNet), currency)}`}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Payment Wallets Summary */}
          <div className="space-y-3">
            <h2 className="text-base font-bold text-slate-900">{t('accounting.walletsTitle')}</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
              {walletBalances.map((w) => (
                <div
                  key={w.method}
                  className="rounded-2xl bg-[#F8F9FB] border border-slate-200/80 p-4 space-y-2"
                >
                  <p className="text-xs font-bold text-slate-800">{getMethodLabel(w.method, t)}</p>
                  <p
                    className={`text-lg font-extrabold font-mono tabular-nums truncate ${
                      w.net >= 0 ? 'text-slate-900' : 'text-red-600'
                    }`}
                  >
                    {formatMoney(w.net, currency)}
                  </p>
                  <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500 pt-1 border-t border-slate-200/70">
                    <span className="text-emerald-600">+{formatMoney(w.inflow, currency)}</span>
                    <span className="text-amber-700">-{formatMoney(w.outflow, currency)}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: CASHBOOK & EXPENSES */}
      {activeTab === 'cashbook' && (
        <>
          {pagedCashbook.length === 0 ? (
            <div className="border border-slate-200/80 rounded-3xl py-14 px-6 text-center bg-[#FAFAFB]">
              <p className="text-base font-bold text-slate-900 mb-1">
                {t('accounting.cashbookEmptyTitle')}
              </p>
              <p className="text-sm text-slate-500 mb-5">{t('accounting.cashbookEmptyDesc')}</p>
              <button
                type="button"
                onClick={() => {
                  setEditingEntry(null);
                  setEntryModalOpen(true);
                }}
                className="px-5 py-2.5 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] text-white text-sm font-semibold cursor-pointer"
              >
                {t('accounting.addEntryBtn')}
              </button>
            </div>
          ) : (
            <>
              <div className="w-full overflow-x-auto">
                <table className="w-full min-w-[780px] border-collapse">
                  <thead>
                    <tr className="text-left text-xs font-bold uppercase tracking-wider text-slate-500 border-b border-slate-100">
                      <th className="py-3.5 pl-3 pr-3">{t('accounting.colDate')}</th>
                      <th className="py-3.5 px-3">{t('accounting.colType')}</th>
                      <th className="py-3.5 px-3">{t('accounting.colCategory')}</th>
                      <th className="py-3.5 px-3">{t('accounting.colTitleRef')}</th>
                      <th className="py-3.5 px-3">{t('accounting.colParty')}</th>
                      <th className="py-3.5 px-3">{t('accounting.colMethod')}</th>
                      <th className="py-3.5 px-3 text-right">{t('accounting.colAmount')}</th>
                      <th className="py-3.5 pl-3 pr-3 text-right">{t('common.actions')}</th>
                    </tr>
                  </thead>
                  <tbody
                    data-striped={stripedRows ? 'true' : undefined}
                    className="divide-y divide-slate-100/90 text-sm"
                  >
                    {pagedCashbook.map((row, idx) => {
                      const isShaded = stripedRows && idx % 2 === 1;
                      const typeLabel = t(
                        row.kind === 'invoice_payment'
                          ? 'accounting.typeInvoicePayment'
                          : row.kind === 'income'
                            ? 'accounting.typeIncome'
                            : row.kind === 'capital'
                              ? 'accounting.typeCapital'
                              : row.kind === 'drawing'
                                ? 'accounting.typeDrawing'
                                : 'accounting.typeExpense'
                      );
                      const badgeTone =
                        row.kind === 'invoice_payment'
                          ? 'bg-blue-50 text-[#1677FF]'
                          : row.isInflow
                            ? 'bg-emerald-50 text-emerald-700'
                            : row.kind === 'drawing'
                              ? 'bg-amber-50 text-amber-700'
                              : 'bg-red-50 text-red-700';

                      return (
                        <tr
                          key={row.id}
                          className={`transition-colors ${
                            isShaded
                              ? 'bg-[#F4F7FC] hover:bg-[#EBF2FF]/80'
                              : 'bg-white hover:bg-slate-50/90'
                          }`}
                        >
                          <td
                            className={`py-4 pl-3 pr-3 font-mono text-xs text-slate-600 whitespace-nowrap ${
                              stripedRows ? 'rounded-l-2xl' : ''
                            }`}
                          >
                            {formatDisplayDate(row.date)}
                          </td>
                          <td className="py-4 px-3 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold ${badgeTone}`}
                            >
                              {row.isInflow ? (
                                <ArrowDownLeft className="w-3 h-3" />
                              ) : (
                                <ArrowUpRight className="w-3 h-3" />
                              )}
                              {typeLabel}
                            </span>
                          </td>
                          <td className="py-4 px-3 text-xs font-semibold text-slate-700">
                            {row.category}
                          </td>
                          <td className="py-4 px-3 max-w-[240px]">
                            <p className="font-semibold text-slate-900 truncate">{row.title}</p>
                            {row.reference && (
                              <p className="text-xs font-mono text-slate-400 truncate">
                                {row.reference}
                              </p>
                            )}
                          </td>
                          <td className="py-4 px-3 text-xs text-slate-600">
                            {row.party || '—'}
                          </td>
                          <td className="py-4 px-3 text-xs font-semibold text-slate-700 whitespace-nowrap">
                            {getMethodLabel(row.method, t)}
                          </td>
                          <td
                            className={`py-4 px-3 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                              row.isInflow ? 'text-emerald-600' : 'text-red-600'
                            }`}
                          >
                            {row.isInflow ? '+' : '−'}
                            {formatMoney(row.amount, currency)}
                          </td>
                          <td
                            className={`py-4 pl-3 pr-3 text-right ${
                              stripedRows ? 'rounded-r-2xl' : ''
                            }`}
                          >
                            {row.source === 'entry' && row.entry ? (
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingEntry(row.entry!);
                                    setEntryModalOpen(true);
                                  }}
                                  aria-label={t('common.edit')}
                                  className="w-8 h-8 rounded-full bg-[#F4F5F7] hover:bg-slate-200 text-slate-700 inline-flex items-center justify-center cursor-pointer"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onDeleteEntry(row.entry!)}
                                  aria-label={t('common.delete')}
                                  className="w-8 h-8 rounded-full bg-red-50 hover:bg-red-100 text-red-600 inline-flex items-center justify-center cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : row.invoice ? (
                              <button
                                type="button"
                                onClick={() => onViewInvoice(row.invoice!)}
                                className="px-3 py-1.5 rounded-full bg-[#F4F5F7] hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer whitespace-nowrap"
                              >
                                {t('common.view')}
                              </button>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <PaginationBar
                page={safePage}
                pageSize={pageSize}
                total={filteredCashbookRows.length}
                onPageChange={setPage}
              />
            </>
          )}
        </>
      )}

      {/* TAB 3: RECEIVABLES & AGING */}
      {activeTab === 'receivables' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="rounded-2xl bg-[#08090C] text-white p-4">
              <p className="text-[11px] font-semibold text-slate-300">
                {t('accounting.receivablesTotalDue')}
              </p>
              <p className="text-xl font-extrabold font-mono tabular-nums text-white mt-2 truncate">
                {formatMoney(receivablesData.buckets.totalDue, currency)}
              </p>
              <p className="text-[11px] text-slate-400 mt-1">
                {t('accounting.receivablesClientsCount', {
                  count: receivablesData.clientRows.length,
                })}
              </p>
            </div>

            {(
              [
                {
                  label: t('accounting.receivablesBucketCurrent'),
                  val: receivablesData.buckets.current,
                  tone: 'text-emerald-700',
                },
                {
                  label: t('accounting.receivablesBucket30'),
                  val: receivablesData.buckets.days30,
                  tone: 'text-amber-700',
                },
                {
                  label: t('accounting.receivablesBucket60'),
                  val: receivablesData.buckets.days60,
                  tone: 'text-orange-700',
                },
                {
                  label: t('accounting.receivablesBucket90Plus'),
                  val: receivablesData.buckets.days60Plus,
                  tone: 'text-red-600',
                },
              ] as const
            ).map((b) => (
              <div
                key={b.label}
                className="rounded-2xl bg-[#F8F9FB] border border-slate-200/80 p-4 flex flex-col justify-between"
              >
                <p className="text-[11px] font-semibold text-slate-500">{b.label}</p>
                <p className={`text-lg font-extrabold font-mono tabular-nums mt-2 truncate ${b.tone}`}>
                  {formatMoney(b.val, currency)}
                </p>
              </div>
            ))}
          </div>

          {pagedReceivables.length === 0 ? (
            <div className="border border-slate-200/80 rounded-3xl py-14 px-6 text-center bg-[#FAFAFB]">
              <AlertCircle className="w-8 h-8 text-emerald-600 mx-auto mb-2" />
              <p className="text-base font-bold text-slate-900">{t('accounting.receivablesEmpty')}</p>
            </div>
          ) : (
            <>
              <div className="w-full overflow-x-auto">
                <table className="w-full min-w-[680px] border-collapse">
                  <thead>
                    <tr className="text-left text-xs font-bold uppercase tracking-wider text-slate-500 border-b border-slate-100">
                      <th className="py-3.5 pl-3 pr-3">{t('accounting.receivablesColClient')}</th>
                      <th className="py-3.5 px-3">{t('accounting.receivablesColUnpaidInvoices')}</th>
                      <th className="py-3.5 px-3">{t('accounting.receivablesColOldestDue')}</th>
                      <th className="py-3.5 px-3 text-right">{t('accounting.receivablesColTotalDue')}</th>
                      <th className="py-3.5 pl-3 pr-3 text-right">{t('common.actions')}</th>
                    </tr>
                  </thead>
                  <tbody
                    data-striped={stripedRows ? 'true' : undefined}
                    className="divide-y divide-slate-100/90 text-sm"
                  >
                    {pagedReceivables.map((row, idx) => {
                      const isShaded = stripedRows && idx % 2 === 1;
                      return (
                        <tr
                          key={row.clientId}
                          className={`transition-colors ${
                            isShaded
                              ? 'bg-[#F4F7FC] hover:bg-[#EBF2FF]/80'
                              : 'bg-white hover:bg-slate-50/90'
                          }`}
                        >
                          <td
                            className={`py-4 pl-3 pr-3 font-semibold text-slate-900 ${
                              stripedRows ? 'rounded-l-2xl' : ''
                            }`}
                          >
                            {row.clientName}
                          </td>
                          <td className="py-4 px-3">
                            <div className="flex flex-wrap gap-1.5">
                              {row.openInvoices.slice(0, 3).map((inv) => (
                                <button
                                  key={inv.id}
                                  type="button"
                                  onClick={() => onViewInvoice(inv)}
                                  className="px-2.5 py-0.5 rounded-full bg-blue-50 hover:bg-blue-100 text-[#1677FF] text-xs font-mono font-semibold cursor-pointer"
                                >
                                  {inv.invoiceNumber}
                                </button>
                              ))}
                              {row.openInvoices.length > 3 && (
                                <span className="text-xs text-slate-400 font-semibold px-1">
                                  +{row.openInvoices.length - 3}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-4 px-3 font-mono text-xs text-slate-600 whitespace-nowrap">
                            {formatDisplayDate(row.oldestDueDate)}
                          </td>
                          <td className="py-4 px-3 text-right font-mono font-bold tabular-nums text-red-600 whitespace-nowrap">
                            {formatMoney(row.totalDue, currency)}
                          </td>
                          <td
                            className={`py-4 pl-3 pr-3 text-right ${
                              stripedRows ? 'rounded-r-2xl' : ''
                            }`}
                          >
                            <div className="inline-flex items-center justify-end gap-2">
                              {row.openInvoices.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    row.clientId && onCollectBulkPayment
                                      ? onCollectBulkPayment(row.clientId)
                                      : onCollectInvoicePayment(row.openInvoices[0])
                                  }
                                  className="px-3.5 py-1.5 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                                >
                                  {t('payments.collectBtn')}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onOpenClientStatement(row.clientId)}
                                className="px-3.5 py-1.5 rounded-full bg-[#F4F5F7] hover:bg-slate-200 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
                              >
                                {t('clients.statementBtn')}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <PaginationBar
                page={safePage}
                pageSize={pageSize}
                total={receivablesData.clientRows.length}
                onPageChange={setPage}
              />
            </>
          )}
        </div>
      )}

      {/* TAB 4: TAX / VAT SUMMARY */}
      {activeTab === 'tax' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="rounded-2xl bg-[#F8F9FB] border border-slate-200/80 p-5">
              <p className="text-xs font-semibold text-slate-500">{t('accounting.taxableSubtotal')}</p>
              <p className="text-xl font-extrabold font-mono tabular-nums text-slate-900 mt-2 truncate">
                {formatMoney(taxSummary.taxableSubtotal, currency)}
              </p>
            </div>
            <div className="rounded-2xl bg-[#F8F9FB] border border-slate-200/80 p-5">
              <p className="text-xs font-semibold text-slate-500">{t('accounting.taxCollected')}</p>
              <p className="text-xl font-extrabold font-mono tabular-nums text-[#1677FF] mt-2 truncate">
                {formatMoney(taxSummary.totalTaxBilled, currency)}
              </p>
            </div>
            <div className="rounded-2xl bg-[#F8F9FB] border border-slate-200/80 p-5">
              <p className="text-xs font-semibold text-slate-500">{t('accounting.taxCollectedPaid')}</p>
              <p className="text-xl font-extrabold font-mono tabular-nums text-emerald-700 mt-2 truncate">
                {formatMoney(taxSummary.collectedTax, currency)}
              </p>
            </div>
            <div className="rounded-2xl bg-[#F8F9FB] border border-slate-200/80 p-5">
              <p className="text-xs font-semibold text-slate-500">{t('accounting.taxPending')}</p>
              <p className="text-xl font-extrabold font-mono tabular-nums text-amber-700 mt-2 truncate">
                {formatMoney(taxSummary.pendingTax, currency)}
              </p>
            </div>
          </div>

          <div className="rounded-3xl bg-[#F8F9FB] border border-slate-200/80 p-5 sm:p-6 space-y-4">
            <h2 className="text-base font-bold text-slate-900">{t('accounting.taxRateBreakdown')}</h2>
            {taxSummary.rateRows.length === 0 ? (
              <p className="text-sm text-slate-500 py-6 text-center">{t('accounting.taxNoData')}</p>
            ) : (
              <div className="w-full overflow-x-auto">
                <table className="w-full min-w-[520px] border-collapse">
                  <thead>
                    <tr className="text-left text-xs font-bold uppercase tracking-wider text-slate-500 border-b border-slate-200/80">
                      <th className="py-3 pr-3">{t('accounting.taxRateLabel')}</th>
                      <th className="py-3 px-3 text-right">{t('accounting.taxInvoicesCount')}</th>
                      <th className="py-3 px-3 text-right">{t('accounting.taxableSubtotal')}</th>
                      <th className="py-3 pl-3 text-right">{t('accounting.taxCollected')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/60 text-sm">
                    {taxSummary.rateRows.map((row) => (
                      <tr key={row.taxRate}>
                        <td className="py-3.5 pr-3 font-mono font-bold text-slate-900">
                          {row.taxRate}%
                        </td>
                        <td className="py-3.5 px-3 text-right font-mono tabular-nums text-slate-700">
                          {row.count}
                        </td>
                        <td className="py-3.5 px-3 text-right font-mono tabular-nums text-slate-700">
                          {formatMoney(row.taxableSubtotal, currency)}
                        </td>
                        <td className="py-3.5 pl-3 text-right font-mono font-bold tabular-nums text-[#1677FF]">
                          {formatMoney(row.taxAmount, currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      <AccountingEntryModal
        open={entryModalOpen}
        editing={editingEntry}
        defaultCurrency={currency}
        onClose={() => setEntryModalOpen(false)}
        onSave={onSaveEntry}
      />
    </div>
  );
});

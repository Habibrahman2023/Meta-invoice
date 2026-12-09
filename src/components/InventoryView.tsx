import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeft,
  ArrowRightLeft,
  ArrowUpRight,
  Boxes,
  Calculator,
  Download,
  Eye,
  EyeOff,
  Layers,
  PackagePlus,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import type { InventoryAdjustmentInput, InventoryTransferInput } from '../lib/dataService';
import { TranslationKey, useLanguage } from '../lib/i18n';
import {
  CatalogItem,
  CURRENCY_META,
  CurrencyCode,
  formatDisplayDate,
  formatMoney,
  InventoryMovementRecord,
  InventoryMovementType,
  InvoicePaymentMethod,
} from '../types/invoice';
import {
  DatePresetKey,
  DateRangePicker,
  detectDatePreset,
  formatLocalYmd,
} from './DateRangePicker';
import { PaginationBar } from './PaginationBar';
import { PrettySelect } from './PrettySelect';

const PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const;

type StockFilterMode = 'all' | 'tracked' | 'low' | 'out';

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

const round2 = (n: number): number => Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;

const INVENTORY_RATE_PRESETS: Array<Exclude<DatePresetKey, '' | 'custom'>> = [
  'today',
  'yesterday',
  'day_before_yesterday',
  'this_week',
  'last_week',
  'last_7_days',
  'last_15_days',
  'last_30_days',
  'this_month',
  'last_month',
  'this_year',
  'last_year',
];

type DateRateSource = 'selected_range' | 'latest_day' | 'saved_fallback' | 'none';

export interface DateRateResolution {
  rate: number;
  source: DateRateSource;
  matchedDate: string | null;
  inflowQty: number;
}

const formatShortDateLabel = (ymd: string, lang: 'en' | 'bn'): string => {
  const parts = ymd.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return ymd;
  const [y, m, d] = parts;
  if (m < 1 || m > 12 || d < 1 || d > 31) return ymd;
  const currentYear = new Date().getFullYear();

  if (lang === 'bn') {
    const bnMonths = [
      'জানু',
      'ফেব্রু',
      'মার্চ',
      'এপ্রিল',
      'মে',
      'জুন',
      'জুলাই',
      'আগস্ট',
      'সেপ্টে',
      'অক্টো',
      'নভে',
      'ডিসে',
    ];
    const toBn = (val: number) => String(val).replace(/[0-9]/g, (c) => '০১২৩৪৫৬৭৮৯'[Number(c)]);
    return y !== currentYear
      ? `${toBn(d)} ${bnMonths[m - 1]} ${toBn(y)}`
      : `${toBn(d)} ${bnMonths[m - 1]}`;
  }

  const enMonths = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return y !== currentYear ? `${enMonths[m - 1]} ${d}, ${y}` : `${enMonths[m - 1]} ${d}`;
};

const getLocalHhmm = (isoOrDate?: string): string => {
  if (!isoOrDate || !isoOrDate.includes('T')) return '';
  const dt = new Date(isoOrDate);
  if (Number.isNaN(dt.getTime())) return '';
  return `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
};

const buildDateRangeRateMap = (
  items: CatalogItem[],
  movements: InventoryMovementRecord[],
  dateFrom: string,
  dateTo: string,
  timeFrom = '',
  timeTo = ''
): Map<string, DateRateResolution> => {
  const hasDateBounds = Boolean(dateFrom || dateTo);
  const rawStart = dateFrom || dateTo;
  const rawEnd = dateTo || dateFrom;
  const startDate = rawStart && rawEnd && rawStart > rawEnd ? rawEnd : rawStart;
  const endDate = rawStart && rawEnd && rawStart > rawEnd ? rawStart : rawEnd;
  const hasTimeBounds = Boolean(timeFrom || timeTo);
  const startTime = timeFrom && timeTo && timeFrom > timeTo ? timeTo : timeFrom;
  const endTime = timeFrom && timeTo && timeFrom > timeTo ? timeFrom : timeTo;

  const inRangeBuckets = new Map<string, { qty: number; cost: number }>();
  const dayBucketsByItem = new Map<string, Map<string, { qty: number; cost: number }>>();

  for (const m of movements) {
    const qtyDelta = Number(m.quantityDelta ?? 0);
    if (qtyDelta <= 0) continue;
    if (m.referenceType === 'invoice') continue;

    const unitCost = Number(m.unitCost ?? 0);
    const totalCostRaw = Number(m.totalCost ?? 0);
    const inflowTotalCost = totalCostRaw > 0 ? totalCostRaw : qtyDelta * unitCost;
    if (!(inflowTotalCost > 0)) continue;

    const movDate = String(m.movementDate || m.createdAt || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(movDate)) continue;

    let itemDays = dayBucketsByItem.get(m.itemId);
    if (!itemDays) {
      itemDays = new Map<string, { qty: number; cost: number }>();
      dayBucketsByItem.set(m.itemId, itemDays);
    }
    const prevDay = itemDays.get(movDate) || { qty: 0, cost: 0 };
    prevDay.qty += qtyDelta;
    prevDay.cost += inflowTotalCost;
    itemDays.set(movDate, prevDay);

    const dateMatches = !hasDateBounds || (movDate >= startDate && movDate <= endDate);
    if (!dateMatches) continue;

    if (hasTimeBounds) {
      const hhmm = getLocalHhmm(m.createdAt);
      if (hhmm) {
        if (startTime && hhmm < startTime) continue;
        if (endTime && hhmm > endTime) continue;
      }
    }

    const prevRange = inRangeBuckets.get(m.itemId) || { qty: 0, cost: 0 };
    prevRange.qty += qtyDelta;
    prevRange.cost += inflowTotalCost;
    inRangeBuckets.set(m.itemId, prevRange);
  }

  const result = new Map<string, DateRateResolution>();
  for (const it of items) {
    const inRange = inRangeBuckets.get(it.id);
    if (inRange && inRange.qty > 0 && inRange.cost > 0) {
      result.set(it.id, {
        rate: round2(inRange.cost / inRange.qty),
        source: 'selected_range',
        matchedDate: null,
        inflowQty: round2(inRange.qty),
      });
      continue;
    }

    const itemDays = dayBucketsByItem.get(it.id);
    if (itemDays && itemDays.size > 0) {
      let latestPriorDay: string | null = null;
      let latestOverallDay: string | null = null;
      for (const [day, bucket] of itemDays.entries()) {
        if (!(bucket.qty > 0 && bucket.cost > 0)) continue;
        if (!latestOverallDay || day > latestOverallDay) {
          latestOverallDay = day;
        }
        if ((!endDate || day <= endDate) && (!latestPriorDay || day > latestPriorDay)) {
          latestPriorDay = day;
        }
      }
      const targetDay = latestPriorDay || latestOverallDay;
      if (targetDay) {
        const b = itemDays.get(targetDay)!;
        result.set(it.id, {
          rate: round2(b.cost / b.qty),
          source: 'latest_day',
          matchedDate: targetDay,
          inflowQty: round2(b.qty),
        });
        continue;
      }
    }

    const saved = round2(Number(it.costPrice ?? 0));
    if (saved > 0) {
      result.set(it.id, {
        rate: saved,
        source: 'saved_fallback',
        matchedDate: null,
        inflowQty: 0,
      });
    } else {
      result.set(it.id, {
        rate: 0,
        source: 'none',
        matchedDate: null,
        inflowQty: 0,
      });
    }
  }

  return result;
};

function InventoryRateFilterPopover({
  dateFrom,
  dateTo,
  timeFrom,
  timeTo,
  triggerLabel,
  isNonDefaultActive,
  onApply,
  onResetToToday,
}: {
  dateFrom: string;
  dateTo: string;
  timeFrom: string;
  timeTo: string;
  triggerLabel: string;
  isNonDefaultActive: boolean;
  onApply: (nextFrom: string, nextTo: string, nextTimeFrom: string, nextTimeTo: string) => void;
  onResetToToday: () => void;
}) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [draftFrom, setDraftFrom] = useState(dateFrom);
  const [draftTo, setDraftTo] = useState(dateTo);
  const [draftTimeFrom, setDraftTimeFrom] = useState(timeFrom);
  const [draftTimeTo, setDraftTimeTo] = useState(timeTo);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDraftFrom(dateFrom);
    setDraftTo(dateTo);
    setDraftTimeFrom(timeFrom);
    setDraftTimeTo(timeTo);
  }, [dateFrom, dateTo, timeFrom, timeTo, open]);

  const updatePosition = () => {
    const trigger = triggerRef.current;
    const panel = popoverRef.current;
    if (!trigger || !panel) return;

    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const targetWidth = vw < 640 ? Math.min(vw - 24, 380) : Math.min(vw - 24, 512);

    panel.style.width = `${Math.round(targetWidth)}px`;
    let left = rect.right - targetWidth;
    left = Math.max(12, Math.min(left, vw - targetWidth - 12));

    const top = Math.min(rect.bottom + 10, vh - 120);
    const maxBodyHeight = Math.max(240, vh - top - 72);

    panel.style.left = `${Math.round(left)}px`;
    panel.style.top = `${Math.round(top)}px`;
    panel.style.maxHeight = `${Math.round(vh - top - 16)}px`;

    const scrollBody = panel.querySelector('[data-filter-scroll="true"]') as HTMLElement | null;
    if (scrollBody) {
      scrollBody.style.maxHeight = `${Math.round(maxBodyHeight)}px`;
    }
  };

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    const raf = window.requestAnimationFrame(updatePosition);
    return () => window.cancelAnimationFrame(raf);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (triggerRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const handleReposition = (e: Event) => {
      if (popoverRef.current && e.target instanceof Node && popoverRef.current.contains(e.target)) {
        return;
      }
      updatePosition();
    };

    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    window.addEventListener('scroll', handleReposition, true);
    window.addEventListener('resize', handleReposition);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
      window.removeEventListener('scroll', handleReposition, true);
      window.removeEventListener('resize', handleReposition);
    };
  }, [open]);

  const handleApplyClick = () => {
    if (!draftFrom && !draftTo) {
      onApply('', '', draftTimeFrom, draftTimeTo);
    } else {
      const normFrom = draftFrom || draftTo;
      const normTo = draftTo || draftFrom;
      onApply(normFrom, normTo, draftTimeFrom, draftTimeTo);
    }
    setOpen(false);
  };

  const handleResetClick = () => {
    onResetToToday();
    setOpen(false);
  };

  return (
    <div className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
          isNonDefaultActive
            ? 'bg-[#1677FF] hover:bg-[#0E63E0] text-white'
            : 'bg-[#111216] hover:bg-slate-800 text-white'
        }`}
      >
        <SlidersHorizontal className="w-3.5 h-3.5" />
        <span>{triggerLabel}</span>
      </button>

      {open &&
        createPortal(
          <div
            ref={popoverRef}
            className="fixed z-40 bg-white rounded-3xl border border-slate-200 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-3.5 bg-[#F4F5F7] flex items-center justify-between border-b border-slate-200/70">
              <span className="text-sm font-bold text-slate-900">{t('filter.title')}</span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label={t('common.close')}
                className="p-1 rounded-full text-slate-500 hover:text-slate-900 hover:bg-slate-200/60 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div data-filter-scroll="true" className="p-4 sm:p-5 space-y-4 overflow-y-auto">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold text-slate-600">
                    {t('filter.selectDate')}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setDraftFrom('');
                      setDraftTo('');
                      setDraftTimeFrom('');
                      setDraftTimeTo('');
                    }}
                    className="text-xs font-semibold text-[#1677FF] hover:underline cursor-pointer"
                  >
                    {t('common.clear')}
                  </button>
                </div>
                <DateRangePicker
                  dateFrom={draftFrom}
                  dateTo={draftTo}
                  timeFrom={draftTimeFrom}
                  timeTo={draftTimeTo}
                  presetKeys={INVENTORY_RATE_PRESETS}
                  onChange={(nextFrom, nextTo) => {
                    setDraftFrom(nextFrom);
                    setDraftTo(nextTo);
                  }}
                  onTimeChange={(nextTimeFrom, nextTimeTo) => {
                    setDraftTimeFrom(nextTimeFrom);
                    setDraftTimeTo(nextTimeTo);
                  }}
                />
              </div>

              <div className="pt-1 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={handleApplyClick}
                  className="px-4 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-[#1677FF] text-xs font-bold transition-colors cursor-pointer"
                >
                  {t('common.apply')}
                </button>
                <button
                  type="button"
                  onClick={handleResetClick}
                  className="px-4 py-2 rounded-xl bg-red-50 hover:bg-red-100 text-red-600 text-xs font-bold transition-colors cursor-pointer"
                >
                  {t('common.reset')}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}



const pickBinanceItem = (list: CatalogItem[], preferredId?: string | null): CatalogItem | undefined => {
  if (preferredId) {
    const pref = list.find((i) => i.id === preferredId);
    if (pref && (/binance/i.test(`${pref.name} ${pref.sku || ''}`) || pref.sku === 'BINANCE-USDT')) {
      return pref;
    }
  }
  return (
    list.find((i) => i.sku === 'BINANCE-USDT') ||
    list.find(
      (i) =>
        /binance/i.test(`${i.name} ${i.sku || ''} ${i.category || ''}`) &&
        !/redot|nsave|meta|facebook|\bfb\b/i.test(i.name)
    ) ||
    list.find((i) => (i.unitLabel || '').toUpperCase() === 'USDT')
  );
};

const pickCardItem = (list: CatalogItem[], preferredId?: string | null): CatalogItem | undefined => {
  if (preferredId) {
    const pref = list.find((i) => i.id === preferredId);
    if (pref && (/redot|nsave|card/i.test(`${pref.name} ${pref.sku || ''}`) || pref.sku === 'CARD-USD')) {
      return pref;
    }
  }
  return (
    list.find((i) => i.sku === 'CARD-USD') ||
    list.find(
      (i) =>
        /redot|nsave/i.test(`${i.name} ${i.sku || ''} ${i.category || ''}`) &&
        !/meta|facebook|\bfb\b/i.test(i.name)
    ) ||
    list.find(
      (i) =>
        /card|wallet/i.test(`${i.name} ${i.category || ''}`) &&
        !/binance|meta|facebook|\bfb\b/i.test(i.name)
    )
  );
};

const pickMetaItem = (list: CatalogItem[], excludeIds: string[] = []): CatalogItem | undefined => {
  const pool = list.filter((i) => !excludeIds.includes(i.id));
  return (
    pool.find((i) => i.sku === 'META-USD') ||
    pool.find((i) => /meta|facebook|\bfb\b|ads/i.test(`${i.name} ${i.sku || ''} ${i.category || ''}`)) ||
    pool.find((i) => (i.unitLabel || '').toLowerCase() === 'usd' && !/binance|redot|nsave/i.test(i.name))
  );
};

type WalletPresetKey = 'binance' | 'card' | 'meta';

const buildWalletPresetItem = (key: WalletPresetKey): Omit<CatalogItem, 'id' | 'createdAt'> => {
  if (key === 'binance') {
    return {
      name: 'Binance USDT',
      description: 'Binance P2P USDT Wallet',
      unitPrice: 145,
      unitLabel: 'USDT',
      sku: 'BINANCE-USDT',
      category: 'Ad Dollar',
      costPrice: 0,
      stockQty: 0,
      lowStockAlert: 20,
      trackStock: true,
      showInInvoice: false,
    };
  }
  if (key === 'card') {
    return {
      name: 'nsave / RedotPay USD',
      description: 'nsave & RedotPay Combined Card USD Wallet',
      unitPrice: 145,
      unitLabel: 'USD',
      sku: 'CARD-USD',
      category: 'Ad Dollar',
      costPrice: 0,
      stockQty: 0,
      lowStockAlert: 20,
      trackStock: true,
      showInInvoice: false,
    };
  }
  return {
    name: 'Meta Ads USD',
    description: 'Facebook Meta Ads USD Wallet',
    unitPrice: 145,
    unitLabel: 'USD',
    sku: 'META-USD',
    category: 'Ad Dollar',
    costPrice: 0,
    stockQty: 0,
    lowStockAlert: 20,
    trackStock: true,
    showInInvoice: true,
  };
};

export type StockModalMode = 'standard' | 'binance_buy' | 'binance_to_card' | 'card_to_meta';

export function StockAdjustmentModal({
  open,
  items,
  monthlyRateMap,
  preselectedItemId,
  initialMode,
  currency,
  onClose,
  onSubmit,
  onTransfer,
  onQuickCreateItem,
}: {
  open: boolean;
  items: CatalogItem[];
  monthlyRateMap?: Map<string, DateRateResolution>;
  preselectedItemId?: string | null;
  initialMode?: StockModalMode | 'dollar_calc';
  currency: CurrencyCode;
  onClose: () => void;
  onSubmit: (input: InventoryAdjustmentInput) => Promise<void>;
  onTransfer?: (input: InventoryTransferInput) => Promise<void>;
  onQuickCreateItem?: (data: Omit<CatalogItem, 'id' | 'createdAt'>) => Promise<CatalogItem | undefined>;
}) {
  const { t } = useLanguage();
  const [entryMode, setEntryMode] = useState<StockModalMode>('standard');
  const [itemId, setItemId] = useState('');
  const [movementType, setMovementType] = useState<InventoryMovementType>('purchase');
  const [direction, setDirection] = useState<'in' | 'out'>('in');
  const [quantity, setQuantity] = useState('1');
  const [unitCost, setUnitCost] = useState('0');
  const [movementDate, setMovementDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [referenceLabel, setReferenceLabel] = useState('');
  const [note, setNote] = useState('');
  const [recordExpense, setRecordExpense] = useState(true);
  const [paymentMethod, setPaymentMethod] = useState<InvoicePaymentMethod>('bkash');
  const [partyName, setPartyName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Stage 1: Buy USDT into Binance (BDT + Cashout -> USDT)
  const [bdtPaid, setBdtPaid] = useState('');
  const [buyRate, setBuyRate] = useState('');
  const [manualUsdt, setManualUsdt] = useState('');
  const [usdtAutoMode, setUsdtAutoMode] = useState(true);
  const [cashoutChargeBdt, setCashoutChargeBdt] = useState('');
  const [binanceBuyFeeUsdt, setBinanceBuyFeeUsdt] = useState('0.06');

  // Stage 2 & 3 Transfers: Binance -> Card, Card -> Meta Ads
  const [sourceItemId, setSourceItemId] = useState('');
  const [targetItemId, setTargetItemId] = useState('');
  const [transferQty, setTransferQty] = useState('');
  const [cardTransferFeeUsdt, setCardTransferFeeUsdt] = useState('0.01');
  const [transferMetaPercent, setTransferMetaPercent] = useState('1');
  const [transferOtherFeeUsd, setTransferOtherFeeUsd] = useState('');

  // Inline Quick-Create Wallet / Item
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);
  const [quickCreateTarget, setQuickCreateTarget] = useState<'item' | 'binance' | 'card' | 'meta'>('item');
  const [quickName, setQuickName] = useState('Binance USDT');
  const [quickSellPrice, setQuickSellPrice] = useState('145');
  const [quickUnitLabel, setQuickUnitLabel] = useState('USD');
  const [quickLowAlert, setQuickLowAlert] = useState('20');
  const [quickSaving, setQuickSaving] = useState(false);

  const wasOpenRef = React.useRef(false);
  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;

    setError('');
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    const binanceItem = pickBinanceItem(items, preselectedItemId);
    const cardItem = pickCardItem(items, preselectedItemId);
    const metaItem = pickMetaItem(
      items,
      [binanceItem?.id, cardItem?.id].filter(Boolean) as string[]
    );
    const fallbackItem =
      (preselectedItemId && itemById.get(preselectedItemId)) ||
      binanceItem ||
      items.find((i) => i.trackStock) ||
      items[0];

    const normalizedInitial: StockModalMode | undefined =
      initialMode === 'dollar_calc' ? 'binance_buy' : initialMode;
    const isBinanceLike = Boolean(
      fallbackItem &&
        (/binance/i.test(`${fallbackItem.name} ${fallbackItem.sku || ''}`) ||
          (fallbackItem.unitLabel || '').toUpperCase() === 'USDT')
    );
    const resolvedMode: StockModalMode =
      normalizedInitial || (preselectedItemId && isBinanceLike ? 'binance_buy' : 'standard');

    setEntryMode(resolvedMode);
    if (resolvedMode === 'binance_buy') {
      setItemId(binanceItem?.id || fallbackItem?.id || '');
    } else {
      setItemId(fallbackItem?.id || '');
    }

    setMovementType('purchase');
    setDirection('in');
    setQuantity('1');
    setUnitCost(fallbackItem ? String(Number(fallbackItem.costPrice || 0)) : '0');
    setMovementDate(new Date().toISOString().slice(0, 10));
    setReferenceLabel('');
    setNote('');
    setRecordExpense(true);
    setPaymentMethod('bkash');
    setPartyName('');

    setBdtPaid('');
    setBuyRate('');
    setManualUsdt('');
    setUsdtAutoMode(true);
    setCashoutChargeBdt('');
    setBinanceBuyFeeUsdt('0.06');

    if (resolvedMode === 'binance_to_card') {
      setSourceItemId(binanceItem?.id || fallbackItem?.id || '');
      setTargetItemId(
        cardItem?.id || items.find((i) => i.id !== (binanceItem?.id || fallbackItem?.id))?.id || ''
      );
    } else {
      setSourceItemId(cardItem?.id || '');
      setTargetItemId(
        metaItem?.id || items.find((i) => i.id !== (cardItem?.id || ''))?.id || ''
      );
    }
    setTransferQty('');
    setCardTransferFeeUsdt('0.01');
    setTransferMetaPercent('1');
    setTransferOtherFeeUsd('');

    setQuickCreateOpen(items.length === 0);
    setQuickCreateTarget(
      resolvedMode === 'binance_buy'
        ? 'binance'
        : resolvedMode === 'binance_to_card'
          ? 'card'
          : resolvedMode === 'card_to_meta'
            ? 'meta'
            : 'item'
    );
    setQuickName(
      resolvedMode === 'binance_buy'
        ? 'Binance USDT'
        : resolvedMode === 'binance_to_card'
          ? 'nsave / RedotPay USD'
          : 'Meta Ads USD'
    );
    setQuickSellPrice('145');
    setQuickUnitLabel(resolvedMode === 'binance_buy' ? 'USDT' : 'USD');
    setQuickLowAlert('20');
  }, [open, preselectedItemId, initialMode, items, itemById, t]);

  useEffect(() => {
    if (open && !itemId && items.length > 0) {
      const fallbackItem =
        (preselectedItemId && itemById.get(preselectedItemId)) ||
        items.find((i) => i.trackStock) ||
        items[0];
      if (fallbackItem) {
        setItemId(fallbackItem.id);
        setUnitCost(String(Number(fallbackItem.costPrice || 0)));
      }
    }
  }, [open, itemId, items, itemById, preselectedItemId]);

  const selectedItem = useMemo(() => itemById.get(itemId), [itemById, itemId]);
  const sourceItem = useMemo(() => itemById.get(sourceItemId), [itemById, sourceItemId]);
  const targetItem = useMemo(() => itemById.get(targetItemId), [itemById, targetItemId]);

  const handleSelectItem = (nextId: string) => {
    setItemId(nextId);
    const found = itemById.get(nextId);
    if (found) {
      setUnitCost(String(Number(found.costPrice || 0)));
    }
  };

  // Stage 1: Binance Purchase live computation (BDT + Cashout -> USDT)
  const bdtPaidNum = Math.max(0, Number(bdtPaid) || 0);
  const buyRateNum = Math.max(0, Number(buyRate) || 0);
  const manualUsdtNum = Math.max(0, Number(manualUsdt) || 0);
  const cashoutNum = Math.max(0, Number(cashoutChargeBdt) || 0);
  const binanceFeeNum = Math.max(0, Number(binanceBuyFeeUsdt) || 0);

  const autoUsdtRaw = buyRateNum > 0 ? bdtPaidNum / buyRateNum : 0;
  const autoUsdtDisplay = autoUsdtRaw > 0 ? round2(autoUsdtRaw).toFixed(2) : '';
  const receivedUsdtRaw =
    !usdtAutoMode && manualUsdt.trim() !== '' ? manualUsdtNum : autoUsdtRaw;
  const receivedUsdt = round2(receivedUsdtRaw);
  const netBinanceUsdtRaw = Math.max(0, receivedUsdtRaw - binanceFeeNum);
  const netBinanceUsdt = round2(netBinanceUsdtRaw);
  const totalBdtSpent = bdtPaidNum + cashoutNum;
  const totalBdtRounded = round2(totalBdtSpent);
  const effectiveCostPerUsdt =
    netBinanceUsdtRaw > 0 ? round2(totalBdtSpent / netBinanceUsdtRaw) : 0;

  if (!open) return null;

  const qtyNum = entryMode === 'binance_buy' ? netBinanceUsdt : Math.max(0, Number(quantity) || 0);
  const signedDelta =
    entryMode === 'binance_buy'
      ? netBinanceUsdt
      : movementType === 'purchase' || movementType === 'return'
        ? qtyNum
        : movementType === 'sale'
          ? -qtyNum
          : direction === 'out'
            ? -qtyNum
            : qtyNum;
  const currentStock = Number(selectedItem?.stockQty ?? 0);
  const projectedStock = round2(currentStock + signedDelta);
  const costNum =
    entryMode === 'binance_buy' ? effectiveCostPerUsdt : Math.max(0, Number(unitCost) || 0);
  const purchaseTotal =
    entryMode === 'binance_buy' ? totalBdtRounded : round2(qtyNum * costNum);

  // Stage 2 & 3 Transfers live computation (Binance -> Card OR Card -> Meta Ads)
  const isTransferMode = entryMode === 'binance_to_card' || entryMode === 'card_to_meta';
  const sourceCurrentStock = Number(sourceItem?.stockQty ?? 0);
  const targetCurrentStock = Number(targetItem?.stockQty ?? 0);
  const transferQtyNum = Math.max(0, Number(transferQty) || 0);
  const cardFeeNum = Math.max(0, Number(cardTransferFeeUsdt) || 0);
  const transferMetaPctNum = Math.max(0, Number(transferMetaPercent) || 0);
  const transferOtherFeeNum = Math.max(0, Number(transferOtherFeeUsd) || 0);
  const transferMetaFeeUsd = transferQtyNum * (transferMetaPctNum / 100);
  const transferNetReceived =
    entryMode === 'binance_to_card'
      ? round2(Math.max(0, transferQtyNum - cardFeeNum))
      : round2(Math.max(0, transferQtyNum - transferMetaFeeUsd - transferOtherFeeNum));
  const sourceProjectedStock = round2(sourceCurrentStock - transferQtyNum);
  const targetProjectedStock = round2(targetCurrentStock + transferNetReceived);
  const sourceMonthlyRate = sourceItem ? monthlyRateMap?.get(sourceItem.id)?.rate || 0 : 0;
  const sourceUnitCost =
    sourceMonthlyRate > 0 ? sourceMonthlyRate : Number(sourceItem?.costPrice ?? 0);
  const transferredBdtValue = round2(transferQtyNum * sourceUnitCost);
  const targetMonthlyRate = targetItem ? monthlyRateMap?.get(targetItem.id)?.rate || 0 : 0;
  const effectiveTransferredUnitCost =
    transferNetReceived > 0 && transferredBdtValue > 0
      ? round2(transferredBdtValue / transferNetReceived)
      : targetMonthlyRate > 0
        ? targetMonthlyRate
        : Number(targetItem?.costPrice ?? 0);

  const openQuickCreateFor = (target: 'item' | 'binance' | 'card' | 'meta') => {
    if (quickCreateOpen && quickCreateTarget === target) {
      setQuickCreateOpen(false);
      return;
    }
    setQuickCreateTarget(target);
    if (target === 'binance') {
      setQuickName('Binance USDT');
      setQuickUnitLabel('USDT');
    } else if (target === 'card') {
      setQuickName('nsave / RedotPay USD');
      setQuickUnitLabel('USD');
    } else if (target === 'meta') {
      setQuickName('Meta Ads USD');
      setQuickUnitLabel('USD');
    } else {
      setQuickName(t('inventory.quickCreateNameDefault'));
      setQuickUnitLabel('USD');
    }
    setQuickSellPrice('145');
    setQuickLowAlert('20');
    setQuickCreateOpen(true);
  };

  const handleQuickCreateSubmit = async () => {
    if (!onQuickCreateItem) return;
    const trimmedName = quickName.trim();
    if (!trimmedName) {
      setError('Please enter an item name.');
      return;
    }
    setQuickSaving(true);
    setError('');
    try {
      const skuMap: Record<'item' | 'binance' | 'card' | 'meta', string> = {
        binance: 'BINANCE-USDT',
        card: 'CARD-USD',
        meta: 'META-USD',
        item: 'USD-ITEM',
      };
      const descMap: Record<'item' | 'binance' | 'card' | 'meta', string> = {
        binance: 'Binance P2P USDT Wallet',
        card: 'nsave & RedotPay Combined Card USD Wallet',
        meta: 'Facebook Meta Ads USD Wallet',
        item: 'Tracked Ad Dollar Stock',
      };
      const created = await onQuickCreateItem({
        name: trimmedName,
        description: descMap[quickCreateTarget],
        unitPrice: Math.max(0, Number(quickSellPrice) || 0),
        unitLabel: quickUnitLabel.trim() || 'USD',
        sku: skuMap[quickCreateTarget],
        category: 'Ad Dollar',
        costPrice: effectiveCostPerUsdt > 0 ? effectiveCostPerUsdt : 0,
        stockQty: 0,
        lowStockAlert: Math.max(0, Number(quickLowAlert) || 0),
        trackStock: true,
        showInInvoice: quickCreateTarget !== 'binance' && quickCreateTarget !== 'card',
      });
      if (created?.id) {
        if (quickCreateTarget === 'binance') {
          if (entryMode === 'binance_to_card') {
            setSourceItemId(created.id);
          } else {
            setItemId(created.id);
            setUnitCost(String(Number(created.costPrice || 0)));
          }
        } else if (quickCreateTarget === 'card') {
          if (entryMode === 'binance_to_card') {
            setTargetItemId(created.id);
          } else if (entryMode === 'card_to_meta') {
            setSourceItemId(created.id);
          } else {
            setItemId(created.id);
          }
        } else if (quickCreateTarget === 'meta') {
          if (entryMode === 'card_to_meta') {
            setTargetItemId(created.id);
          } else {
            setItemId(created.id);
          }
        } else {
          setItemId(created.id);
          setUnitCost(String(Number(created.costPrice || 0)));
        }
      }
      setQuickCreateOpen(false);
    } catch (err: any) {
      setError(err?.message || 'Failed to create item.');
    } finally {
      setQuickSaving(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (isTransferMode) {
      if (!onTransfer) return;
      if (!sourceItemId || !targetItemId) {
        setError('Please select both source and destination wallet items.');
        return;
      }
      if (sourceItemId === targetItemId) {
        setError(t('inventory.transferErrSameItem'));
        return;
      }
      if (transferQtyNum <= 0 || transferNetReceived <= 0) {
        setError(t('inventory.transferErrZero'));
        return;
      }
      setSaving(true);
      setError('');
      try {
        const feeSummary =
          entryMode === 'binance_to_card'
            ? cardFeeNum > 0
              ? `Network Fee (-${round2(cardFeeNum).toFixed(2)} USDT)`
              : ''
            : [
                transferMetaPctNum > 0
                  ? `Meta Fee ${transferMetaPctNum}% (-$${round2(transferMetaFeeUsd).toFixed(2)})`
                  : '',
                transferOtherFeeNum > 0
                  ? `Other Fee (-$${round2(transferOtherFeeNum).toFixed(2)})`
                  : '',
              ]
                .filter(Boolean)
                .join(', ');
        const finalNote = [feeSummary, note.trim()].filter(Boolean).join(' · ');
        const defaultRef =
          entryMode === 'binance_to_card' ? 'Binance → Card Transfer' : 'Card → Meta Transfer';
        await onTransfer({
          sourceItemId,
          targetItemId,
          transferQuantity: round2(transferQtyNum),
          netReceivedQuantity: transferNetReceived,
          movementDate,
          referenceLabel: referenceLabel.trim() || defaultRef,
          note: finalNote,
          sourceUnitCost: sourceUnitCost > 0 ? round2(sourceUnitCost) : undefined,
        });
        onClose();
      } catch (err: any) {
        setError(err?.message || 'Failed to transfer stock.');
      } finally {
        setSaving(false);
      }
      return;
    }

    if (!itemId) {
      setError('Please select an item.');
      return;
    }
    if (entryMode === 'binance_buy') {
      if (netBinanceUsdt <= 0) {
        setError(t('inventory.binanceBuyErrNoNet'));
        return;
      }
      setSaving(true);
      setError('');
      try {
        const calcSummary = [
          `Binance USDT Purchase: ${formatMoney(totalBdtRounded, 'BDT')}`,
          cashoutNum > 0 ? `(incl. ৳${round2(cashoutNum)} Cashout)` : '',
          binanceFeeNum > 0
            ? `(${receivedUsdt.toFixed(2)} - ${round2(binanceFeeNum).toFixed(2)} Fee)`
            : '',
          `→ ${netBinanceUsdt.toFixed(2)} USDT @ ৳${effectiveCostPerUsdt.toFixed(2)}/USDT`,
        ]
          .filter(Boolean)
          .join(' ');
        const finalNote = note.trim() ? `${calcSummary} · ${note.trim()}` : calcSummary;

        await onSubmit({
          itemId,
          movementType: 'purchase',
          quantity: netBinanceUsdt,
          unitCost: effectiveCostPerUsdt,
          movementDate,
          referenceLabel: referenceLabel.trim() || 'Binance P2P',
          note: finalNote,
          recordExpense: recordExpense && totalBdtRounded > 0,
          expenseAmount: totalBdtRounded,
          expenseTitle: `Binance USDT Purchase: ${selectedItem?.name || 'Binance USDT'} (${netBinanceUsdt.toFixed(2)} USDT @ ৳${effectiveCostPerUsdt.toFixed(2)})`,
          expenseCategory: t('inventory.dollarExpenseCategory'),
          paymentMethod,
          partyName: partyName.trim() || 'Binance P2P',
          currency: 'BDT',
        });
        onClose();
      } catch (err: any) {
        setError(err?.message || 'Failed to update stock.');
      } finally {
        setSaving(false);
      }
      return;
    }

    if (qtyNum <= 0) {
      setError('Quantity must be greater than zero.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSubmit({
        itemId,
        movementType,
        quantity: qtyNum,
        direction: movementType === 'adjustment' ? direction : undefined,
        unitCost: costNum,
        movementDate,
        referenceLabel: referenceLabel.trim(),
        note: note.trim(),
        recordExpense: movementType === 'purchase' && recordExpense && purchaseTotal > 0,
        paymentMethod,
        partyName: partyName.trim(),
        currency,
      });
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to update stock.');
    } finally {
      setSaving(false);
    }
  };

  const isExpenseLogged =
    (entryMode === 'binance_buy' || (entryMode === 'standard' && movementType === 'purchase')) &&
    recordExpense &&
    purchaseTotal > 0;
  const activeSummaryCurrency: CurrencyCode = entryMode === 'binance_buy' ? 'BDT' : currency;
  const isSubmitDisabled =
    saving ||
    (isTransferMode
      ? !sourceItemId || !targetItemId || sourceItemId === targetItemId
      : items.length === 0 || !itemId);

  const switchMode = (nextMode: StockModalMode) => {
    setEntryMode(nextMode);
    setError('');
    setQuickCreateOpen(false);
    const binance = pickBinanceItem(items, preselectedItemId);
    const card = pickCardItem(items, preselectedItemId);
    const meta = pickMetaItem(items, [binance?.id, card?.id].filter(Boolean) as string[]);

    if (nextMode === 'binance_buy') {
      if (binance) setItemId(binance.id);
    } else if (nextMode === 'binance_to_card') {
      const src = binance?.id || items[0]?.id || '';
      const tgt = card?.id || items.find((i) => i.id !== src)?.id || '';
      setSourceItemId(src);
      setTargetItemId(tgt);
    } else if (nextMode === 'card_to_meta') {
      const src = card?.id || items[0]?.id || '';
      const tgt = meta?.id || items.find((i) => i.id !== src)?.id || '';
      setSourceItemId(src);
      setTargetItemId(tgt);
    }
  };

  return (
    <div className="space-y-6 pb-6">
      {/* Full-Page Header */}
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
        <div className="flex items-center gap-3 flex-wrap">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#F4F5F7] hover:bg-slate-200/80 text-slate-700 text-xs sm:text-sm font-semibold transition-colors cursor-pointer shrink-0 whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{t('common.back')}</span>
          </button>

          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
              {entryMode === 'binance_buy'
                ? t('inventory.modeBinanceBuy')
                : entryMode === 'binance_to_card'
                  ? t('inventory.modeBinanceToCard')
                  : entryMode === 'card_to_meta'
                    ? t('inventory.modeCardToMeta')
                    : t('inventory.modalTitle')}
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              {entryMode === 'binance_buy'
                ? t('inventory.binanceBuyFlowBadge')
                : entryMode === 'binance_to_card'
                  ? t('inventory.binanceToCardFlowBadge')
                  : entryMode === 'card_to_meta'
                    ? t('inventory.transferFlowBadge')
                    : t('inventory.subtitle')}
            </p>
          </div>
        </div>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          id="stock-adjustment-fullpage-form"
          onSubmit={handleSubmit}
          className="lg:col-span-7 xl:col-span-8 bg-[#F8F9FB] rounded-[28px] border border-slate-200/80 p-5 sm:p-7 space-y-5"
        >
          {/* Mode Switcher: Standard | Buy in Binance | Binance -> Card | Card -> Meta */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              data-segmented="true"
              className="inline-flex flex-wrap items-center p-1 rounded-2xl sm:rounded-full bg-white border border-slate-200/90 gap-1"
            >
              <button
                type="button"
                data-active={entryMode === 'standard' ? 'true' : undefined}
                onClick={() => switchMode('standard')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  entryMode === 'standard'
                    ? 'bg-[#1677FF] text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>{t('inventory.modeStandard')}</span>
              </button>
              <button
                type="button"
                data-active={entryMode === 'binance_buy' ? 'true' : undefined}
                onClick={() => switchMode('binance_buy')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  entryMode === 'binance_buy'
                    ? 'bg-amber-500 text-slate-950'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Calculator className="w-3.5 h-3.5" />
                <span>{t('inventory.modeBinanceBuy')}</span>
              </button>
              {onTransfer && (
                <>
                  <button
                    type="button"
                    data-active={entryMode === 'binance_to_card' ? 'true' : undefined}
                    onClick={() => switchMode('binance_to_card')}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      entryMode === 'binance_to_card'
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <ArrowRightLeft className="w-3.5 h-3.5" />
                    <span>{t('inventory.modeBinanceToCard')}</span>
                  </button>
                  <button
                    type="button"
                    data-active={entryMode === 'card_to_meta' ? 'true' : undefined}
                    onClick={() => switchMode('card_to_meta')}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      entryMode === 'card_to_meta'
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <ArrowRightLeft className="w-3.5 h-3.5" />
                    <span>{t('inventory.modeCardToMeta')}</span>
                  </button>
                </>
              )}
            </div>

            {entryMode !== 'standard' && (
              <span
                className={`text-xs font-bold whitespace-nowrap ${
                  entryMode === 'binance_buy'
                    ? 'text-amber-700 dark:text-amber-300'
                    : entryMode === 'binance_to_card'
                      ? 'text-indigo-700 dark:text-indigo-300'
                      : 'text-emerald-700 dark:text-emerald-300'
                }`}
              >
                {entryMode === 'binance_buy'
                  ? t('inventory.binanceBuyFlowBadge')
                  : entryMode === 'binance_to_card'
                    ? t('inventory.binanceToCardFlowBadge')
                    : t('inventory.transferFlowBadge')}
              </span>
            )}
          </div>

          {error && (
            <div className="px-4 py-3 rounded-xl bg-red-50 text-red-700 text-xs font-medium">
              {error}
            </div>
          )}

          {/* Item Selector (Standard & Binance Purchase) OR Dual Selectors (Binance->Card / Card->Meta) */}
          <div className="space-y-2.5">
            {isTransferMode ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label className="block text-xs font-semibold text-slate-600">
                      {entryMode === 'binance_to_card'
                        ? t('inventory.binanceToCardSourceLabel')
                        : t('inventory.transferSourceLabel')}
                    </label>
                    {onQuickCreateItem && (
                      <button
                        type="button"
                        onClick={() =>
                          openQuickCreateFor(entryMode === 'binance_to_card' ? 'binance' : 'card')
                        }
                        className="text-[11px] font-bold text-[#1677FF] hover:text-[#0E63E0] cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {entryMode === 'binance_to_card'
                          ? t('inventory.quickAddBinance')
                          : t('inventory.quickAddCard')}
                      </button>
                    )}
                  </div>
                  <PrettySelect
                    value={sourceItemId}
                    onChange={setSourceItemId}
                    ariaLabel={
                      entryMode === 'binance_to_card'
                        ? t('inventory.binanceToCardSourceLabel')
                        : t('inventory.transferSourceLabel')
                    }
                    triggerClassName="w-full px-4 py-3 rounded-xl bg-white border border-slate-200 hover:border-slate-300 text-sm font-semibold text-slate-900 justify-between"
                    options={items.map((it) => ({
                      value: it.id,
                      label: it.name,
                      sublabel: `${Number(it.stockQty ?? 0)} ${it.unitLabel || ''}`,
                    }))}
                  />
                  {sourceItem && (
                    <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
                      {t('inventory.transferAvailable')}:{' '}
                      <span className="font-bold text-slate-800">
                        {sourceCurrentStock} {sourceItem.unitLabel || 'USD'}
                      </span>
                    </p>
                  )}
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label className="block text-xs font-semibold text-slate-600">
                      {entryMode === 'binance_to_card'
                        ? t('inventory.binanceToCardTargetLabel')
                        : t('inventory.transferTargetLabel')}
                    </label>
                    {onQuickCreateItem && (
                      <button
                        type="button"
                        onClick={() =>
                          openQuickCreateFor(entryMode === 'binance_to_card' ? 'card' : 'meta')
                        }
                        className="text-[11px] font-bold text-[#1677FF] hover:text-[#0E63E0] cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {entryMode === 'binance_to_card'
                          ? t('inventory.quickAddCard')
                          : t('inventory.transferQuickAddTarget')}
                      </button>
                    )}
                  </div>
                  <PrettySelect
                    value={targetItemId}
                    onChange={setTargetItemId}
                    ariaLabel={
                      entryMode === 'binance_to_card'
                        ? t('inventory.binanceToCardTargetLabel')
                        : t('inventory.transferTargetLabel')
                    }
                    triggerClassName="w-full px-4 py-3 rounded-xl bg-white border border-slate-200 hover:border-slate-300 text-sm font-semibold text-slate-900 justify-between"
                    options={items.map((it) => ({
                      value: it.id,
                      label: it.name,
                      sublabel: `${Number(it.stockQty ?? 0)} ${it.unitLabel || ''}`,
                    }))}
                  />
                  {targetItem && (
                    <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
                      {t('inventory.transferAvailable')}:{' '}
                      <span className="font-bold text-slate-800">
                        {targetCurrentStock} {targetItem.unitLabel || 'USD'}
                      </span>
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-semibold text-slate-600">
                    {entryMode === 'binance_buy'
                      ? t('inventory.binanceBuyTargetLabel')
                      : t('inventory.fieldSelectItem')}
                  </label>
                  {onQuickCreateItem && (
                    <button
                      type="button"
                      onClick={() =>
                        openQuickCreateFor(entryMode === 'binance_buy' ? 'binance' : 'item')
                      }
                      className="inline-flex items-center gap-1 text-xs font-bold text-[#1677FF] hover:text-[#0E63E0] cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>
                        {quickCreateOpen
                          ? t('inventory.quickCreateCancel')
                          : entryMode === 'binance_buy'
                            ? t('inventory.quickAddBinance')
                            : t('inventory.quickCreateBtn')}
                      </span>
                    </button>
                  )}
                </div>

                {items.length > 0 ? (
                  <PrettySelect
                    value={itemId}
                    onChange={handleSelectItem}
                    ariaLabel={t('inventory.fieldSelectItem')}
                    triggerClassName="w-full px-4 py-3 rounded-xl bg-white border border-slate-200 hover:border-slate-300 text-sm font-semibold text-slate-900 justify-between"
                    options={items.map((it) => ({
                      value: it.id,
                      label: it.name,
                      sublabel: it.trackStock
                        ? `${t('items.colStock')}: ${Number(it.stockQty ?? 0)} ${it.unitLabel || ''}`
                        : t('items.untracked'),
                    }))}
                  />
                ) : (
                  <div className="px-4 py-3 rounded-xl bg-white border border-slate-200 text-xs text-slate-600">
                    {t('inventory.noItemsHint')}
                  </div>
                )}
              </>
            )}

            {quickCreateOpen && onQuickCreateItem && (
              <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-3">
                <p className="text-xs font-bold text-slate-800">{t('inventory.quickCreateTitle')}</p>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                      {t('inventory.quickCreateName')}
                    </label>
                    <input
                      type="text"
                      value={quickName}
                      onChange={(e) => setQuickName(e.target.value)}
                      placeholder="Meta Ads Dollar"
                      className="w-full px-3.5 py-2 rounded-xl bg-[#F8F9FB] border border-slate-200 focus:border-[#1677FF] text-xs font-semibold outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                      {t('inventory.quickCreateSellPrice')}
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={quickSellPrice}
                      onChange={(e) => setQuickSellPrice(e.target.value)}
                      className="w-full px-3.5 py-2 rounded-xl bg-[#F8F9FB] border border-slate-200 focus:border-[#1677FF] text-xs font-mono tabular-nums outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                      {t('inventory.quickCreateUnit')}
                    </label>
                    <input
                      type="text"
                      value={quickUnitLabel}
                      onChange={(e) => setQuickUnitLabel(e.target.value)}
                      placeholder="USD"
                      className="w-full px-3.5 py-2 rounded-xl bg-[#F8F9FB] border border-slate-200 focus:border-[#1677FF] text-xs font-mono outline-none"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-semibold text-slate-500">
                      {t('inventory.quickCreateLowAlert')}:
                    </span>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={quickLowAlert}
                      onChange={(e) => setQuickLowAlert(e.target.value)}
                      className="w-20 px-2.5 py-1.5 rounded-lg bg-[#F8F9FB] border border-slate-200 text-xs font-mono tabular-nums outline-none"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setQuickCreateOpen(false)}
                      className="px-3.5 py-1.5 rounded-full bg-[#F4F5F7] hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
                    >
                      {t('inventory.quickCreateCancel')}
                    </button>
                    <button
                      type="button"
                      disabled={quickSaving}
                      onClick={handleQuickCreateSubmit}
                      className="px-4 py-1.5 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                    >
                      {quickSaving ? t('common.saving') : t('inventory.quickCreateSubmit')}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {isTransferMode ? (
            <>
              <div className="rounded-2xl bg-white border border-slate-200/80 p-4 sm:p-5 space-y-4">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label className="block text-xs font-semibold text-slate-600">
                      {entryMode === 'binance_to_card'
                        ? t('inventory.binanceToCardAmountLabel')
                        : t('inventory.transferAmountLabel')}
                    </label>
                    {sourceCurrentStock > 0 && (
                      <button
                        type="button"
                        onClick={() => setTransferQty(String(sourceCurrentStock))}
                        className="text-[11px] font-bold text-[#1677FF] hover:underline cursor-pointer"
                      >
                        {t('inventory.transferUseMax', { qty: sourceCurrentStock })}
                      </button>
                    )}
                  </div>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={transferQty}
                    onChange={(e) => setTransferQty(e.target.value)}
                    placeholder="50"
                    className="w-full px-4 py-3 rounded-xl bg-[#F8F9FB] focus:bg-white border border-slate-200 focus:border-[#1677FF] text-base font-mono font-bold tabular-nums outline-none"
                  />
                </div>

                {entryMode === 'binance_to_card' ? (
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                      {t('inventory.binanceToCardFeeLabel')}
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={cardTransferFeeUsdt}
                      onChange={(e) => setCardTransferFeeUsdt(e.target.value)}
                      placeholder="0.01"
                      className="w-full px-4 py-3 rounded-xl bg-[#F8F9FB] focus:bg-white border border-slate-200 focus:border-[#1677FF] text-sm font-mono tabular-nums outline-none"
                    />
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                        {t('inventory.dollarFieldMetaPercent')}
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={transferMetaPercent}
                        onChange={(e) => setTransferMetaPercent(e.target.value)}
                        placeholder="1"
                        className="w-full px-4 py-3 rounded-xl bg-[#F8F9FB] focus:bg-white border border-slate-200 focus:border-[#1677FF] text-sm font-mono tabular-nums outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                        {t('inventory.dollarFieldOtherFee')}
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={transferOtherFeeUsd}
                        onChange={(e) => setTransferOtherFeeUsd(e.target.value)}
                        placeholder="0"
                        className="w-full px-4 py-3 rounded-xl bg-[#F8F9FB] focus:bg-white border border-slate-200 focus:border-[#1677FF] text-sm font-mono tabular-nums outline-none"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                    {t('inventory.fieldDate')}
                  </label>
                  <input
                    type="date"
                    value={movementDate}
                    onChange={(e) => setMovementDate(e.target.value)}
                    className="w-full px-4 py-3 rounded-xl bg-white border border-slate-200 focus:border-[#1677FF] text-sm font-mono outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                    {t('inventory.fieldReference')}
                  </label>
                  <input
                    type="text"
                    value={referenceLabel}
                    onChange={(e) => setReferenceLabel(e.target.value)}
                    placeholder={
                      entryMode === 'binance_to_card' ? 'Binance → Card' : 'nsave/RedotPay → Meta'
                    }
                    className="w-full px-4 py-3 rounded-xl bg-white border border-slate-200 focus:border-[#1677FF] text-sm outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                    {t('inventory.fieldNote')}
                  </label>
                  <input
                    type="text"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    className="w-full px-4 py-3 rounded-xl bg-white border border-slate-200 focus:border-[#1677FF] text-sm outline-none"
                  />
                </div>
              </div>

              <div className="rounded-2xl bg-blue-50/70 border border-blue-200/70 px-4 py-3 text-xs text-slate-700 leading-relaxed">
                {entryMode === 'binance_to_card'
                  ? t('inventory.binanceToCardFeeNote')
                  : t('inventory.transferFeeNote')}
              </div>
            </>
          ) : entryMode === 'binance_buy' ? (
            <>
              {/* Stage 1: Buy USDT into Binance */}
              <div className="rounded-2xl bg-white border border-slate-200/80 p-4 sm:p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-700">
                    {t('inventory.dollarSectionBuy')}
                  </p>
                  <span className="text-[11px] font-mono font-semibold text-slate-400">
                    BDT → Binance USDT
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                      {t('inventory.dollarFieldBdtPaid')}
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={bdtPaid}
                      onChange={(e) => setBdtPaid(e.target.value)}
                      placeholder="11000"
                      className="w-full px-4 py-3 rounded-xl bg-[#F8F9FB] focus:bg-white border border-slate-200 focus:border-[#1677FF] text-sm font-mono tabular-nums outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                      {t('inventory.dollarFieldBuyRate')}
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={buyRate}
                      onChange={(e) => setBuyRate(e.target.value)}
                      placeholder="127.24"
                      className="w-full px-4 py-3 rounded-xl bg-[#F8F9FB] focus:bg-white border border-slate-200 focus:border-[#1677FF] text-sm font-mono tabular-nums outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <label className="block text-xs font-semibold text-slate-600">
                        {t('inventory.dollarFieldManualUsdt')}
                      </label>
                      {usdtAutoMode ? (
                        autoUsdtDisplay && (
                          <span className="text-[11px] font-semibold text-[#1677FF]">
                            {t('inventory.dollarAutoTag')}
                          </span>
                        )
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setUsdtAutoMode(true);
                            setManualUsdt('');
                          }}
                          className="text-[11px] font-semibold text-[#1677FF] hover:underline cursor-pointer"
                        >
                          {t('inventory.dollarResetAuto')}
                        </button>
                      )}
                    </div>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={usdtAutoMode ? autoUsdtDisplay : manualUsdt}
                      onChange={(e) => {
                        setUsdtAutoMode(false);
                        setManualUsdt(e.target.value);
                      }}
                      onBlur={(e) => {
                        if (e.target.value.trim() === '') {
                          setUsdtAutoMode(true);
                          setManualUsdt('');
                        }
                      }}
                      placeholder={t('inventory.dollarManualUsdtPlaceholder')}
                      className="w-full px-4 py-3 rounded-xl bg-[#F8F9FB] focus:bg-white border border-slate-200 focus:border-[#1677FF] text-sm font-mono tabular-nums text-slate-900 outline-none"
                    />
                    <p className="text-[11px] text-slate-400 mt-1">
                      {t('inventory.dollarManualUsdtHint')}
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                      {t('inventory.dollarFieldCashout')}
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={cashoutChargeBdt}
                      onChange={(e) => setCashoutChargeBdt(e.target.value)}
                      placeholder="124.26"
                      className="w-full px-4 py-3 rounded-xl bg-[#F8F9FB] focus:bg-white border border-slate-200 focus:border-[#1677FF] text-sm font-mono tabular-nums outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                      {t('inventory.binanceBuyFeeLabel')}
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={binanceBuyFeeUsdt}
                      onChange={(e) => setBinanceBuyFeeUsdt(e.target.value)}
                      placeholder="0.06"
                      className="w-full px-4 py-3 rounded-xl bg-[#F8F9FB] focus:bg-white border border-slate-200 focus:border-[#1677FF] text-sm font-mono tabular-nums outline-none"
                    />
                    <p className="text-[11px] text-slate-400 mt-1">
                      {t('inventory.binanceBuyFeeHint')}
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                      {t('inventory.binanceBuyNetTitle')}
                    </label>
                    <div className="w-full px-4 py-3 rounded-xl bg-emerald-50/70 border border-emerald-200/80 flex items-center justify-between gap-2">
                      <span className="text-sm font-mono font-extrabold tabular-nums text-emerald-700">
                        {netBinanceUsdt.toFixed(2)} USDT
                      </span>
                      {effectiveCostPerUsdt > 0 && (
                        <span className="text-xs font-mono font-semibold tabular-nums text-slate-600">
                          ৳{effectiveCostPerUsdt.toFixed(2)} / USDT
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Date, Reference, Note */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                    {t('inventory.fieldDate')}
                  </label>
                  <input
                    type="date"
                    value={movementDate}
                    onChange={(e) => setMovementDate(e.target.value)}
                    className="w-full px-4 py-3 rounded-xl bg-white border border-slate-200 focus:border-[#1677FF] text-sm font-mono outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                    {t('inventory.fieldReference')}
                  </label>
                  <input
                    type="text"
                    value={referenceLabel}
                    onChange={(e) => setReferenceLabel(e.target.value)}
                    placeholder="Binance-P2P"
                    className="w-full px-4 py-3 rounded-xl bg-white border border-slate-200 focus:border-[#1677FF] text-sm outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                    {t('inventory.fieldNote')}
                  </label>
                  <input
                    type="text"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    className="w-full px-4 py-3 rounded-xl bg-white border border-slate-200 focus:border-[#1677FF] text-sm outline-none"
                  />
                </div>
              </div>

              {/* Accounting Expense Toggle */}
              <div className="rounded-2xl bg-blue-50/70 border border-blue-200/70 p-4 space-y-3.5">
                <label className="flex items-start justify-between gap-3 cursor-pointer">
                  <div>
                    <p className="text-xs font-bold text-slate-800">
                      {t('inventory.dollarRecordExpenseToggle')}
                    </p>
                    {totalBdtRounded > 0 && (
                      <p className="text-xs font-mono tabular-nums text-[#1677FF] font-bold mt-0.5">
                        {formatMoney(totalBdtRounded, 'BDT')}
                      </p>
                    )}
                  </div>
                  <input
                    type="checkbox"
                    checked={recordExpense}
                    onChange={(e) => setRecordExpense(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-[#1677FF] rounded cursor-pointer shrink-0"
                  />
                </label>

                {recordExpense && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        {t('inventory.fieldPaymentMethod')}
                      </label>
                      <PrettySelect
                        value={paymentMethod}
                        onChange={(v) => setPaymentMethod(v as InvoicePaymentMethod)}
                        ariaLabel={t('inventory.fieldPaymentMethod')}
                        triggerClassName="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-slate-800 justify-between"
                        options={[
                          { value: 'bkash', label: t('payments.methodBkash') },
                          { value: 'nagad', label: t('payments.methodNagad') },
                          { value: 'bank', label: t('payments.methodBank') },
                          { value: 'cash', label: t('payments.methodCash') },
                          { value: 'card', label: t('payments.methodCard') },
                          { value: 'other', label: t('payments.methodOther') },
                        ]}
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        {t('inventory.fieldSupplier')}
                      </label>
                      <input
                        type="text"
                        value={partyName}
                        onChange={(e) => setPartyName(e.target.value)}
                        placeholder="Binance P2P"
                        className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 focus:border-[#1677FF] text-xs outline-none"
                      />
                    </div>
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                    {t('inventory.fieldMovementType')}
                  </label>
                  <PrettySelect
                    value={movementType}
                    onChange={(v) => setMovementType(v as InventoryMovementType)}
                    ariaLabel={t('inventory.fieldMovementType')}
                    triggerClassName="w-full px-4 py-3 rounded-xl bg-white border border-slate-200 hover:border-slate-300 text-sm font-semibold text-slate-900 justify-between"
                    options={[
                      { value: 'purchase', label: t('inventory.typePurchase') },
                      { value: 'adjustment', label: t('inventory.typeAdjustment') },
                      { value: 'return', label: t('inventory.typeReturn') },
                    ]}
                  />
                </div>

                {movementType === 'adjustment' ? (
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                      {t('inventory.fieldDirection')}
                    </label>
                    <div
                      data-segmented="true"
                      className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-white border border-slate-200"
                    >
                      <button
                        type="button"
                        onClick={() => setDirection('in')}
                        className={`py-2.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                          direction === 'in'
                            ? 'bg-emerald-600 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {t('inventory.dirIn')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setDirection('out')}
                        className={`py-2.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                          direction === 'out'
                            ? 'bg-red-600 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {t('inventory.dirOut')}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                      {t('inventory.fieldDate')}
                    </label>
                    <input
                      type="date"
                      value={movementDate}
                      onChange={(e) => setMovementDate(e.target.value)}
                      className="w-full px-4 py-3 rounded-xl bg-white border border-slate-200 focus:border-[#1677FF] text-sm font-mono outline-none"
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                    {t('inventory.fieldQty')}
                  </label>
                  <input
                    type="number"
                    min="0.01"
                    step="any"
                    required
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value)}
                    className="w-full px-4 py-3 rounded-xl bg-white border border-slate-200 focus:border-[#1677FF] text-sm font-mono tabular-nums outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                    {t('inventory.fieldUnitCost', { currency })}
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={unitCost}
                    onChange={(e) => setUnitCost(e.target.value)}
                    className="w-full px-4 py-3 rounded-xl bg-white border border-slate-200 focus:border-[#1677FF] text-sm font-mono tabular-nums outline-none"
                  />
                </div>
              </div>

              {movementType === 'adjustment' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                    {t('inventory.fieldDate')}
                  </label>
                  <input
                    type="date"
                    value={movementDate}
                    onChange={(e) => setMovementDate(e.target.value)}
                    className="w-full px-4 py-3 rounded-xl bg-white border border-slate-200 focus:border-[#1677FF] text-sm font-mono outline-none"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                    {t('inventory.fieldReference')}
                  </label>
                  <input
                    type="text"
                    value={referenceLabel}
                    onChange={(e) => setReferenceLabel(e.target.value)}
                    placeholder="PO-1025"
                    className="w-full px-4 py-3 rounded-xl bg-white border border-slate-200 focus:border-[#1677FF] text-sm outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                    {t('inventory.fieldNote')}
                  </label>
                  <input
                    type="text"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    className="w-full px-4 py-3 rounded-xl bg-white border border-slate-200 focus:border-[#1677FF] text-sm outline-none"
                  />
                </div>
              </div>

              {movementType === 'purchase' && (
                <div className="rounded-2xl bg-blue-50/70 border border-blue-200/70 p-4 space-y-3.5">
                  <label className="flex items-start justify-between gap-3 cursor-pointer">
                    <div>
                      <p className="text-xs font-bold text-slate-800">
                        {t('inventory.recordExpenseToggle')}
                      </p>
                      {purchaseTotal > 0 && (
                        <p className="text-xs font-mono tabular-nums text-[#1677FF] font-bold mt-0.5">
                          {formatMoney(purchaseTotal, currency)}
                        </p>
                      )}
                    </div>
                    <input
                      type="checkbox"
                      checked={recordExpense}
                      onChange={(e) => setRecordExpense(e.target.checked)}
                      className="mt-0.5 w-4 h-4 accent-[#1677FF] rounded cursor-pointer shrink-0"
                    />
                  </label>

                  {recordExpense && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          {t('inventory.fieldPaymentMethod')}
                        </label>
                        <PrettySelect
                          value={paymentMethod}
                          onChange={(v) => setPaymentMethod(v as InvoicePaymentMethod)}
                          ariaLabel={t('inventory.fieldPaymentMethod')}
                          triggerClassName="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-slate-800 justify-between"
                          options={[
                            { value: 'cash', label: t('payments.methodCash') },
                            { value: 'bkash', label: t('payments.methodBkash') },
                            { value: 'nagad', label: t('payments.methodNagad') },
                            { value: 'bank', label: t('payments.methodBank') },
                            { value: 'card', label: t('payments.methodCard') },
                            { value: 'other', label: t('payments.methodOther') },
                          ]}
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          {t('inventory.fieldSupplier')}
                        </label>
                        <input
                          type="text"
                          value={partyName}
                          onChange={(e) => setPartyName(e.target.value)}
                          className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 focus:border-[#1677FF] text-xs outline-none"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          <div className="pt-4 border-t border-slate-200/80 flex flex-wrap items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2.5 rounded-full bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-sm font-semibold cursor-pointer transition-colors"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={isSubmitDisabled}
              className={`px-6 py-2.5 rounded-full disabled:opacity-60 text-sm font-bold cursor-pointer whitespace-nowrap transition-colors ${
                entryMode === 'binance_buy'
                  ? 'bg-amber-500 hover:bg-amber-600 text-slate-950'
                  : entryMode === 'binance_to_card'
                    ? 'bg-indigo-600 hover:bg-indigo-700 text-white'
                    : entryMode === 'card_to_meta'
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                      : 'bg-[#1677FF] hover:bg-[#0E63E0] text-white'
              }`}
            >
              {saving
                ? t('common.saving')
                : entryMode === 'binance_to_card'
                  ? t('inventory.binanceToCardSaveBtn')
                  : entryMode === 'card_to_meta'
                    ? t('inventory.transferSaveBtn')
                    : entryMode === 'binance_buy'
                      ? t('inventory.binanceBuySaveBtn')
                      : t('inventory.saveAdjustment')}
            </button>
          </div>
        </form>

        {/* Live Stock & Dollar Cost Impact Summary Sidebar */}
        <aside className="lg:col-span-5 xl:col-span-4 rounded-[28px] bg-gradient-to-br from-[#0F172A] via-[#131D31] to-[#1E1B4B] border border-slate-800 text-white p-6 space-y-5 lg:sticky lg:top-6">
          <div className="flex items-center justify-between border-b border-white/10 pb-4">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-indigo-300">
                {entryMode === 'binance_to_card'
                  ? t('inventory.modeBinanceToCard')
                  : entryMode === 'card_to_meta'
                    ? t('inventory.modeCardToMeta')
                    : t('inventory.colItem')}
              </p>
              <h2 className="text-lg font-bold text-white truncate mt-1">
                {isTransferMode
                  ? `${sourceItem?.name || '—'} → ${targetItem?.name || '—'}`
                  : selectedItem?.name || '—'}
              </h2>
              {!isTransferMode && (selectedItem?.sku || selectedItem?.category) && (
                <p className="text-xs text-slate-300 font-mono mt-0.5 truncate">
                  {[selectedItem?.sku, selectedItem?.category].filter(Boolean).join(' · ')}
                </p>
              )}
            </div>
            <div
              className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                entryMode === 'binance_buy'
                  ? 'bg-amber-500/20 text-amber-300'
                  : entryMode === 'binance_to_card'
                    ? 'bg-indigo-500/25 text-indigo-300'
                    : entryMode === 'card_to_meta'
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-[#1677FF]/25 text-blue-300'
              }`}
            >
              {isTransferMode ? (
                <ArrowRightLeft className="w-5 h-5" />
              ) : entryMode === 'binance_buy' ? (
                <Calculator className="w-5 h-5" />
              ) : (
                <Boxes className="w-5 h-5" />
              )}
            </div>
          </div>

          {isTransferMode ? (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-2xl bg-emerald-600 p-4 text-center">
                  <p className="text-[11px] font-semibold text-emerald-100">
                    {entryMode === 'binance_to_card'
                      ? t('inventory.binanceToCardNetTitle')
                      : t('inventory.dollarNetMetaTitle')}
                  </p>
                  <p className="text-xl sm:text-2xl font-extrabold font-mono tabular-nums text-white mt-1">
                    +${transferNetReceived.toFixed(2)}
                  </p>
                </div>
                <div className="rounded-2xl bg-[#1677FF] p-4 text-center">
                  <p className="text-[11px] font-semibold text-blue-100">
                    {t('inventory.dollarEffectiveRateTitle')}
                  </p>
                  <p className="text-xl sm:text-2xl font-extrabold font-mono tabular-nums text-white mt-1">
                    {effectiveTransferredUnitCost > 0
                      ? `৳${effectiveTransferredUnitCost.toFixed(2)}`
                      : '—'}
                  </p>
                </div>
              </div>

              <div className="rounded-2xl bg-white/5 border border-white/10 p-4 space-y-3">
                <p className="text-xs font-semibold text-slate-300 truncate">
                  {entryMode === 'binance_to_card'
                    ? t('inventory.binanceToCardSidebarSource')
                    : t('inventory.transferSidebarSource')}{' '}
                  · {sourceItem?.name || '—'}
                </p>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-lg font-mono font-bold tabular-nums text-slate-300">
                    {sourceCurrentStock}
                  </span>
                  <span className="text-xs font-mono font-bold text-red-400">
                    -{round2(transferQtyNum)}
                  </span>
                  <span
                    className={`text-xl font-mono font-extrabold tabular-nums ${
                      sourceProjectedStock < 0 ? 'text-red-400' : 'text-white'
                    }`}
                  >
                    {sourceProjectedStock}{' '}
                    <span className="text-xs font-sans font-semibold text-slate-400">
                      {sourceItem?.unitLabel || (entryMode === 'binance_to_card' ? 'USDT' : 'USD')}
                    </span>
                  </span>
                </div>
              </div>

              <div className="rounded-2xl bg-white/5 border border-white/10 p-4 space-y-3">
                <p className="text-xs font-semibold text-slate-300 truncate">
                  {entryMode === 'binance_to_card'
                    ? t('inventory.binanceToCardSidebarTarget')
                    : t('inventory.transferSidebarTarget')}{' '}
                  · {targetItem?.name || '—'}
                </p>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-lg font-mono font-bold tabular-nums text-slate-300">
                    {targetCurrentStock}
                  </span>
                  <span className="text-xs font-mono font-bold text-emerald-400">
                    +{transferNetReceived}
                  </span>
                  <span className="text-xl font-mono font-extrabold tabular-nums text-emerald-400">
                    {targetProjectedStock}{' '}
                    <span className="text-xs font-sans font-semibold text-slate-400">
                      {targetItem?.unitLabel || 'USD'}
                    </span>
                  </span>
                </div>
              </div>

              <div className="space-y-2.5 text-xs border-t border-white/10 pt-4">
                {entryMode === 'binance_to_card' ? (
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">{t('inventory.binanceToCardFeeLabel')}</span>
                    <span className="font-mono font-semibold tabular-nums text-red-400">
                      - {round2(cardFeeNum).toFixed(2)} USDT
                    </span>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">
                        {t('inventory.dollarRowMetaCharge', { percent: transferMetaPctNum.toFixed(2) })}
                      </span>
                      <span className="font-mono font-semibold tabular-nums text-red-400">
                        - ${round2(transferMetaFeeUsd).toFixed(2)}
                      </span>
                    </div>
                    {transferOtherFeeNum > 0 && (
                      <div className="flex items-center justify-between">
                        <span className="text-slate-400">{t('inventory.dollarRowOtherFee')}</span>
                        <span className="font-mono font-semibold tabular-nums text-red-400">
                          - ${round2(transferOtherFeeNum).toFixed(2)}
                        </span>
                      </div>
                    )}
                  </>
                )}
                {transferredBdtValue > 0 && (
                  <div className="flex items-center justify-between pt-2 border-t border-white/10">
                    <span className="text-slate-300 font-semibold">{t('inventory.colStockValue')}</span>
                    <span className="font-mono font-bold tabular-nums text-[#60a5fa]">
                      {formatMoney(transferredBdtValue, 'BDT')}
                    </span>
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
              {entryMode === 'binance_buy' && (
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-2xl bg-emerald-600 p-4 text-center">
                    <p className="text-[11px] font-semibold text-emerald-100">
                      {t('inventory.binanceBuyNetTitle')}
                    </p>
                    <p className="text-xl sm:text-2xl font-extrabold font-mono tabular-nums text-white mt-1">
                      +{netBinanceUsdt.toFixed(2)}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-[#1677FF] p-4 text-center">
                    <p className="text-[11px] font-semibold text-blue-100">
                      {t('inventory.binanceBuyRateTitle')}
                    </p>
                    <p className="text-xl sm:text-2xl font-extrabold font-mono tabular-nums text-white mt-1">
                      ৳{effectiveCostPerUsdt.toFixed(2)}
                    </p>
                  </div>
                </div>
              )}

              <div className="rounded-2xl bg-white/5 border border-white/10 p-4 space-y-3">
                <p className="text-xs font-semibold text-slate-300">{t('inventory.projectedStock')}</p>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xl font-mono font-bold tabular-nums text-slate-300">
                    {currentStock}
                  </span>
                  <span className="text-xs font-mono font-bold text-slate-400">
                    {signedDelta >= 0 ? `+${signedDelta}` : signedDelta}
                  </span>
                  <span
                    className={`text-2xl font-mono font-extrabold tabular-nums ${
                      projectedStock <= 0 ? 'text-red-400' : 'text-emerald-400'
                    }`}
                  >
                    {projectedStock}{' '}
                    <span className="text-xs font-sans font-semibold text-slate-400">
                      {selectedItem?.unitLabel || (entryMode === 'binance_buy' ? 'USDT' : '')}
                    </span>
                  </span>
                </div>
              </div>

              {entryMode === 'binance_buy' ? (
                <div className="space-y-2.5 text-xs border-t border-white/10 pt-4">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">{t('inventory.dollarRowBdtForUsdt')}</span>
                    <span className="font-mono font-semibold tabular-nums text-white">
                      {formatMoney(bdtPaidNum, 'BDT')}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">{t('inventory.dollarRowCashoutCharge')}</span>
                    <span className="font-mono font-semibold tabular-nums text-white">
                      {formatMoney(cashoutNum, 'BDT')}
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-2 border-y border-white/10">
                    <span className="font-bold text-[#60a5fa]">{t('inventory.dollarRowTotalBdt')}</span>
                    <span className="text-sm font-mono font-extrabold tabular-nums text-[#60a5fa]">
                      {formatMoney(totalBdtRounded, 'BDT')}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">{t('inventory.dollarRowReceivedUsdt')}</span>
                    <span className="font-mono font-semibold tabular-nums text-white">
                      {receivedUsdt.toFixed(2)} USDT
                    </span>
                  </div>
                  {binanceFeeNum > 0 && (
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">{t('inventory.binanceBuyRowFee')}</span>
                      <span className="font-mono font-semibold tabular-nums text-red-400">
                        - {round2(binanceFeeNum).toFixed(2)} USDT
                      </span>
                    </div>
                  )}
                  <div className="flex items-center justify-between pt-2 border-t border-white/10">
                    <span className="font-bold text-emerald-300">{t('inventory.binanceBuyNetTitle')}</span>
                    <span className="font-mono font-extrabold tabular-nums text-emerald-400">
                      {netBinanceUsdt.toFixed(2)} USDT
                    </span>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5 text-sm border-t border-white/10 pt-4">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">{t('inventory.colSellPrice')}</span>
                    <span className="font-mono font-semibold tabular-nums text-white">
                      {selectedItem ? formatMoney(selectedItem.unitPrice, currency) : '—'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">{t('inventory.colCostPrice')}</span>
                    <span className="font-mono font-semibold tabular-nums text-white">
                      {formatMoney(costNum, currency)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-white/10">
                    <span className="font-semibold text-slate-200">{t('inventory.colStockValue')}</span>
                    <span className="text-lg font-mono font-extrabold tabular-nums text-[#60a5fa]">
                      {formatMoney(purchaseTotal, currency)}
                    </span>
                  </div>
                </div>
              )}

              {isExpenseLogged && (
                <div className="rounded-2xl bg-[#1677FF]/15 border border-[#1677FF]/30 px-4 py-3 text-xs text-blue-100">
                  <p className="font-bold text-white">
                    {entryMode === 'binance_buy'
                      ? t('inventory.dollarRecordExpenseToggle')
                      : t('inventory.recordExpenseToggle')}
                  </p>
                  <p className="font-mono font-semibold text-[#60a5fa] mt-1">
                    {formatMoney(purchaseTotal, activeSummaryCurrency)}
                  </p>
                </div>
              )}
            </>
          )}
        </aside>
      </div>
    </div>
  );
}

interface ParsedBinancePurchaseNote {
  totalPaidBdt: number;
  cashoutBdt: number;
  usdtSpendBdt: number;
  grossUsdt: number;
  feeUsdt: number;
  netUsdt: number;
  effectiveRate: number;
  userNote: string;
}

function parseBinancePurchaseNote(note: string | undefined): ParsedBinancePurchaseNote | null {
  if (!note) return null;
  const trimmed = note.trim();
  if (!trimmed.startsWith('Binance USDT Purchase:')) return null;

  const parseNum = (raw?: string): number => {
    if (!raw) return 0;
    const n = Number(raw.replace(/,/g, ''));
    return Number.isFinite(n) ? n : 0;
  };

  const totalMatch = trimmed.match(/^Binance USDT Purchase:\s*৳?([\d,]+(?:\.\d+)?)/i);
  if (!totalMatch) return null;

  const cashoutMatch = trimmed.match(/\(incl\.\s*৳?([\d,]+(?:\.\d+)?)\s*Cashout\)/i);
  const feePairMatch = trimmed.match(/\(([\d,]+(?:\.\d+)?)\s*-\s*([\d,]+(?:\.\d+)?)\s*Fee\)/i);
  const netRateMatch = trimmed.match(
    /→\s*([\d,]+(?:\.\d+)?)\s*USDT\s*@\s*৳?([\d,]+(?:\.\d+)?)\/USDT/i
  );
  const userNoteMatch = trimmed.match(/\/USDT\s*·\s*(.+)$/);

  const totalPaidBdt = round2(parseNum(totalMatch[1]));
  const cashoutBdt = round2(parseNum(cashoutMatch?.[1]));
  const usdtSpendBdt = round2(Math.max(0, totalPaidBdt - cashoutBdt));
  const netUsdt = round2(parseNum(netRateMatch?.[1]));
  const grossUsdt = feePairMatch ? round2(parseNum(feePairMatch[1])) : netUsdt;
  const feeUsdt = feePairMatch ? round2(parseNum(feePairMatch[2])) : 0;
  const effectiveRate = round2(parseNum(netRateMatch?.[2]));
  const userNote = (userNoteMatch?.[1] || '').trim();

  if (totalPaidBdt <= 0 && netUsdt <= 0) return null;

  return {
    totalPaidBdt,
    cashoutBdt,
    usdtSpendBdt,
    grossUsdt,
    feeUsdt,
    netUsdt,
    effectiveRate,
    userNote,
  };
}

function formatInvoiceMovementNote(
  note: string | undefined,
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string
): string {
  const trimmed = (note || '').trim();
  if (!trimmed) return t('inventory.refInvoiceAuto');
  if (/Deleted\s*\(Auto Reversal\)/i.test(trimmed)) {
    return t('inventory.noteInvoiceDeletedAuto');
  }
  if (/Deleted\s*\(Reversal\)/i.test(trimmed)) {
    return t('inventory.noteInvoiceDeletedReversal');
  }
  if (/Reverted to Draft/i.test(trimmed)) {
    return t('inventory.noteInvoiceDraftReversal');
  }
  if (/Converted to Estimate/i.test(trimmed)) {
    return t('inventory.noteInvoiceEstimateReversal');
  }
  if (/Item Removed/i.test(trimmed)) {
    return t('inventory.noteInvoiceItemRemoved');
  }
  const incMatch = trimmed.match(/Qty Increased\s*\(\+?([\d.]+)\)/i);
  if (incMatch) {
    return t('inventory.noteInvoiceQtyIncreased', { qty: incMatch[1] });
  }
  const redMatch = trimmed.match(/Qty Reduced\s*\(-?([\d.]+)\)/i);
  if (redMatch) {
    return t('inventory.noteInvoiceQtyReduced', { qty: redMatch[1] });
  }
  if (/^Invoice\b/i.test(trimmed)) {
    return t('inventory.refInvoiceAuto');
  }
  return trimmed;
}

function MovementDetailsModal({
  movement,
  item,
  currency,
  onClose,
}: {
  movement: InventoryMovementRecord | null;
  item?: CatalogItem;
  currency: CurrencyCode;
  onClose: () => void;
}) {
  const { t } = useLanguage();

  useEffect(() => {
    if (!movement) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [movement, onClose]);

  if (!movement || typeof document === 'undefined') return null;

  const isPositive = movement.quantityDelta >= 0;
  const isInvoiceRef = movement.referenceType === 'invoice';
  const unitLabel = item?.unitLabel ? ` ${item.unitLabel}` : '';
  const totalValue =
    movement.totalCost > 0
      ? round2(movement.totalCost)
      : round2(Math.abs(movement.quantityDelta) * Number(movement.unitCost || 0));

  const typeLabel = t(
    movement.movementType === 'purchase'
      ? 'inventory.typePurchase'
      : movement.movementType === 'sale'
        ? 'inventory.typeSale'
        : movement.movementType === 'return'
          ? 'inventory.typeReturn'
          : 'inventory.typeAdjustment'
  );

  const typeBadgeClass =
    movement.movementType === 'purchase' || movement.movementType === 'return'
      ? 'bg-emerald-50 text-emerald-700'
      : movement.movementType === 'sale'
        ? 'bg-blue-50 text-[#1677FF]'
        : 'bg-amber-50 text-amber-700';

  const sourceLabel =
    movement.referenceType === 'invoice'
      ? movement.movementType === 'return'
        ? t('inventory.movementSourceInvoiceReversal')
        : t('inventory.movementSourceInvoice')
      : movement.referenceType === 'expense'
        ? t('inventory.movementSourceExpense')
        : t('inventory.movementSourceManual');

  const binanceBreakdown = parseBinancePurchaseNote(movement.note);

  const recordedAtLabel = (() => {
    if (!movement.createdAt) return '—';
    const d = new Date(movement.createdAt);
    if (Number.isNaN(d.getTime())) return movement.createdAt;
    return d.toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  })();

  return createPortal(
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="movement-details-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl bg-white rounded-3xl border border-slate-200/80 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        {/* Header */}
        <div className="px-6 py-5 border-b border-slate-200/80 flex items-start justify-between gap-4 bg-[#F8F9FB]">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap mb-1.5">
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold ${typeBadgeClass}`}
              >
                {isPositive ? (
                  <ArrowDownLeft className="w-3 h-3" />
                ) : (
                  <ArrowUpRight className="w-3 h-3" />
                )}
                {typeLabel}
              </span>
              <span className="text-xs font-mono text-slate-500">
                {formatDisplayDate(movement.movementDate || movement.createdAt)}
              </span>
            </div>
            <h2
              id="movement-details-title"
              className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight truncate"
            >
              {movement.itemName}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {t('inventory.movementDetailsTitle')}
              {item?.sku ? ` · SKU: ${item.sku}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-600 inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-5">
          {/* 4 Summary Tiles */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-2xl bg-[#F4F5F7] px-3.5 py-3 border border-slate-200/70">
              <p className="text-[11px] font-semibold text-slate-500">
                {t('inventory.movementQtyChange')}
              </p>
              <p
                className={`mt-1 text-base font-mono font-extrabold tabular-nums ${
                  isPositive ? 'text-emerald-600' : 'text-red-600'
                }`}
              >
                {isPositive ? `+${movement.quantityDelta}` : movement.quantityDelta}
                <span className="text-xs font-semibold opacity-80">{unitLabel}</span>
              </p>
            </div>
            <div className="rounded-2xl bg-[#F4F5F7] px-3.5 py-3 border border-slate-200/70">
              <p className="text-[11px] font-semibold text-slate-500">
                {t('inventory.movementUnitCost')}
              </p>
              <p className="mt-1 text-base font-mono font-bold tabular-nums text-slate-900">
                {movement.unitCost > 0 ? formatMoney(movement.unitCost, currency) : '—'}
              </p>
            </div>
            <div className="rounded-2xl bg-[#F4F5F7] px-3.5 py-3 border border-slate-200/70">
              <p className="text-[11px] font-semibold text-slate-500">
                {t('inventory.movementTotalCost')}
              </p>
              <p className="mt-1 text-base font-mono font-bold tabular-nums text-slate-900">
                {totalValue > 0 ? formatMoney(totalValue, currency) : '—'}
              </p>
            </div>
            <div className="rounded-2xl bg-[#F4F5F7] px-3.5 py-3 border border-slate-200/70">
              <p className="text-[11px] font-semibold text-slate-500">
                {t('inventory.movementBalanceAfter')}
              </p>
              <p className="mt-1 text-base font-mono font-bold tabular-nums text-slate-900">
                {round2(movement.balanceAfter)}
                <span className="text-xs font-semibold text-slate-500">{unitLabel}</span>
              </p>
            </div>
          </div>

          {/* Structured Binance Purchase Breakdown (when applicable) */}
          {binanceBreakdown && (
            <div className="rounded-2xl bg-amber-50/70 border border-amber-200/80 p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Calculator className="w-4 h-4 text-amber-700 shrink-0" />
                <h3 className="text-sm font-bold text-slate-900">
                  {t('inventory.movementPurchaseBreakdown')}
                </h3>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                <div className="rounded-xl bg-white px-3 py-2.5 border border-amber-200/80">
                  <p className="text-[11px] font-medium text-slate-500">
                    {t('inventory.movementBreakdownTotalPaid')}
                  </p>
                  <p className="text-sm font-mono font-bold tabular-nums text-slate-900 mt-0.5">
                    {formatMoney(binanceBreakdown.totalPaidBdt, 'BDT')}
                  </p>
                </div>
                {binanceBreakdown.cashoutBdt > 0 && (
                  <div className="rounded-xl bg-white px-3 py-2.5 border border-amber-200/80">
                    <p className="text-[11px] font-medium text-slate-500">
                      {t('inventory.movementBreakdownUsdtSpend')}
                    </p>
                    <p className="text-sm font-mono font-bold tabular-nums text-slate-900 mt-0.5">
                      {formatMoney(binanceBreakdown.usdtSpendBdt, 'BDT')}
                    </p>
                  </div>
                )}
                <div className="rounded-xl bg-white px-3 py-2.5 border border-amber-200/80">
                  <p className="text-[11px] font-medium text-slate-500">
                    {t('inventory.movementBreakdownCashout')}
                  </p>
                  <p className="text-sm font-mono font-bold tabular-nums text-slate-900 mt-0.5">
                    {formatMoney(binanceBreakdown.cashoutBdt, 'BDT')}
                  </p>
                </div>
                <div className="rounded-xl bg-white px-3 py-2.5 border border-amber-200/80">
                  <p className="text-[11px] font-medium text-slate-500">
                    {t('inventory.movementBreakdownGrossUsdt')}
                  </p>
                  <p className="text-sm font-mono font-bold tabular-nums text-slate-900 mt-0.5">
                    {binanceBreakdown.grossUsdt.toFixed(2)} USDT
                  </p>
                </div>
                <div className="rounded-xl bg-white px-3 py-2.5 border border-amber-200/80">
                  <p className="text-[11px] font-medium text-slate-500">
                    {t('inventory.movementBreakdownFee')}
                  </p>
                  <p className="text-sm font-mono font-bold tabular-nums text-red-600 mt-0.5">
                    -{binanceBreakdown.feeUsdt.toFixed(2)} USDT
                  </p>
                </div>
                <div className="rounded-xl bg-white px-3 py-2.5 border border-amber-200/80">
                  <p className="text-[11px] font-medium text-slate-500">
                    {t('inventory.movementBreakdownNetUsdt')}
                  </p>
                  <p className="text-sm font-mono font-extrabold tabular-nums text-emerald-600 mt-0.5">
                    {binanceBreakdown.netUsdt.toFixed(2)} USDT
                  </p>
                </div>
                <div className="rounded-xl bg-white px-3 py-2.5 border border-amber-200/80 col-span-2 sm:col-span-3 flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-600">
                    {t('inventory.movementBreakdownEffectiveRate')}
                  </span>
                  <span className="text-sm font-mono font-extrabold tabular-nums text-[#1677FF]">
                    {formatMoney(binanceBreakdown.effectiveRate, 'BDT')} / USDT
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Metadata Details */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
            <div className="rounded-2xl bg-[#F8F9FB] px-4 py-3 border border-slate-200/70">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                {t('inventory.movementReference')}
              </p>
              <p className="mt-1 font-mono text-sm font-semibold text-slate-900 break-all select-all">
                {movement.referenceLabel || '—'}
              </p>
            </div>
            <div className="rounded-2xl bg-[#F8F9FB] px-4 py-3 border border-slate-200/70">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                {t('inventory.movementSource')}
              </p>
              <p className="mt-1 text-sm font-semibold text-slate-900">{sourceLabel}</p>
            </div>
            <div className="rounded-2xl bg-[#F8F9FB] px-4 py-3 border border-slate-200/70">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                {t('inventory.movementRecordedBy')}
              </p>
              <p className="mt-1 text-sm font-semibold text-slate-900">
                {movement.createdByName || '—'}
              </p>
            </div>
            <div className="rounded-2xl bg-[#F8F9FB] px-4 py-3 border border-slate-200/70">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                {t('inventory.movementRecordedAt')}
              </p>
              <p className="mt-1 text-sm font-mono text-slate-700">{recordedAtLabel}</p>
            </div>
          </div>

          {/* Full Note */}
          <div className="rounded-2xl bg-[#F8F9FB] px-4 py-3.5 border border-slate-200/70">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
              {t('inventory.movementNoteLabel')}
            </p>
            <p className="text-sm text-slate-800 whitespace-pre-wrap break-words leading-relaxed">
              {isInvoiceRef ? formatInvoiceMovementNote(movement.note, t) : movement.note || '—'}
            </p>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-200/80 flex items-center justify-end bg-[#F8F9FB]">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2.5 rounded-full bg-[#111216] hover:bg-slate-800 text-white text-sm font-semibold cursor-pointer transition-colors"
          >
            {t('common.close')}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

export const InventoryView = React.memo(function InventoryView({
  items,
  movements,
  currency,
  canManage,
  onAdjustStock,
  onTransferStock,
  onDeleteMovement,
  onEditItem,
  onAddItem,
  onQuickCreateItem,
  onToggleShowInInvoice,
}: {
  items: CatalogItem[];
  movements: InventoryMovementRecord[];
  currency: CurrencyCode;
  canManage: boolean;
  onAdjustStock: (input: InventoryAdjustmentInput) => Promise<void>;
  onTransferStock?: (input: InventoryTransferInput) => Promise<void>;
  onDeleteMovement: (movement: InventoryMovementRecord) => Promise<void>;
  onEditItem: (item: CatalogItem) => void;
  onAddItem: () => void;
  onQuickCreateItem?: (data: Omit<CatalogItem, 'id' | 'createdAt'>) => Promise<CatalogItem | undefined>;
  onToggleShowInInvoice?: (item: CatalogItem) => Promise<void>;
}) {
  const { lang, t, stripedRows } = useLanguage();
  const [activeTab, setActiveTab] = useState<'overview' | 'ledger'>('overview');
  const [selectedItemFilter, setSelectedItemFilter] = useState<string>('all');
  const [stockFilter, setStockFilter] = useState<StockFilterMode>('all');
  const [movementFilter, setMovementFilter] = useState<'all' | InventoryMovementType>('all');
  const [rateDateFrom, setRateDateFrom] = useState<string>(() => formatLocalYmd(new Date()));
  const [rateDateTo, setRateDateTo] = useState<string>(() => formatLocalYmd(new Date()));
  const [rateTimeFrom, setRateTimeFrom] = useState<string>('');
  const [rateTimeTo, setRateTimeTo] = useState<string>('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(10);
  const [adjustModalOpen, setAdjustModalOpen] = useState(false);
  const [adjustItemId, setAdjustItemId] = useState<string | null>(null);
  const [adjustInitialMode, setAdjustInitialMode] = useState<StockModalMode | undefined>(undefined);
  const [settingUpWallet, setSettingUpWallet] = useState<WalletPresetKey | 'all' | null>(null);
  const [togglingInvoiceId, setTogglingInvoiceId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [viewingMovement, setViewingMovement] = useState<InventoryMovementRecord | null>(null);

  const itemById = useMemo(() => {
    const map = new Map<string, CatalogItem>();
    for (const it of items) map.set(it.id, it);
    return map;
  }, [items]);

  const activeItemFilter = useMemo(() => {
    if (selectedItemFilter === 'all') return 'all';
    return items.some((i) => i.id === selectedItemFilter) ? selectedItemFilter : 'all';
  }, [items, selectedItemFilter]);

  const itemFilterOptions = useMemo(() => {
    const itemCountDisplay =
      lang === 'bn'
        ? String(items.length).replace(/[0-9]/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)])
        : items.length;
    return [
      {
        value: 'all',
        label: t('inventory.filterByItemAll'),
        sublabel: t('inventory.filterByItemAllSub', { count: itemCountDisplay }),
        dotClass: 'bg-[#1677FF]',
      },
      ...items.map((it) => {
        const tracked = Boolean(it.trackStock);
        const qty = round2(Number(it.stockQty ?? 0));
        const alert = Number(it.lowStockAlert ?? 5);
        const dotClass = !tracked
          ? 'bg-slate-300'
          : qty <= 0
            ? 'bg-rose-400'
            : qty <= alert
              ? 'bg-amber-400'
              : 'bg-emerald-400';
        return {
          value: it.id,
          label: it.name,
          sublabel: tracked ? `${qty} ${it.unitLabel || ''}`.trim() : t('items.untracked'),
          dotClass,
        };
      }),
    ];
  }, [items, lang, t]);

  const handleToggleInvoiceFlag = async (item: CatalogItem) => {
    if (!onToggleShowInInvoice || togglingInvoiceId) return;
    setTogglingInvoiceId(item.id);
    try {
      await onToggleShowInInvoice(item);
    } finally {
      setTogglingInvoiceId(null);
    }
  };

  const activeRatePreset = useMemo(
    () => detectDatePreset(rateDateFrom, rateDateTo, INVENTORY_RATE_PRESETS),
    [rateDateFrom, rateDateTo]
  );

  const ratePresetShortLabel = useMemo(() => {
    const presetLabelMap: Record<Exclude<DatePresetKey, 'custom'>, string> = {
      '': t('filter.presetAll'),
      today: t('filter.presetToday'),
      yesterday: t('filter.presetYesterday'),
      day_before_yesterday: t('filter.presetDayBeforeYesterday'),
      this_week: t('filter.presetThisWeek'),
      last_week: t('filter.presetLastWeek'),
      last_7_days: t('filter.presetLast7Days'),
      last_15_days: t('filter.presetLast15Days'),
      last_30_days: t('filter.presetLast30Days'),
      this_month: t('filter.presetThisMonth'),
      last_month: t('filter.presetLastMonth'),
      this_year: t('filter.presetThisYear'),
      last_year: t('filter.presetLastYear'),
    };
    if (activeRatePreset !== 'custom') {
      return presetLabelMap[activeRatePreset];
    }
    const startLbl = formatShortDateLabel(rateDateFrom || rateDateTo, lang);
    const endLbl = formatShortDateLabel(rateDateTo || rateDateFrom, lang);
    return rateDateFrom === rateDateTo || !rateDateTo ? startLbl : `${startLbl} – ${endLbl}`;
  }, [activeRatePreset, rateDateFrom, rateDateTo, lang, t]);

  const rateRangeDisplay = useMemo(() => {
    if (!rateDateFrom && !rateDateTo) {
      return t('filter.presetAll');
    }
    const startLbl = formatShortDateLabel(rateDateFrom || rateDateTo, lang);
    const endLbl = formatShortDateLabel(rateDateTo || rateDateFrom, lang);
    const dateSpan =
      rateDateFrom === rateDateTo || !rateDateTo ? startLbl : `${startLbl} – ${endLbl}`;
    return activeRatePreset === 'custom'
      ? dateSpan
      : `${ratePresetShortLabel} (${dateSpan})`;
  }, [activeRatePreset, rateDateFrom, rateDateTo, ratePresetShortLabel, lang, t]);

  const isNonDefaultRateFilter =
    activeRatePreset !== 'today' || Boolean(rateTimeFrom || rateTimeTo);

  const activeRateMap = useMemo(
    () =>
      buildDateRangeRateMap(
        items,
        movements,
        rateDateFrom,
        rateDateTo,
        rateTimeFrom,
        rateTimeTo
      ),
    [items, movements, rateDateFrom, rateDateTo, rateTimeFrom, rateTimeTo]
  );

  const walletPipeline = useMemo(() => {
    const binance = pickBinanceItem(items);
    const card = pickCardItem(items);
    const meta = pickMetaItem(
      items,
      [binance?.id, card?.id].filter(Boolean) as string[]
    );
    const missing: WalletPresetKey[] = [];
    if (!binance) missing.push('binance');
    if (!card) missing.push('card');
    if (!meta) missing.push('meta');
    return { binance, card, meta, missing };
  }, [items]);

  const binanceRateInfo = walletPipeline.binance
    ? activeRateMap.get(walletPipeline.binance.id)
    : undefined;
  const cardRateInfo = walletPipeline.card
    ? activeRateMap.get(walletPipeline.card.id)
    : undefined;
  const metaRateInfo = walletPipeline.meta
    ? activeRateMap.get(walletPipeline.meta.id)
    : undefined;

  const handleCreateWalletPreset = async (key: WalletPresetKey) => {
    if (!onQuickCreateItem) return;
    setSettingUpWallet(key);
    try {
      await onQuickCreateItem(buildWalletPresetItem(key));
    } finally {
      setSettingUpWallet(null);
    }
  };

  const handleSetupAllWallets = async () => {
    if (!onQuickCreateItem || walletPipeline.missing.length === 0) return;
    setSettingUpWallet('all');
    try {
      for (const key of walletPipeline.missing) {
        await onQuickCreateItem(buildWalletPresetItem(key));
      }
    } finally {
      setSettingUpWallet(null);
    }
  };

  const openModalFor = (mode: StockModalMode, item?: CatalogItem) => {
    setAdjustItemId(item?.id || null);
    setAdjustInitialMode(mode);
    setAdjustModalOpen(true);
  };

  const stats = useMemo(() => {
    const scopedItems =
      activeItemFilter === 'all'
        ? items
        : items.filter((i) => i.id === activeItemFilter);
    const tracked = scopedItems.filter((i) => Boolean(i.trackStock));
    let totalUnits = 0;
    let valuation = 0;
    let lowOrOut = 0;

    for (const it of tracked) {
      const qty = Number(it.stockQty ?? 0);
      const alert = Number(it.lowStockAlert ?? 5);
      const cost = activeRateMap.get(it.id)?.rate ?? Number(it.costPrice ?? 0);
      totalUnits += qty;
      valuation += qty * cost;
      if (qty <= alert) {
        lowOrOut += 1;
      }
    }

    const netUnits = Math.round(totalUnits * 100) / 100;
    const netValuation = Math.round(valuation * 100) / 100;

    return {
      trackedCount: tracked.length,
      totalUnits: Math.abs(netUnits) < 0.000001 ? 0 : netUnits,
      valuation: Math.abs(netValuation) < 0.000001 ? 0 : netValuation,
      lowOrOutCount: lowOrOut,
    };
  }, [items, activeItemFilter, activeRateMap]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((it) => {
      if (activeItemFilter !== 'all' && it.id !== activeItemFilter) return false;

      const tracked = Boolean(it.trackStock);
      const qty = Number(it.stockQty ?? 0);
      const alert = Number(it.lowStockAlert ?? 5);

      if (stockFilter === 'tracked' && !tracked) return false;
      if (stockFilter === 'low' && (!tracked || qty <= 0 || qty > alert)) return false;
      if (stockFilter === 'out' && (!tracked || qty > 0)) return false;

      if (!q) return true;
      return (
        it.name.toLowerCase().includes(q) ||
        (it.sku || '').toLowerCase().includes(q) ||
        (it.category || '').toLowerCase().includes(q) ||
        it.description.toLowerCase().includes(q)
      );
    });
  }, [items, activeItemFilter, stockFilter, search]);

  const filteredMovements = useMemo(() => {
    const q = search.trim().toLowerCase();
    return movements.filter((m) => {
      if (activeItemFilter !== 'all' && m.itemId !== activeItemFilter) return false;
      if (movementFilter !== 'all' && m.movementType !== movementFilter) return false;
      if (!q) return true;
      return (
        m.itemName.toLowerCase().includes(q) ||
        (m.referenceLabel || '').toLowerCase().includes(q) ||
        (m.note || '').toLowerCase().includes(q) ||
        (m.createdByName || '').toLowerCase().includes(q)
      );
    });
  }, [movements, activeItemFilter, movementFilter, search]);

  const activeTotal = activeTab === 'overview' ? filteredItems.length : filteredMovements.length;
  const safePage = Math.min(page, Math.max(1, Math.ceil(activeTotal / pageSize)));
  const pagedItems = filteredItems.slice((safePage - 1) * pageSize, safePage * pageSize);
  const pagedMovements = filteredMovements.slice((safePage - 1) * pageSize, safePage * pageSize);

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

  const handleExportCsv = () => {
    const dateStr = new Date().toISOString().slice(0, 10);
    if (activeTab === 'overview') {
      downloadCsvFile(
        `inventory-stock-${dateStr}.csv`,
        ['Item', 'SKU', 'Category', 'Track Stock', 'Stock Qty', 'Low Alert', 'Avg Rate', 'Selling Price', 'Stock Valuation'],
        filteredItems.map((it) => {
          const qty = Number(it.stockQty ?? 0);
          const cost = activeRateMap.get(it.id)?.rate ?? Number(it.costPrice ?? 0);
          return [
            it.name,
            it.sku || '',
            it.category || '',
            it.trackStock ? 'Yes' : 'No',
            it.trackStock ? qty : '-',
            it.trackStock ? Number(it.lowStockAlert ?? 5) : '-',
            cost,
            it.unitPrice,
            it.trackStock ? round2(qty * cost) : 0,
          ];
        })
      );
    } else {
      downloadCsvFile(
        `inventory-movements-${dateStr}.csv`,
        ['Date', 'Item', 'Type', 'Qty Delta', 'Unit Cost', 'Reference', 'Note', 'By'],
        filteredMovements.map((m) => [
          m.movementDate,
          m.itemName,
          m.movementType,
          m.quantityDelta,
          m.unitCost,
          m.referenceLabel || '',
          m.note || '',
          m.createdByName || '',
        ])
      );
    }
  };

  if (adjustModalOpen) {
    return (
      <StockAdjustmentModal
        open={adjustModalOpen}
        items={items}
        monthlyRateMap={activeRateMap}
        preselectedItemId={adjustItemId}
        initialMode={adjustInitialMode}
        currency={currency}
        onClose={() => setAdjustModalOpen(false)}
        onSubmit={onAdjustStock}
        onTransfer={onTransferStock}
        onQuickCreateItem={onQuickCreateItem}
      />
    );
  }

  return (
    <div className="space-y-7">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-[#1677FF] to-indigo-600 text-white flex items-center justify-center shrink-0 shadow-sm shadow-blue-500/20">
            <Boxes className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-2xl sm:text-[28px] font-bold text-slate-900 tracking-tight">
              {t('inventory.title')}
            </h1>
            <p className="text-sm text-slate-500 mt-0.5">{t('inventory.subtitle')}</p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="relative flex-1 sm:w-56">
            <Search className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder={t('common.search')}
              className="w-full pl-10 pr-4 py-2.5 rounded-full bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-sm outline-none transition-colors"
            />
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-emerald-50 hover:bg-emerald-100 border border-emerald-200/70 text-emerald-800 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            {t('inventory.exportCsvBtn')}
          </button>

          {canManage && (
            <button
              type="button"
              onClick={() => openModalFor('standard')}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-gradient-to-r from-[#1677FF] to-indigo-600 hover:from-[#0E63E0] hover:to-indigo-700 text-white text-sm font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 shadow-sm shadow-blue-500/20"
            >
              <PackagePlus className="w-4 h-4" />
              {t('inventory.adjustStockBtn')}
            </button>
          )}
        </div>
      </div>

      {!canManage && (
        <div className="px-4 py-3 rounded-2xl bg-[#F8F9FB] border border-slate-200/80 text-xs text-slate-600">
          {t('inventory.readOnlyNotice')}
        </div>
      )}

      {/* 3-Step Dollar Wallet Pipeline (Binance -> nsave / RedotPay -> Meta Ads) */}
      <section className="rounded-[26px] bg-gradient-to-br from-amber-50/40 via-indigo-50/45 to-emerald-50/45 dark:from-[#161e2e] dark:via-[#172033] dark:to-[#132229] border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-slate-900 tracking-tight">
              {t('inventory.walletPipelineTitle')}
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">{t('inventory.walletPipelineSubtitle')}</p>
            <p className="text-[11px] font-medium text-slate-500 mt-0.5">
              {t('inventory.ratePipelineRangeNote', { range: rateRangeDisplay })}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 self-start xl:self-auto">
            <InventoryRateFilterPopover
              dateFrom={rateDateFrom}
              dateTo={rateDateTo}
              timeFrom={rateTimeFrom}
              timeTo={rateTimeTo}
              triggerLabel={t('inventory.rateTriggerLabel', { range: ratePresetShortLabel })}
              isNonDefaultActive={isNonDefaultRateFilter}
              onApply={(nextFrom, nextTo, nextTimeFrom, nextTimeTo) => {
                setRateDateFrom(nextFrom);
                setRateDateTo(nextTo);
                setRateTimeFrom(nextTimeFrom);
                setRateTimeTo(nextTimeTo);
              }}
              onResetToToday={() => {
                const todayYmd = formatLocalYmd(new Date());
                setRateDateFrom(todayYmd);
                setRateDateTo(todayYmd);
                setRateTimeFrom('');
                setRateTimeTo('');
              }}
            />

            {canManage && onQuickCreateItem && walletPipeline.missing.length > 0 && (
              <button
                type="button"
                disabled={settingUpWallet !== null}
                onClick={handleSetupAllWallets}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-gradient-to-r from-[#1677FF] to-indigo-600 hover:from-[#0E63E0] hover:to-indigo-700 disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>
                  {settingUpWallet === 'all' ? t('common.saving') : t('inventory.walletSetupAllBtn')}
                </span>
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 items-stretch">
          {/* Step 1: Binance (Amber / Gold) */}
          <div className="rounded-2xl bg-gradient-to-b from-amber-50/90 to-white dark:from-amber-950/30 dark:to-[#131924] border border-amber-200/90 dark:border-amber-500/30 p-4 flex flex-col justify-between gap-3.5">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                <span className="font-bold text-amber-900 dark:text-amber-300 truncate">
                  {t('inventory.walletStep1Label')}
                </span>
                {walletPipeline.binance ? (
                  canManage && onToggleShowInInvoice ? (
                    <button
                      type="button"
                      disabled={togglingInvoiceId === walletPipeline.binance.id}
                      onClick={() => handleToggleInvoiceFlag(walletPipeline.binance!)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50 ${
                        walletPipeline.binance.showInInvoice === false
                          ? 'bg-slate-100 hover:bg-slate-200 text-slate-600'
                          : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700'
                      }`}
                    >
                      {walletPipeline.binance.showInInvoice === false ? (
                        <EyeOff className="w-3 h-3" />
                      ) : (
                        <Eye className="w-3 h-3" />
                      )}
                      <span>
                        {walletPipeline.binance.showInInvoice === false
                          ? t('inventory.walletInvoiceOff')
                          : t('inventory.walletInvoiceOn')}
                      </span>
                    </button>
                  ) : (
                    <span
                      className={`text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                        walletPipeline.binance.showInInvoice === false
                          ? 'text-slate-500'
                          : 'text-emerald-700'
                      }`}
                    >
                      {walletPipeline.binance.showInInvoice === false
                        ? t('inventory.walletInvoiceOff')
                        : t('inventory.walletInvoiceOn')}
                    </span>
                  )
                ) : (
                  <span className="font-mono text-amber-700 dark:text-amber-300 shrink-0">USDT</span>
                )}
              </div>
              <p className="text-xs font-medium text-slate-500 truncate">
                {walletPipeline.binance?.name || t('inventory.walletNotCreated')}
              </p>
              <div className="flex items-baseline justify-between gap-2 pt-1">
                {(() => {
                  const binanceQty = walletPipeline.binance
                    ? round2(Number(walletPipeline.binance.stockQty || 0))
                    : 0;
                  return (
                    <p
                      className={`text-2xl font-extrabold font-mono tabular-nums ${
                        binanceQty < 0 ? 'text-rose-600 dark:text-red-400' : 'text-slate-900'
                      }`}
                    >
                      {walletPipeline.binance ? `${binanceQty}` : '0.00'}{' '}
                      <span className="text-xs font-bold text-amber-700 dark:text-amber-300">
                        {walletPipeline.binance?.unitLabel || 'USDT'}
                      </span>
                    </p>
                  );
                })()}
                <div className="text-right font-mono tabular-nums text-xs text-slate-500 whitespace-nowrap shrink-0">
                  <span>
                    {t('inventory.walletAvgRate')}:{' '}
                    <strong className="text-amber-900 dark:text-amber-300">
                      {binanceRateInfo && binanceRateInfo.rate > 0
                        ? `৳${binanceRateInfo.rate.toFixed(2)}`
                        : '—'}
                    </strong>
                  </span>
                  {binanceRateInfo?.source === 'latest_day' && binanceRateInfo.matchedDate && (
                    <span className="block text-[10px] font-sans font-medium text-slate-400">
                      {t('inventory.rateFallbackLatest', {
                        date: formatShortDateLabel(binanceRateInfo.matchedDate, lang),
                      })}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {canManage && (
              <div className="flex items-center gap-2 flex-wrap pt-2.5 border-t border-amber-200/60 dark:border-amber-500/20">
                {walletPipeline.binance ? (
                  <>
                    <button
                      type="button"
                      onClick={() => openModalFor('binance_buy', walletPipeline.binance)}
                      className="px-3.5 py-2 rounded-full bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {t('inventory.walletBuyBinanceBtn')}
                    </button>
                    {onTransferStock && (
                      <button
                        type="button"
                        onClick={() => openModalFor('binance_to_card', walletPipeline.binance)}
                        className="px-3.5 py-2 rounded-full bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {t('inventory.walletSendToCardBtn')}
                      </button>
                    )}
                  </>
                ) : (
                  onQuickCreateItem && (
                    <button
                      type="button"
                      disabled={settingUpWallet !== null}
                      onClick={() => handleCreateWalletPreset('binance')}
                      className="px-3.5 py-2 rounded-full bg-amber-500 hover:bg-amber-600 disabled:opacity-60 text-slate-950 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      + {t('inventory.walletCreateMissing')}
                    </button>
                  )
                )}
              </div>
            )}
          </div>

          {/* Step 2: nsave / RedotPay (Indigo / Violet) */}
          <div className="rounded-2xl bg-gradient-to-b from-indigo-50/90 to-white dark:from-indigo-950/35 dark:to-[#131924] border border-indigo-200/90 dark:border-indigo-500/30 p-4 flex flex-col justify-between gap-3.5">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                <span className="font-bold text-indigo-900 dark:text-indigo-300 truncate">
                  {t('inventory.walletStep2Label')}
                </span>
                {walletPipeline.card ? (
                  canManage && onToggleShowInInvoice ? (
                    <button
                      type="button"
                      disabled={togglingInvoiceId === walletPipeline.card.id}
                      onClick={() => handleToggleInvoiceFlag(walletPipeline.card!)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50 ${
                        walletPipeline.card.showInInvoice === false
                          ? 'bg-slate-100 hover:bg-slate-200 text-slate-600'
                          : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700'
                      }`}
                    >
                      {walletPipeline.card.showInInvoice === false ? (
                        <EyeOff className="w-3 h-3" />
                      ) : (
                        <Eye className="w-3 h-3" />
                      )}
                      <span>
                        {walletPipeline.card.showInInvoice === false
                          ? t('inventory.walletInvoiceOff')
                          : t('inventory.walletInvoiceOn')}
                      </span>
                    </button>
                  ) : (
                    <span
                      className={`text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                        walletPipeline.card.showInInvoice === false
                          ? 'text-slate-500'
                          : 'text-emerald-700'
                      }`}
                    >
                      {walletPipeline.card.showInInvoice === false
                        ? t('inventory.walletInvoiceOff')
                        : t('inventory.walletInvoiceOn')}
                    </span>
                  )
                ) : (
                  <span className="font-mono text-indigo-700 dark:text-indigo-300 shrink-0">USD</span>
                )}
              </div>
              <p className="text-xs font-medium text-slate-500 truncate">
                {walletPipeline.card?.name || t('inventory.walletNotCreated')}
              </p>
              <div className="flex items-baseline justify-between gap-2 pt-1">
                {(() => {
                  const cardQty = walletPipeline.card
                    ? round2(Number(walletPipeline.card.stockQty || 0))
                    : 0;
                  return (
                    <p
                      className={`text-2xl font-extrabold font-mono tabular-nums ${
                        cardQty < 0
                          ? 'text-rose-600 dark:text-red-400'
                          : 'text-indigo-950 dark:text-indigo-100'
                      }`}
                    >
                      {cardQty < 0 ? '-' : ''}${Math.abs(cardQty).toFixed(2)}{' '}
                      <span className="text-xs font-bold text-indigo-600 dark:text-indigo-300">
                        {walletPipeline.card?.unitLabel || 'USD'}
                      </span>
                    </p>
                  );
                })()}
                <div className="text-right font-mono tabular-nums text-xs text-slate-500 whitespace-nowrap shrink-0">
                  <span>
                    {t('inventory.walletAvgRate')}:{' '}
                    <strong className="text-indigo-900 dark:text-indigo-300">
                      {cardRateInfo && cardRateInfo.rate > 0
                        ? `৳${cardRateInfo.rate.toFixed(2)}`
                        : '—'}
                    </strong>
                  </span>
                  {cardRateInfo?.source === 'latest_day' && cardRateInfo.matchedDate && (
                    <span className="block text-[10px] font-sans font-medium text-slate-400">
                      {t('inventory.rateFallbackLatest', {
                        date: formatShortDateLabel(cardRateInfo.matchedDate, lang),
                      })}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {canManage && (
              <div className="flex items-center gap-2 flex-wrap pt-2.5 border-t border-indigo-200/60 dark:border-indigo-500/20">
                {walletPipeline.card ? (
                  onTransferStock && (
                    <>
                      <button
                        type="button"
                        onClick={() => openModalFor('binance_to_card', walletPipeline.binance)}
                        className="px-3.5 py-2 rounded-full bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {t('inventory.walletFromBinanceBtn')}
                      </button>
                      <button
                        type="button"
                        onClick={() => openModalFor('card_to_meta', walletPipeline.card)}
                        className="px-3.5 py-2 rounded-full bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {t('inventory.walletSendToMetaBtn')}
                      </button>
                    </>
                  )
                ) : (
                  onQuickCreateItem && (
                    <button
                      type="button"
                      disabled={settingUpWallet !== null}
                      onClick={() => handleCreateWalletPreset('card')}
                      className="px-3.5 py-2 rounded-full bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      + {t('inventory.walletCreateMissing')}
                    </button>
                  )
                )}
              </div>
            )}
          </div>

          {/* Step 3: Meta Ads (Emerald / Teal) */}
          <div className="rounded-2xl bg-gradient-to-b from-emerald-50/90 to-white dark:from-emerald-950/30 dark:to-[#131924] border border-emerald-200/90 dark:border-emerald-500/30 p-4 flex flex-col justify-between gap-3.5">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                <span className="font-bold text-emerald-900 dark:text-emerald-300 truncate">
                  {t('inventory.walletStep3Label')}
                </span>
                {walletPipeline.meta ? (
                  canManage && onToggleShowInInvoice ? (
                    <button
                      type="button"
                      disabled={togglingInvoiceId === walletPipeline.meta.id}
                      onClick={() => handleToggleInvoiceFlag(walletPipeline.meta!)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50 ${
                        walletPipeline.meta.showInInvoice === false
                          ? 'bg-slate-100 hover:bg-slate-200 text-slate-600'
                          : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700'
                      }`}
                    >
                      {walletPipeline.meta.showInInvoice === false ? (
                        <EyeOff className="w-3 h-3" />
                      ) : (
                        <Eye className="w-3 h-3" />
                      )}
                      <span>
                        {walletPipeline.meta.showInInvoice === false
                          ? t('inventory.walletInvoiceOff')
                          : t('inventory.walletInvoiceOn')}
                      </span>
                    </button>
                  ) : (
                    <span
                      className={`text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                        walletPipeline.meta.showInInvoice === false
                          ? 'text-slate-500'
                          : 'text-emerald-700'
                      }`}
                    >
                      {walletPipeline.meta.showInInvoice === false
                        ? t('inventory.walletInvoiceOff')
                        : t('inventory.walletInvoiceOn')}
                    </span>
                  )
                ) : (
                  <span className="font-mono text-emerald-700 dark:text-emerald-300 shrink-0">USD</span>
                )}
              </div>
              <p className="text-xs font-medium text-slate-500 truncate">
                {walletPipeline.meta?.name || t('inventory.walletNotCreated')}
              </p>
              <div className="flex items-baseline justify-between gap-2 pt-1">
                {(() => {
                  const metaQty = walletPipeline.meta
                    ? round2(Number(walletPipeline.meta.stockQty || 0))
                    : 0;
                  return (
                    <p
                      className={`text-2xl font-extrabold font-mono tabular-nums ${
                        metaQty < 0 ? 'text-rose-600 dark:text-red-400' : 'text-emerald-700'
                      }`}
                    >
                      {metaQty < 0 ? '-' : ''}${Math.abs(metaQty).toFixed(2)}{' '}
                      <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                        {walletPipeline.meta?.unitLabel || 'USD'}
                      </span>
                    </p>
                  );
                })()}
                <div className="text-right font-mono tabular-nums text-xs text-slate-500 whitespace-nowrap shrink-0">
                  <span>
                    {t('inventory.walletAvgRate')}:{' '}
                    <strong className="text-emerald-800 dark:text-emerald-300">
                      {metaRateInfo && metaRateInfo.rate > 0
                        ? `৳${metaRateInfo.rate.toFixed(2)}`
                        : '—'}
                    </strong>
                  </span>
                  {metaRateInfo?.source === 'latest_day' && metaRateInfo.matchedDate && (
                    <span className="block text-[10px] font-sans font-medium text-slate-400">
                      {t('inventory.rateFallbackLatest', {
                        date: formatShortDateLabel(metaRateInfo.matchedDate, lang),
                      })}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {canManage && (
              <div className="flex items-center gap-2 flex-wrap pt-2.5 border-t border-emerald-200/60 dark:border-emerald-500/20">
                {walletPipeline.meta ? (
                  onTransferStock && (
                    <button
                      type="button"
                      onClick={() => openModalFor('card_to_meta', walletPipeline.card)}
                      className="px-3.5 py-2 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {t('inventory.walletLoadFromCardBtn')}
                    </button>
                  )
                ) : (
                  onQuickCreateItem && (
                    <button
                      type="button"
                      disabled={settingUpWallet !== null}
                      onClick={() => handleCreateWalletPreset('meta')}
                      className="px-3.5 py-2 rounded-full bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      + {t('inventory.walletCreateMissing')}
                    </button>
                  )
                )}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 xl:gap-5">
        <div className="rounded-[24px] bg-gradient-to-br from-[#1677FF] to-[#0A57D0] text-white p-5 flex flex-col justify-between min-h-[136px] shadow-sm shadow-blue-500/15">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-white/90">{t('inventory.kpiTrackedSkus')}</span>
            <div className="w-9 h-9 rounded-full bg-white/20 flex items-center justify-center">
              <Boxes className="w-4 h-4 text-white" />
            </div>
          </div>
          <p className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums mt-3">
            {stats.trackedCount}
          </p>
        </div>

        <div
          className={`rounded-[24px] text-white p-5 flex flex-col justify-between min-h-[136px] shadow-sm ${
            stats.totalUnits < 0
              ? 'bg-gradient-to-br from-rose-600 to-red-700 shadow-rose-500/15'
              : 'bg-gradient-to-br from-indigo-600 to-violet-700 shadow-indigo-500/15'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-white/90">{t('inventory.kpiTotalUnits')}</span>
            <div className="w-9 h-9 rounded-full bg-white/20 flex items-center justify-center">
              <Layers className="w-4 h-4 text-white" />
            </div>
          </div>
          <p className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums mt-3">
            {stats.totalUnits}
          </p>
        </div>

        <div
          className={`rounded-[24px] text-white p-5 flex flex-col justify-between min-h-[136px] shadow-sm ${
            stats.valuation < 0
              ? 'bg-gradient-to-br from-rose-600 to-red-700 shadow-rose-500/15'
              : 'bg-gradient-to-br from-emerald-600 to-teal-700 shadow-emerald-500/15'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-white/90">
              {t('inventory.kpiStockValuation')}
            </span>
            <div className="w-9 h-9 rounded-full bg-white/20 flex items-center justify-center text-xs font-bold text-white">
              {CURRENCY_META[currency].symbol}
            </div>
          </div>
          <p className="text-xl sm:text-2xl font-extrabold font-mono tabular-nums mt-3 truncate">
            {formatMoney(stats.valuation, currency)}
          </p>
        </div>

        <div
          onClick={() => {
            setActiveTab('overview');
            setStockFilter('low');
            setPage(1);
          }}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              setActiveTab('overview');
              setStockFilter('low');
              setPage(1);
            }
          }}
          className={`rounded-[24px] text-white p-5 flex flex-col justify-between min-h-[136px] cursor-pointer transition-transform hover:-translate-y-0.5 ${
            stats.lowOrOutCount > 0
              ? 'bg-gradient-to-br from-orange-600 to-rose-600 shadow-sm shadow-rose-500/15'
              : 'bg-gradient-to-br from-slate-800 to-slate-900 dark:from-[#1b2538] dark:to-[#131924] border border-slate-700/40'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-white/90">{t('inventory.kpiLowStock')}</span>
            <div className="w-9 h-9 rounded-full bg-white/20 flex items-center justify-center">
              <AlertTriangle
                className={`w-4 h-4 ${stats.lowOrOutCount > 0 ? 'text-white' : 'text-emerald-400'}`}
              />
            </div>
          </div>
          <p
            className={`text-2xl sm:text-3xl font-extrabold font-mono tabular-nums mt-3 ${
              stats.lowOrOutCount > 0 ? 'text-white' : 'text-emerald-400'
            }`}
          >
            {stats.lowOrOutCount}
          </p>
        </div>
      </section>

      {/* Sub-navigation + Filter Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          data-segmented="true"
          className="inline-flex items-center p-1 rounded-full bg-blue-50/70 dark:bg-[#1a2333] border border-blue-200/70 dark:border-slate-700/50"
        >
          <button
            type="button"
            data-active={activeTab === 'overview' ? 'true' : undefined}
            onClick={() => {
              setActiveTab('overview');
              setPage(1);
            }}
            className={`px-4 py-2 rounded-full text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'overview'
                ? 'bg-[#1677FF] text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t('inventory.tabOverview')}
          </button>
          <button
            type="button"
            data-active={activeTab === 'ledger' ? 'true' : undefined}
            onClick={() => {
              setActiveTab('ledger');
              setPage(1);
            }}
            className={`px-4 py-2 rounded-full text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'ledger'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t('inventory.tabLedger')} ({filteredMovements.length})
          </button>
        </div>

        {/* Item-Specific Stock Filter */}
        {items.length > 0 && (
          <div className="flex items-center gap-1.5 min-w-0">
            <PrettySelect
              value={activeItemFilter}
              onChange={(next) => {
                setSelectedItemFilter(next);
                if (next !== 'all') {
                  setStockFilter('all');
                }
                setPage(1);
              }}
              ariaLabel={t('inventory.filterByItemAria')}
              showTriggerDot
              triggerClassName={`px-3.5 py-2 rounded-full text-xs font-bold border transition-colors whitespace-nowrap min-w-[185px] max-w-[260px] ${
                activeItemFilter !== 'all'
                  ? 'bg-blue-50 hover:bg-blue-100/80 border-blue-200 text-[#1677FF]'
                  : 'bg-white hover:bg-slate-50 border-slate-200/90 text-slate-800'
              }`}
              options={itemFilterOptions}
            />
            {activeItemFilter !== 'all' && (
              <button
                type="button"
                onClick={() => {
                  setSelectedItemFilter('all');
                  setPage(1);
                }}
                title={t('inventory.filterByItemClear')}
                aria-label={t('inventory.filterByItemClear')}
                className="w-8 h-8 rounded-full bg-[#F4F5F7] hover:bg-slate-200 text-slate-600 hover:text-slate-900 inline-flex items-center justify-center transition-colors cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}

        <div className="flex items-center gap-2 flex-wrap">
          {activeTab === 'overview' ? (
            <div
              data-segmented="true"
              className="inline-flex items-center p-1 rounded-full bg-[#F4F5F7] border border-slate-200/80 flex-wrap gap-0.5"
            >
              {(
                [
                  { id: 'all', label: t('inventory.filterAll'), activeCls: 'bg-[#111216] text-white' },
                  { id: 'tracked', label: t('inventory.filterTracked'), activeCls: 'bg-[#1677FF] text-white' },
                  { id: 'low', label: t('inventory.filterLow'), activeCls: 'bg-amber-500 text-slate-950' },
                  { id: 'out', label: t('inventory.filterOut'), activeCls: 'bg-rose-600 text-white' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  data-active={stockFilter === tab.id ? 'true' : undefined}
                  onClick={() => {
                    setStockFilter(tab.id);
                    setPage(1);
                  }}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    stockFilter === tab.id
                      ? tab.activeCls
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          ) : (
            <PrettySelect
              value={movementFilter}
              onChange={(v) => {
                setMovementFilter(v as 'all' | InventoryMovementType);
                setPage(1);
              }}
              ariaLabel={t('inventory.ledgerColType')}
              align="right"
              triggerClassName="px-3.5 py-2 rounded-full bg-[#F4F5F7] hover:bg-slate-200/80 text-xs font-semibold text-slate-800 whitespace-nowrap"
              options={[
                { value: 'all', label: t('status.all') },
                { value: 'purchase', label: t('inventory.typePurchase') },
                { value: 'sale', label: t('inventory.typeSale') },
                { value: 'adjustment', label: t('inventory.typeAdjustment') },
                { value: 'return', label: t('inventory.typeReturn') },
              ]}
            />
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
      </div>

      {/* Overview Table */}
      {activeTab === 'overview' && (
        <>
          {pagedItems.length === 0 ? (
            <div className="border border-slate-200/80 rounded-3xl py-14 px-6 text-center bg-[#FAFAFB]">
              <p className="text-base font-bold text-slate-900 mb-1">{t('inventory.emptyTitle')}</p>
              <p className="text-sm text-slate-500 mb-5">{t('inventory.emptyDesc')}</p>
              {canManage && items.length === 0 && (
                <button
                  type="button"
                  onClick={onAddItem}
                  className="px-5 py-2.5 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] text-white text-sm font-semibold cursor-pointer"
                >
                  {t('items.addFirst')}
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="w-full overflow-x-auto">
                <table className="w-full min-w-[840px] border-collapse">
                  <thead>
                    <tr className="text-left text-xs font-bold uppercase tracking-wider text-slate-600 bg-gradient-to-r from-blue-50/70 via-indigo-50/50 to-emerald-50/50 dark:from-[#182234] dark:via-[#182032] dark:to-[#142329] border-b border-blue-100/80 dark:border-slate-700/60">
                      <th className="py-3.5 pl-3 pr-3 rounded-l-xl">{t('inventory.colItem')}</th>
                      <th className="py-3.5 px-3">{t('inventory.colSkuCat')}</th>
                      <th className="py-3.5 px-3 text-right">{t('inventory.colPeriodAvgCost')}</th>
                      <th className="py-3.5 px-3 text-right">{t('inventory.colSellPrice')}</th>
                      <th className="py-3.5 px-3 text-right">{t('inventory.colStockLevel')}</th>
                      <th className="py-3.5 px-3 text-right">{t('inventory.colStockValue')}</th>
                      <th className="py-3.5 px-3">{t('inventory.colStatus')}</th>
                      <th className="py-3.5 px-3 text-center whitespace-nowrap">
                        {t('inventory.colShowInInvoice')}
                      </th>
                      <th className="py-3.5 pl-3 pr-3 text-right rounded-r-xl">{t('common.actions')}</th>
                    </tr>
                  </thead>
                  <tbody
                    data-striped={stripedRows ? 'true' : undefined}
                    className="divide-y divide-slate-100/90 text-sm"
                  >
                    {pagedItems.map((it, idx) => {
                      const isShaded = stripedRows && idx % 2 === 1;
                      const tracked = Boolean(it.trackStock);
                      const qty = Number(it.stockQty ?? 0);
                      const alert = Number(it.lowStockAlert ?? 5);
                      const rateInfo = activeRateMap.get(it.id);
                      const cost = rateInfo ? rateInfo.rate : Number(it.costPrice ?? 0);
                      const stockVal = tracked ? round2(qty * cost) : 0;
                      const isOut = tracked && qty <= 0;
                      const isLow = tracked && qty > 0 && qty <= alert;
                      return (
                        <tr
                          key={it.id}
                          className={`transition-colors ${
                            isShaded
                              ? 'bg-[#F4F7FC] hover:bg-[#EBF2FF]/80'
                              : 'bg-white hover:bg-blue-50/35'
                          }`}
                        >
                          <td className={`py-4 pl-3 pr-3 ${stripedRows ? 'rounded-l-2xl' : ''}`}>
                            <p className="font-semibold text-slate-900">{it.name}</p>
                            {it.unitLabel && (
                              <p className="text-xs text-slate-500">
                                {t('items.perUnit', { unit: it.unitLabel })}
                              </p>
                            )}
                          </td>
                          <td className="py-4 px-3">
                            {it.sku ? (
                              <span className="block font-mono text-xs font-semibold text-indigo-700 dark:text-indigo-300">
                                {it.sku}
                              </span>
                            ) : (
                              <span className="text-xs text-slate-400">—</span>
                            )}
                            {it.category && (
                              <span className="block text-xs text-slate-500">{it.category}</span>
                            )}
                          </td>
                          <td className="py-4 px-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                            {cost > 0 ? (
                              <div>
                                <span className="font-semibold text-slate-800 dark:text-slate-200">
                                  {formatMoney(cost, currency)}
                                </span>
                                {rateInfo?.source === 'latest_day' && rateInfo.matchedDate && (
                                  <span className="block text-[10px] font-sans font-medium text-slate-400">
                                    {t('inventory.rateFallbackLatest', {
                                      date: formatShortDateLabel(rateInfo.matchedDate, lang),
                                    })}
                                  </span>
                                )}
                              </div>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="py-4 px-3 text-right font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                            {formatMoney(it.unitPrice, currency)}
                          </td>
                          <td
                            className={`py-4 px-3 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                              !tracked
                                ? 'text-slate-400'
                                : isOut
                                  ? 'text-rose-600 dark:text-red-400'
                                  : isLow
                                    ? 'text-amber-700 dark:text-amber-300'
                                    : 'text-emerald-700 dark:text-emerald-300'
                            }`}
                          >
                            {tracked ? `${qty} ${it.unitLabel || ''}` : '—'}
                          </td>
                          <td
                            className={`py-4 px-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${
                              tracked && stockVal < 0
                                ? 'text-rose-600 dark:text-red-400'
                                : 'text-blue-700 dark:text-blue-300'
                            }`}
                          >
                            {tracked ? formatMoney(stockVal, currency) : '—'}
                          </td>
                          <td className="py-4 px-3 whitespace-nowrap">
                            {!tracked ? (
                              <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-600">
                                {t('inventory.statusUntracked')}
                              </span>
                            ) : isOut ? (
                              <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-red-50 text-red-700">
                                {t('inventory.statusOut')}
                              </span>
                            ) : isLow ? (
                              <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-700">
                                {t('inventory.statusLow')}
                              </span>
                            ) : (
                              <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700">
                                {t('inventory.statusHealthy')}
                              </span>
                            )}
                          </td>
                          <td className="py-4 px-3 text-center whitespace-nowrap">
                            {canManage && onToggleShowInInvoice ? (
                              <button
                                type="button"
                                disabled={togglingInvoiceId === it.id}
                                onClick={() => handleToggleInvoiceFlag(it)}
                                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                                  it.showInInvoice === false
                                    ? 'bg-slate-100 hover:bg-slate-200 text-slate-600'
                                    : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700'
                                }`}
                              >
                                {it.showInInvoice === false ? (
                                  <EyeOff className="w-3.5 h-3.5" />
                                ) : (
                                  <Eye className="w-3.5 h-3.5" />
                                )}
                                <span>
                                  {it.showInInvoice === false
                                    ? t('inventory.invoiceHidden')
                                    : t('inventory.invoiceShown')}
                                </span>
                              </button>
                            ) : (
                              <span
                                className={`text-xs font-semibold ${
                                  it.showInInvoice === false ? 'text-slate-500' : 'text-emerald-700'
                                }`}
                              >
                                {it.showInInvoice === false
                                  ? t('inventory.invoiceHidden')
                                  : t('inventory.invoiceShown')}
                              </span>
                            )}
                          </td>
                          <td className={`py-4 pl-3 pr-3 text-right ${stripedRows ? 'rounded-r-2xl' : ''}`}>
                            {canManage && (
                              <div className="inline-flex items-center justify-end gap-2">
                                {tracked ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setAdjustItemId(it.id);
                                      setAdjustModalOpen(true);
                                    }}
                                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                                  >
                                    <SlidersHorizontal className="w-3 h-3" />
                                    {t('inventory.quickAdjust')}
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => onEditItem({ ...it, trackStock: true })}
                                    className="px-3.5 py-1.5 rounded-full bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-semibold cursor-pointer whitespace-nowrap"
                                  >
                                    {t('inventory.enableTracking')}
                                  </button>
                                )}
                              </div>
                            )}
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
                total={filteredItems.length}
                onPageChange={setPage}
              />
            </>
          )}
        </>
      )}

      {/* Movement Ledger Tab */}
      {activeTab === 'ledger' && (
        <>
          {pagedMovements.length === 0 ? (
            <div className="border border-slate-200/80 rounded-3xl py-14 px-6 text-center bg-[#FAFAFB]">
              <p className="text-base font-bold text-slate-900 mb-1">
                {t('inventory.ledgerEmptyTitle')}
              </p>
              <p className="text-sm text-slate-500">{t('inventory.ledgerEmptyDesc')}</p>
            </div>
          ) : (
            <>
              <div className="w-full overflow-x-auto">
                <table className="w-full min-w-[740px] border-collapse">
                  <thead>
                    <tr className="text-left text-xs font-bold uppercase tracking-wider text-slate-600 bg-gradient-to-r from-indigo-50/70 via-blue-50/50 to-emerald-50/50 dark:from-[#182032] dark:via-[#182234] dark:to-[#142329] border-b border-indigo-100/80 dark:border-slate-700/60">
                      <th className="py-3.5 pl-3 pr-3 rounded-l-xl">{t('inventory.ledgerColDate')}</th>
                      <th className="py-3.5 px-3">{t('inventory.ledgerColItem')}</th>
                      <th className="py-3.5 px-3">{t('inventory.ledgerColType')}</th>
                      <th className="py-3.5 px-3 text-right">{t('inventory.ledgerColQty')}</th>
                      <th className="py-3.5 px-3 text-right">{t('inventory.ledgerColUnitCost')}</th>
                      <th className="py-3.5 px-3">{t('inventory.ledgerColReference')}</th>
                      <th className="py-3.5 px-3">{t('inventory.ledgerColBy')}</th>
                      <th className="py-3.5 pl-3 pr-3 text-right rounded-r-xl">{t('common.actions')}</th>
                    </tr>
                  </thead>
                  <tbody
                    data-striped={stripedRows ? 'true' : undefined}
                    className="divide-y divide-slate-100/90 text-sm"
                  >
                    {pagedMovements.map((m, idx) => {
                      const isShaded = stripedRows && idx % 2 === 1;
                      const isPositive = m.quantityDelta >= 0;
                      const isInvoiceRef = m.referenceType === 'invoice';
                      const typeLabel = t(
                        m.movementType === 'purchase'
                          ? 'inventory.typePurchase'
                          : m.movementType === 'sale'
                            ? 'inventory.typeSale'
                            : m.movementType === 'return'
                              ? 'inventory.typeReturn'
                              : 'inventory.typeAdjustment'
                      );
                      return (
                        <tr
                          key={m.id}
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
                            {formatDisplayDate(m.movementDate || m.createdAt)}
                          </td>
                          <td className="py-4 px-3 font-semibold text-slate-900">{m.itemName}</td>
                          <td className="py-4 px-3 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold ${
                                m.movementType === 'purchase' || m.movementType === 'return'
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : m.movementType === 'sale'
                                    ? 'bg-blue-50 text-[#1677FF]'
                                    : 'bg-amber-50 text-amber-700'
                              }`}
                            >
                              {isPositive ? (
                                <ArrowDownLeft className="w-3 h-3" />
                              ) : (
                                <ArrowUpRight className="w-3 h-3" />
                              )}
                              {typeLabel}
                            </span>
                          </td>
                          <td
                            className={`py-4 px-3 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                              isPositive ? 'text-emerald-600' : 'text-red-600'
                            }`}
                          >
                            {isPositive ? `+${m.quantityDelta}` : m.quantityDelta}
                          </td>
                          <td className="py-4 px-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                            {m.unitCost > 0 ? formatMoney(m.unitCost, currency) : '—'}
                          </td>
                          <td className="py-4 px-3 max-w-[220px]">
                            {m.referenceLabel && (
                              <span className="block font-mono text-xs font-semibold text-slate-800 truncate">
                                {m.referenceLabel}
                              </span>
                            )}
                            <span className="block text-xs text-slate-500 truncate">
                              {isInvoiceRef ? formatInvoiceMovementNote(m.note, t) : m.note || '—'}
                            </span>
                          </td>
                          <td className="py-4 px-3 text-xs text-slate-500 whitespace-nowrap">
                            {m.createdByName || '—'}
                          </td>
                          <td className={`py-4 pl-3 pr-3 text-right ${stripedRows ? 'rounded-r-2xl' : ''}`}>
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setViewingMovement(m)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[#111216] hover:bg-slate-800 text-white text-xs font-medium cursor-pointer whitespace-nowrap"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                {t('common.details')}
                              </button>
                              {canManage && (
                                <button
                                  type="button"
                                  disabled={deletingId === m.id}
                                  onClick={async () => {
                                    setDeletingId(m.id);
                                    try {
                                      await onDeleteMovement(m);
                                    } finally {
                                      setDeletingId(null);
                                    }
                                  }}
                                  title={t('common.delete')}
                                  aria-label={t('common.delete')}
                                  className="w-8 h-8 rounded-full bg-red-50 hover:bg-red-100 text-red-600 inline-flex items-center justify-center cursor-pointer disabled:opacity-50 transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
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
                total={filteredMovements.length}
                onPageChange={setPage}
              />
            </>
          )}
        </>
      )}

      <MovementDetailsModal
        movement={viewingMovement}
        item={viewingMovement ? itemById.get(viewingMovement.itemId) : undefined}
        currency={currency}
        onClose={() => setViewingMovement(null)}
      />
    </div>
  );
});

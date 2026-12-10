import React, { useMemo } from 'react';
import { Check, Copy, FilePlus2, Pencil, Trash2, Wallet } from 'lucide-react';
import {
  BusinessProfile,
  CatalogItem,
  ClientRecord,
  formatDisplayDate,
  formatMoney,
  getEffectiveInvoiceStatus,
  getInvoiceBalanceDue,
  getInvoicePaidAmount,
  InventoryMovementRecord,
  InvoiceRecord,
  roundCurrency,
} from '../types/invoice';
import { useLanguage } from '../lib/i18n';
import {
  buildWhatsAppUrl,
  renderInvoiceWhatsAppMessage,
  WhatsAppIcon,
} from '../lib/shareUtils';
import { getClientDotClass } from './PrettySelect';

interface InvoiceTableProps {
  invoices: InvoiceRecord[];
  clients?: ClientRecord[];
  profiles?: BusinessProfile[];
  items?: CatalogItem[];
  inventoryMovements?: InventoryMovementRecord[];
  whatsappTemplate?: string;
  selectedIds: string[];
  onToggleSelect: (id: string) => void;
  onToggleSelectAll: (ids: string[]) => void;
  onViewDetails: (invoice: InvoiceRecord) => void;
  onEdit: (invoice: InvoiceRecord) => void;
  onDelete: (invoice: InvoiceRecord) => void;
  onCopyLink?: (invoice: InvoiceRecord) => void;
  onCollectPayment?: (invoice: InvoiceRecord) => void;
  canDelete?: boolean;
  onCreateNew: () => void;
  onLoadSample?: () => void;
  emptyHasFilters: boolean;
  onClearFilters?: () => void;
}

export const InvoiceTable = React.memo(function InvoiceTable({
  invoices,
  clients = [],
  profiles = [],
  items = [],
  inventoryMovements = [],
  whatsappTemplate,
  selectedIds,
  onToggleSelect,
  onToggleSelectAll,
  onViewDetails,
  onEdit,
  onDelete,
  onCopyLink,
  onCollectPayment,
  canDelete = true,
  onCreateNew,
  onLoadSample,
  emptyHasFilters,
  onClearFilters,
}: InvoiceTableProps) {
  const { lang, t, stripedRows } = useLanguage();
  const clientById = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);
  const profileById = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);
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

  const movementCostByInvoiceItem = useMemo(() => {
    const byInv = new Map<string, Map<string, number>>();
    for (const mov of inventoryMovements) {
      if (mov.referenceType !== 'invoice' || !mov.referenceId || !mov.itemId) continue;
      const cost =
        Number(mov.totalCost || 0) > 0
          ? Number(mov.totalCost)
          : Math.abs(Number(mov.quantityDelta || 0)) * Number(mov.unitCost || 0);
      if (cost <= 0) continue;
      let itemMap = byInv.get(mov.referenceId);
      if (!itemMap) {
        itemMap = new Map<string, number>();
        byInv.set(mov.referenceId, itemMap);
      }
      itemMap.set(mov.itemId, roundCurrency((itemMap.get(mov.itemId) || 0) + cost));
    }
    return byInv;
  }, [inventoryMovements]);

  const computeInvoiceProfitSummary = (inv: InvoiceRecord) => {
    if (inv.docType === 'estimate' || inv.status === 'draft') {
      return null;
    }
    const invMovMap = movementCostByInvoiceItem.get(inv.id);
    const usedMovItemIds = new Set<string>();
    let cogs = 0;

    for (const li of inv.lineItems || []) {
      const qty = Math.max(0, Number(li.quantity || 0));
      const matched =
        (li.itemId ? itemsCostLookup.byId.get(li.itemId) : undefined) ||
        itemsCostLookup.byName.get((li.name || '').trim().toLowerCase());
      const resolvedItemId = li.itemId || matched?.id;
      const movCost = resolvedItemId && invMovMap ? invMovMap.get(resolvedItemId) : undefined;

      if (movCost !== undefined && resolvedItemId && !usedMovItemIds.has(resolvedItemId)) {
        cogs += movCost;
        usedMovItemIds.add(resolvedItemId);
      } else if (matched && (matched.trackStock || Number(matched.costPrice || 0) > 0)) {
        cogs += qty * Number(matched.costPrice || 0);
      }
    }

    if (invMovMap) {
      for (const [mid, mCost] of invMovMap.entries()) {
        if (!usedMovItemIds.has(mid)) {
          cogs += mCost;
        }
      }
    }

    const roundedCogs = roundCurrency(cogs);
    const revenue = roundCurrency(Number(inv.totalAmount || 0));
    const profit = roundCurrency(revenue - roundedCogs);
    return {
      revenue,
      cogs: roundedCogs,
      profit,
    };
  };

  const formatCompactQty = (qty: number): string => {
    const rounded = Math.round(qty * 1000) / 1000;
    return Number.isInteger(rounded) ? String(rounded) : String(rounded);
  };

  const computeInvoiceQtyCostSummary = (inv: InvoiceRecord) => {
    const lineItems = inv.lineItems || [];
    if (lineItems.length === 0) return null;

    const invMovMap = movementCostByInvoiceItem.get(inv.id);
    const totalQtyByResolvedItemId = new Map<string, number>();
    for (const li of lineItems) {
      const qty = Math.max(0, Number(li.quantity || 0));
      if (qty <= 0) continue;
      const matched =
        (li.itemId ? itemsCostLookup.byId.get(li.itemId) : undefined) ||
        itemsCostLookup.byName.get((li.name || '').trim().toLowerCase());
      const resolvedItemId = li.itemId || matched?.id;
      if (resolvedItemId) {
        totalQtyByResolvedItemId.set(
          resolvedItemId,
          (totalQtyByResolvedItemId.get(resolvedItemId) || 0) + qty
        );
      }
    }

    const qtyParts: string[] = [];
    const costRateParts: string[] = [];
    const seenCostRates = new Set<string>();

    for (const li of lineItems) {
      const qty = Math.max(0, Number(li.quantity || 0));
      if (qty <= 0) continue;
      const matched =
        (li.itemId ? itemsCostLookup.byId.get(li.itemId) : undefined) ||
        itemsCostLookup.byName.get((li.name || '').trim().toLowerCase());
      const resolvedItemId = li.itemId || matched?.id;
      const unitLabel = (matched?.unitLabel || '').trim() || 'Unit';
      qtyParts.push(`${formatCompactQty(qty)} ${unitLabel}`);

      let unitCost = 0;
      const movCost = resolvedItemId && invMovMap ? invMovMap.get(resolvedItemId) : undefined;
      const itemTotalQty = resolvedItemId ? totalQtyByResolvedItemId.get(resolvedItemId) || qty : qty;
      if (movCost !== undefined && itemTotalQty > 0) {
        unitCost = roundCurrency(movCost / itemTotalQty);
      } else if (matched && (matched.trackStock || Number(matched.costPrice || 0) > 0)) {
        unitCost = roundCurrency(Number(matched.costPrice || 0));
      }

      if (unitCost > 0) {
        const rateStr = `${formatMoney(unitCost, inv.currency)}/${unitLabel}`;
        if (!seenCostRates.has(rateStr)) {
          seenCostRates.add(rateStr);
          costRateParts.push(rateStr);
        }
      }
    }

    if (qtyParts.length === 0) return null;
    return {
      qtyText: qtyParts.join(', '),
      costRateText: costRateParts.length > 0 ? `(${costRateParts.join(', ')})` : '',
    };
  };

  const allVisibleIds = invoices.map((i) => i.id);
  const allSelected =
    allVisibleIds.length > 0 && allVisibleIds.every((id) => selectedIds.includes(id));

  if (invoices.length === 0) {
    return (
      <div className="border border-slate-200/80 rounded-3xl py-14 px-6 text-center bg-[#FAFAFB]">
        <div className="w-12 h-12 rounded-2xl bg-blue-50 text-[#1677FF] flex items-center justify-center mx-auto mb-3.5">
          <FilePlus2 className="w-6 h-6" />
        </div>
        <h3 className="text-base font-bold text-slate-900 mb-1">
          {emptyHasFilters ? t('invoices.emptyFilteredTitle') : t('invoices.emptyTitle')}
        </h3>
        <p className="text-sm text-slate-500 max-w-sm mx-auto mb-6">
          {emptyHasFilters ? t('invoices.emptyFilteredDesc') : t('invoices.emptyDesc')}
        </p>
        <div className="flex items-center justify-center gap-3 flex-wrap">
          {emptyHasFilters && onClearFilters ? (
            <button
              type="button"
              onClick={onClearFilters}
              className="px-5 py-2.5 rounded-full bg-[#111216] hover:bg-slate-800 text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              {t('filter.resetFilters')}
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={onCreateNew}
                className="px-5 py-2.5 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                {t('invoices.createFirst')}
              </button>
              {onLoadSample && (
                <button
                  type="button"
                  onClick={onLoadSample}
                  className="px-5 py-2.5 rounded-full bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-sm font-semibold transition-colors cursor-pointer"
                >
                  {t('invoices.loadSample')}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <>
      {/* Mobile & Small Tablet Card View (< 1024px) */}
      <div className="lg:hidden space-y-3">
        {invoices.map((inv, idx) => {
          const isSelected = selectedIds.includes(inv.id);
          const isShaded = stripedRows && idx % 2 === 1;
          const client = clientById.get(inv.clientId);
          const profile = profileById.get(inv.profileId);
          const paid = getInvoicePaidAmount(inv);
          const due = getInvoiceBalanceDue(inv);
          const profitSummary = computeInvoiceProfitSummary(inv);
          const qtyCostSummary = computeInvoiceQtyCostSummary(inv);
          const effectiveStatus = getEffectiveInvoiceStatus(inv);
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
          const message = renderInvoiceWhatsAppMessage({
            template: whatsappTemplate,
            lang,
            invoice: inv,
            businessName: profile?.name || inv.profileName,
            clientName: client?.name || inv.clientName,
            statusLabel,
          });
          const waUrl = buildWhatsAppUrl(client?.phoneNumber || '', message);

          return (
            <div
              key={inv.id}
              className={`rounded-2xl border border-slate-200/80 p-4 space-y-3 transition-colors ${
                isShaded ? 'bg-[#F4F7FC]' : 'bg-white'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    aria-label={`Select ${inv.invoiceNumber}`}
                    onClick={() => onToggleSelect(inv.id)}
                    className={`w-[18px] h-[18px] rounded-full border-2 flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#1677FF] border-[#1677FF] text-white'
                        : 'border-[#1677FF]/55 bg-white hover:border-[#1677FF]'
                    }`}
                  >
                    {isSelected && <Check className="w-3 h-3" strokeWidth={3} />}
                  </button>
                  <div className="min-w-0">
                    <p className="font-mono font-bold text-sm text-slate-900 tabular-nums truncate">
                      {inv.invoiceNumber}
                    </p>
                    <p className="text-xs text-slate-500 tabular-nums">
                      {formatDisplayDate(inv.issueDate)}
                    </p>
                  </div>
                </div>

                <span
                  className={`inline-flex items-center px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap ${statusBadgeClass}`}
                >
                  {statusLabel}
                </span>
              </div>

              <div className="flex items-center justify-between gap-3 pt-1">
                <div className="min-w-0">
                  <p className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900 max-w-full">
                    <span
                      className={`w-2.5 h-2.5 rounded-full shrink-0 ${getClientDotClass(
                        inv.clientId || inv.clientName
                      )}`}
                    />
                    <span className="truncate">{inv.clientName}</span>
                  </p>
                  <p className="text-xs text-slate-500 truncate">{inv.profileName}</p>
                </div>
                <div className="text-right shrink-0">
                  <p className="font-mono text-base font-bold text-slate-900 tabular-nums">
                    {formatMoney(inv.totalAmount, inv.currency)}
                  </p>
                  {effectiveStatus !== 'draft' && (
                    <div className="flex items-center justify-end gap-2 text-[11px] font-mono tabular-nums mt-0.5">
                      <span className={paid > 0 ? 'text-emerald-700 font-semibold' : 'text-slate-400'}>
                        {t('invoices.colPaidAmount')}: {formatMoney(paid, inv.currency)}
                      </span>
                      <span className="text-slate-300">·</span>
                      <span className={due > 0 ? 'text-red-600 font-semibold' : 'text-slate-400'}>
                        {t('invoices.colDueAmount')}: {formatMoney(due, inv.currency)}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <div className="flex items-center gap-2 flex-wrap">
                  {inv.createdByName ? (
                    <span
                      title={inv.createdByName}
                      className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold max-w-[150px] creator-badge-neutral"
                    >
                      <span className="truncate">{inv.createdByName}</span>
                    </span>
                  ) : (
                    <span className="text-xs text-slate-400">—</span>
                  )}
                  {profitSummary && (
                    <div className="text-[10.5px] leading-[13px] tabular-nums">
                      <div
                        className={`font-semibold whitespace-nowrap ${
                          profitSummary.profit > 0
                            ? 'text-emerald-700'
                            : profitSummary.profit < 0
                              ? 'text-red-600'
                              : 'text-slate-600'
                        }`}
                      >
                        <span>
                          {profitSummary.profit > 0
                            ? t('invoices.profitBadge')
                            : profitSummary.profit < 0
                              ? t('invoices.lossBadge')
                              : t('invoices.evenBadge')}
                          :{' '}
                        </span>
                        <span className="font-mono">
                          {profitSummary.profit > 0
                            ? `+${formatMoney(profitSummary.profit, inv.currency)}`
                            : profitSummary.profit < 0
                              ? `-${formatMoney(Math.abs(profitSummary.profit), inv.currency)}`
                              : formatMoney(0, inv.currency)}
                        </span>
                      </div>
                      <div className="font-medium text-slate-500 whitespace-nowrap">
                        <span>{t('invoices.costShort')}: </span>
                        <span className="font-mono">
                          {formatMoney(profitSummary.cogs, inv.currency)}
                        </span>
                      </div>
                    </div>
                  )}
                  {qtyCostSummary && (
                    <div
                      className="text-[10.5px] leading-[13px] tabular-nums max-w-[160px]"
                      title={[qtyCostSummary.qtyText, qtyCostSummary.costRateText].filter(Boolean).join(' ')}
                    >
                      <div className="font-semibold font-mono text-slate-700 truncate">
                        {qtyCostSummary.qtyText}
                      </div>
                      {qtyCostSummary.costRateText && (
                        <div className="font-medium font-mono text-slate-500 truncate">
                          {qtyCostSummary.costRateText}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1.5 flex-wrap justify-end">
                  <a
                    href={waUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={t('whatsapp.sendInvoice')}
                    aria-label={`${t('whatsapp.sendInvoice')} ${inv.invoiceNumber}`}
                    className="w-8 h-8 rounded-full bg-[#25D366] hover:bg-[#1EBE5D] text-white flex items-center justify-center transition-colors shrink-0"
                  >
                    <WhatsAppIcon className="w-4 h-4" />
                  </a>
                  {onCopyLink && (
                    <button
                      type="button"
                      disabled={!inv.shareToken}
                      onClick={() => onCopyLink(inv)}
                      title={t('share.copyLink')}
                      aria-label={`${t('share.copyLink')} ${inv.invoiceNumber}`}
                      className="w-8 h-8 rounded-full bg-[#F4F5F7] text-slate-700 hover:bg-slate-200 flex items-center justify-center transition-colors shrink-0 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {onCollectPayment && due > 0 && effectiveStatus !== 'draft' && (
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
                    onClick={() => onViewDetails(inv)}
                    className="px-3.5 py-1.5 rounded-full bg-[#111216] hover:bg-slate-800 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {t('common.details')}
                  </button>
                  <button
                    type="button"
                    onClick={() => onEdit(inv)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#F4F5F7] hover:bg-slate-200 text-slate-800 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Pencil className="w-3 h-3" />
                    {t('common.edit')}
                  </button>
                  {canDelete && (
                    <button
                      type="button"
                      onClick={() => onDelete(inv)}
                      aria-label={`Delete ${inv.invoiceNumber}`}
                      className="w-8 h-8 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Laptop & Monitor Responsive Table View (>= 1024px) */}
      <div className="hidden lg:block w-full overflow-x-auto">
        <table className="w-full border-collapse">
          <thead>
            <tr className="bg-[#F4F5F7] text-left text-xs xl:text-[13px] font-bold text-slate-900">
              <th className="py-3 pl-3 pr-1.5 xl:py-3.5 xl:pl-4 xl:pr-2 w-8 xl:w-10 rounded-l-full">
                <button
                  type="button"
                  aria-label="Select all invoices"
                  onClick={() => onToggleSelectAll(allVisibleIds)}
                  className={`w-[18px] h-[18px] rounded-full border-2 flex items-center justify-center transition-colors cursor-pointer ${
                    allSelected
                      ? 'bg-[#1677FF] border-[#1677FF] text-white'
                      : 'border-[#1677FF]/60 bg-white'
                  }`}
                >
                  {allSelected && <Check className="w-3 h-3" strokeWidth={3} />}
                </button>
              </th>
              <th className="py-3 px-1.5 xl:py-3.5 xl:px-2 2xl:px-2.5 whitespace-nowrap">
                {t('invoices.colNumber')}
              </th>
              <th className="py-3 px-1.5 xl:py-3.5 xl:px-2 2xl:px-2.5 whitespace-nowrap">
                {t('invoices.colClient')}
              </th>
              <th className="py-3 px-1.5 xl:py-3.5 xl:px-2 2xl:px-2.5 whitespace-nowrap">
                {t('invoices.colProfile')}
              </th>
              <th className="py-3 px-1.5 xl:py-3.5 xl:px-2 2xl:px-2.5 whitespace-nowrap">
                {t('invoices.colDate')}
              </th>
              <th className="py-3 px-1.5 xl:py-3.5 xl:px-2 2xl:px-2.5 whitespace-nowrap">
                {t('invoices.colAmount')}
              </th>
              <th className="py-3 px-1.5 xl:py-3.5 xl:px-2 2xl:px-2.5 whitespace-nowrap">
                {t('invoices.colPaidAmount')}
              </th>
              <th className="py-3 px-1.5 xl:py-3.5 xl:px-2 2xl:px-2.5 whitespace-nowrap">
                {t('invoices.colDueAmount')}
              </th>
              <th className="py-3 px-1.5 xl:py-3.5 xl:px-2 2xl:px-2.5 whitespace-nowrap">
                {t('invoices.colStatus')}
              </th>
              <th className="py-3 px-1.5 xl:py-3.5 xl:px-2 2xl:px-2.5 whitespace-nowrap">
                {t('invoices.colCreatedBy')}
              </th>
              <th className="py-3 px-1.5 xl:py-3.5 xl:px-2 2xl:px-2.5 whitespace-nowrap">
                {t('invoices.colProfitLoss')}
              </th>
              <th className="py-3 px-1.5 xl:py-3.5 xl:px-2 2xl:px-2.5 whitespace-nowrap">
                {t('invoices.colQtyCost')}
              </th>
              <th className="py-3 pl-1.5 pr-3 xl:py-3.5 xl:pl-2 xl:pr-4 rounded-r-full text-right whitespace-nowrap">
                {t('common.actions')}
              </th>
            </tr>
          </thead>
          <tbody
            data-striped={stripedRows ? 'true' : undefined}
            className="divide-y divide-slate-100/90 text-xs xl:text-[13px] 2xl:text-sm"
          >
            {invoices.map((inv, idx) => {
              const isSelected = selectedIds.includes(inv.id);
              const isShaded = stripedRows && idx % 2 === 1;
              const paid = getInvoicePaidAmount(inv);
              const due = getInvoiceBalanceDue(inv);
              const profitSummary = computeInvoiceProfitSummary(inv);
              const qtyCostSummary = computeInvoiceQtyCostSummary(inv);
              const effectiveStatus = getEffectiveInvoiceStatus(inv);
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
              return (
                <tr
                  key={inv.id}
                  className={`transition-colors group ${
                    isShaded
                      ? 'bg-[#F4F7FC] hover:bg-[#EBF2FF]/80'
                      : 'bg-white hover:bg-slate-50/90'
                  }`}
                >
                  <td className={`py-3.5 xl:py-4 pl-3 pr-1.5 xl:pl-4 xl:pr-2 ${stripedRows ? 'rounded-l-2xl' : ''}`}>
                    <button
                      type="button"
                      aria-label={`Select ${inv.invoiceNumber}`}
                      onClick={() => onToggleSelect(inv.id)}
                      className={`w-[18px] h-[18px] rounded-full border-2 flex items-center justify-center transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-[#1677FF] border-[#1677FF] text-white'
                          : 'border-[#1677FF]/55 bg-white hover:border-[#1677FF]'
                      }`}
                    >
                      {isSelected && <Check className="w-3 h-3" strokeWidth={3} />}
                    </button>
                  </td>
                  <td className="py-3.5 xl:py-4 px-1.5 xl:px-2 2xl:px-2.5 font-mono font-medium text-slate-800 tabular-nums whitespace-nowrap">
                    {inv.invoiceNumber}
                  </td>
                  <td
                    className="py-3.5 xl:py-4 px-1.5 xl:px-2 2xl:px-2.5 text-slate-800 max-w-[110px] xl:max-w-[150px] 2xl:max-w-[185px] font-medium"
                    title={inv.clientName}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-2.5 h-2.5 rounded-full shrink-0 ${getClientDotClass(
                          inv.clientId || inv.clientName
                        )}`}
                      />
                      <span className="truncate">{inv.clientName}</span>
                    </div>
                  </td>
                  <td
                    className="py-3.5 xl:py-4 px-1.5 xl:px-2 2xl:px-2.5 text-slate-600 max-w-[84px] xl:max-w-[115px] 2xl:max-w-[145px] truncate"
                    title={inv.profileName}
                  >
                    {inv.profileName}
                  </td>
                  <td className="py-3.5 xl:py-4 px-1.5 xl:px-2 2xl:px-2.5 text-slate-700 whitespace-nowrap tabular-nums">
                    {formatDisplayDate(inv.issueDate)}
                  </td>
                  <td className="py-3.5 xl:py-4 px-1.5 xl:px-2 2xl:px-2.5 font-mono font-semibold text-slate-900 whitespace-nowrap tabular-nums">
                    {formatMoney(inv.totalAmount, inv.currency)}
                  </td>
                  <td className="py-3.5 xl:py-4 px-1.5 xl:px-2 2xl:px-2.5 font-mono whitespace-nowrap tabular-nums">
                    {effectiveStatus === 'draft' ? (
                      <span className="text-slate-400 font-normal">—</span>
                    ) : (
                      <span
                        className={
                          paid > 0
                            ? 'font-semibold text-emerald-700'
                            : 'font-medium text-slate-400'
                        }
                      >
                        {formatMoney(paid, inv.currency)}
                      </span>
                    )}
                  </td>
                  <td className="py-3.5 xl:py-4 px-1.5 xl:px-2 2xl:px-2.5 font-mono whitespace-nowrap tabular-nums">
                    {effectiveStatus === 'draft' ? (
                      <span className="text-slate-400 font-normal">—</span>
                    ) : (
                      <span
                        className={
                          due > 0
                            ? 'font-semibold text-red-600'
                            : 'font-medium text-slate-400'
                        }
                      >
                        {formatMoney(due, inv.currency)}
                      </span>
                    )}
                  </td>
                  <td className="py-3.5 xl:py-4 px-1.5 xl:px-2 2xl:px-2.5 whitespace-nowrap">
                    <span
                      className={`inline-flex items-center px-2.5 xl:px-3.5 py-1 xl:py-1.5 rounded-full text-[11px] xl:text-xs font-bold whitespace-nowrap ${statusBadgeClass}`}
                    >
                      {statusLabel}
                    </span>
                  </td>
                  <td className="py-3.5 xl:py-4 px-1.5 xl:px-2 2xl:px-2.5 whitespace-nowrap">
                    {inv.createdByName ? (
                      <span
                        title={inv.createdByName}
                        className="inline-flex items-center px-2.5 xl:px-3.5 py-1 xl:py-1.5 rounded-full text-[11px] xl:text-xs font-semibold max-w-[92px] xl:max-w-[125px] 2xl:max-w-[155px] creator-badge-neutral"
                      >
                        <span className="truncate">{inv.createdByName}</span>
                      </span>
                    ) : (
                      <span className="text-slate-400 font-normal">—</span>
                    )}
                  </td>
                  <td className="py-2.5 xl:py-3 px-1.5 xl:px-2 2xl:px-2.5 whitespace-nowrap tabular-nums">
                    {profitSummary ? (
                      <div className="text-[10.5px] leading-[13px] tabular-nums">
                        <div
                          className={`font-semibold whitespace-nowrap ${
                            profitSummary.profit > 0
                              ? 'text-emerald-700'
                              : profitSummary.profit < 0
                                ? 'text-red-600'
                                : 'text-slate-600'
                          }`}
                        >
                          <span>
                            {profitSummary.profit > 0
                              ? t('invoices.profitBadge')
                              : profitSummary.profit < 0
                                ? t('invoices.lossBadge')
                                : t('invoices.evenBadge')}
                            :{' '}
                          </span>
                          <span className="font-mono">
                            {profitSummary.profit > 0
                              ? `+${formatMoney(profitSummary.profit, inv.currency)}`
                              : profitSummary.profit < 0
                                ? `-${formatMoney(Math.abs(profitSummary.profit), inv.currency)}`
                                : formatMoney(0, inv.currency)}
                          </span>
                        </div>
                        <div className="font-medium text-slate-500 whitespace-nowrap">
                          <span>{t('invoices.costShort')}: </span>
                          <span className="font-mono">
                            {formatMoney(profitSummary.cogs, inv.currency)}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <span className="text-slate-400 font-normal">—</span>
                    )}
                  </td>
                  <td
                    className="py-2.5 xl:py-3 px-1.5 xl:px-2 2xl:px-2.5 whitespace-nowrap tabular-nums max-w-[140px] xl:max-w-[175px]"
                    title={
                      qtyCostSummary
                        ? [qtyCostSummary.qtyText, qtyCostSummary.costRateText]
                            .filter(Boolean)
                            .join(' ')
                        : undefined
                    }
                  >
                    {qtyCostSummary ? (
                      <div className="text-[10.5px] leading-[13px] tabular-nums">
                        <div className="font-semibold font-mono text-slate-800 truncate">
                          {qtyCostSummary.qtyText}
                        </div>
                        {qtyCostSummary.costRateText && (
                          <div className="font-medium font-mono text-slate-500 truncate">
                            {qtyCostSummary.costRateText}
                          </div>
                        )}
                      </div>
                    ) : (
                      <span className="text-slate-400 font-normal">—</span>
                    )}
                  </td>
                  <td className={`py-3.5 xl:py-4 pl-1.5 pr-3 xl:pl-2.5 xl:pr-4 ${stripedRows ? 'rounded-r-2xl' : ''}`}>
                    <div className="flex items-center justify-end gap-1 xl:gap-1.5">
                      {(() => {
                        const client = clientById.get(inv.clientId);
                        const profile = profileById.get(inv.profileId);
                        const message = renderInvoiceWhatsAppMessage({
                          template: whatsappTemplate,
                          lang,
                          invoice: inv,
                          businessName: profile?.name || inv.profileName,
                          clientName: client?.name || inv.clientName,
                          statusLabel,
                        });
                        const waUrl = buildWhatsAppUrl(client?.phoneNumber || '', message);
                        return (
                          <a
                            href={waUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={t('whatsapp.sendInvoice')}
                            aria-label={`${t('whatsapp.sendInvoice')} ${inv.invoiceNumber}`}
                            className="w-7 h-7 xl:w-8 xl:h-8 rounded-full bg-[#25D366] hover:bg-[#1EBE5D] text-white flex items-center justify-center transition-colors shrink-0"
                          >
                            <WhatsAppIcon className="w-3.5 h-3.5 xl:w-4 xl:h-4" />
                          </a>
                        );
                      })()}
                      {onCollectPayment && due > 0 && effectiveStatus !== 'draft' && (
                        <button
                          type="button"
                          onClick={() => onCollectPayment(inv)}
                          title={t('payments.collectBtn')}
                          aria-label={`${t('payments.collectBtn')} ${inv.invoiceNumber}`}
                          className="w-7 h-7 xl:w-8 xl:h-8 rounded-full bg-emerald-50 hover:bg-emerald-100 text-emerald-700 flex items-center justify-center transition-colors shrink-0 cursor-pointer"
                        >
                          <Wallet className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {onCopyLink && (
                        <button
                          type="button"
                          disabled={!inv.shareToken}
                          onClick={() => onCopyLink(inv)}
                          title={t('share.copyLink')}
                          aria-label={`${t('share.copyLink')} ${inv.invoiceNumber}`}
                          className={`w-7 h-7 xl:w-8 xl:h-8 rounded-full flex items-center justify-center transition-colors shrink-0 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer ${
                            isShaded
                              ? 'bg-white border border-slate-200/80 text-slate-700 hover:bg-slate-100'
                              : 'bg-[#F4F5F7] text-slate-700 hover:bg-slate-200'
                          }`}
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onViewDetails(inv)}
                        className="px-2.5 xl:px-3.5 2xl:px-4 py-1.5 rounded-full bg-[#111216] hover:bg-slate-800 text-white text-[11px] xl:text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {t('common.details')}
                      </button>
                      <button
                        type="button"
                        onClick={() => onEdit(inv)}
                        className={`inline-flex items-center gap-1 xl:gap-1.5 px-2.5 xl:px-3.5 py-1.5 rounded-full text-slate-800 text-[11px] xl:text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                          isShaded
                            ? 'bg-white border border-slate-200/80 hover:bg-slate-100'
                            : 'bg-[#F4F5F7] hover:bg-slate-200'
                        }`}
                      >
                        <Pencil className="w-3 h-3" />
                        {t('common.edit')}
                      </button>
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => onDelete(inv)}
                          aria-label={`Delete ${inv.invoiceNumber}`}
                          className="w-7 h-7 xl:w-8 xl:h-8 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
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
    </>
  );
});

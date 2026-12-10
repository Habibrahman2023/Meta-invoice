import React, { useState } from 'react';
import { useLanguage } from '../lib/i18n';
import {
  CurrencyCode,
  formatDisplayDate,
  formatMoney,
  InvoiceRecord,
} from '../types/invoice';
import { getClientDotClass } from './PrettySelect';

export interface DueCustomerRow {
  key: string;
  clientId: string;
  clientName: string;
  phone: string;
  dueInvoices: InvoiceRecord[];
  oldestDueDate: string;
  currency: CurrencyCode;
  totalDue: number;
}

interface DueCustomerListProps {
  rows: DueCustomerRow[];
  totalDueAmount: number;
  displayCurrency: CurrencyCode;
  onViewInvoice: (invoice: InvoiceRecord) => void;
  onCollectPayment: (invoice: InvoiceRecord) => void;
  onCollectBulkPayment?: (clientId: string) => void;
  onOpenClientStatement: (clientId: string) => void;
  onFilterDueInvoices: () => void;
}

const DEFAULT_VISIBLE_ROWS = 5;

export const DueCustomerList = React.memo(function DueCustomerList({
  rows,
  totalDueAmount,
  displayCurrency,
  onViewInvoice,
  onCollectPayment,
  onCollectBulkPayment,
  onOpenClientStatement,
  onFilterDueInvoices,
}: DueCustomerListProps) {
  const { t, stripedRows } = useLanguage();
  const [showAll, setShowAll] = useState(false);

  const visibleRows = showAll ? rows : rows.slice(0, DEFAULT_VISIBLE_ROWS);

  return (
    <section
      aria-label={t('home.dueCustomersTitle')}
      className="rounded-[24px] bg-[#F8F9FB] border border-slate-200/80 overflow-hidden"
    >
      <div className="px-5 py-4 border-b border-slate-200/70 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base sm:text-lg font-bold text-slate-900 tracking-tight">
            {t('home.dueCustomersTitle')}
          </h2>
          {rows.length > 0 && (
            <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
              {t('home.dueCustomersMeta', {
                count: rows.length,
                amount: formatMoney(totalDueAmount, displayCurrency),
              })}
            </p>
          )}
        </div>

        {rows.length > 0 && (
          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <button
              type="button"
              onClick={onFilterDueInvoices}
              className="px-3.5 py-2 rounded-full bg-white hover:bg-slate-100 border border-slate-200/80 text-slate-700 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              {t('home.dueCustomersViewInvoices')}
            </button>

            {rows.length > DEFAULT_VISIBLE_ROWS && (
              <button
                type="button"
                onClick={() => setShowAll((prev) => !prev)}
                className="px-3.5 py-2 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
              >
                {showAll
                  ? t('home.dueCustomersShowLess')
                  : t('home.dueCustomersShowAll', { count: rows.length })}
              </button>
            )}
          </div>
        )}
      </div>

      {rows.length === 0 ? (
        <p className="px-5 py-5 text-sm text-slate-500">{t('home.dueCustomersEmpty')}</p>
      ) : (
        <div className="w-full overflow-x-auto">
          <table className="w-full min-w-[680px] border-collapse">
            <thead>
              <tr className="text-left text-xs font-semibold text-slate-500 border-b border-slate-200/70">
                <th className="py-3 pl-5 pr-3">{t('accounting.receivablesColClient')}</th>
                <th className="py-3 px-3">{t('accounting.receivablesColUnpaidInvoices')}</th>
                <th className="py-3 px-3">{t('accounting.receivablesColOldestDue')}</th>
                <th className="py-3 px-3 text-right">{t('accounting.receivablesColTotalDue')}</th>
                <th className="py-3 pl-3 pr-5 text-right">{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody
              data-striped={stripedRows ? 'true' : undefined}
              className="divide-y divide-slate-200/60 text-sm"
            >
              {visibleRows.map((row, idx) => {
                const isShaded = stripedRows && idx % 2 === 1;
                const targetInvoiceForCollect = row.dueInvoices[0];

                return (
                  <tr
                    key={row.key}
                    className={`transition-colors ${
                      isShaded
                        ? 'bg-[#F4F7FC] hover:bg-[#EBF2FF]/80'
                        : 'bg-white hover:bg-slate-50/90'
                    }`}
                  >
                    <td className="py-3.5 pl-5 pr-3 max-w-[240px]">
                      <p className="flex items-center gap-2 font-semibold text-slate-900 min-w-0">
                        <span
                          className={`w-2.5 h-2.5 rounded-full shrink-0 ${getClientDotClass(
                            row.clientId || row.clientName
                          )}`}
                        />
                        <span className="truncate">{row.clientName}</span>
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5 truncate">
                        {row.phone ? `${row.phone} · ` : ''}
                        {t('home.dueCustomersInvoiceCount', { count: row.dueInvoices.length })}
                      </p>
                    </td>

                    <td className="py-3.5 px-3">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-mono">
                        {row.dueInvoices.slice(0, 3).map((inv, invIdx) => (
                          <React.Fragment key={inv.id}>
                            {invIdx > 0 && (
                              <span aria-hidden="true" className="text-slate-300">
                                ·
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => onViewInvoice(inv)}
                              className="font-semibold text-[#1677FF] hover:underline cursor-pointer whitespace-nowrap"
                            >
                              {inv.invoiceNumber}
                            </button>
                          </React.Fragment>
                        ))}
                        {row.dueInvoices.length > 3 && (
                          <span className="text-slate-400 font-semibold">
                            +{row.dueInvoices.length - 3}
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="py-3.5 px-3 font-mono text-xs text-slate-600 whitespace-nowrap">
                      {row.oldestDueDate ? formatDisplayDate(row.oldestDueDate) : '—'}
                    </td>

                    <td className="py-3.5 px-3 text-right font-mono font-bold tabular-nums text-[#DC2626] whitespace-nowrap">
                      {formatMoney(row.totalDue, row.currency)}
                    </td>

                    <td className="py-3.5 pl-3 pr-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-2">
                        {targetInvoiceForCollect && (
                          <button
                            type="button"
                            onClick={() =>
                              row.clientId && onCollectBulkPayment
                                ? onCollectBulkPayment(row.clientId)
                                : onCollectPayment(targetInvoiceForCollect)
                            }
                            className="px-3.5 py-2 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                          >
                            {t('payments.collectBtn')}
                          </button>
                        )}
                        {row.clientId && (
                          <button
                            type="button"
                            onClick={() => onOpenClientStatement(row.clientId)}
                            className="px-3.5 py-2 rounded-full bg-[#F4F5F7] hover:bg-slate-200 text-slate-800 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                          >
                            {t('clients.statementBtn')}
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
      )}
    </section>
  );
});

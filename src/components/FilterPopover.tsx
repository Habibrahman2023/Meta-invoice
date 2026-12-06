import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { SlidersHorizontal, X } from 'lucide-react';
import { ClientRecord, CurrencyCode, CURRENCY_META, InvoiceFilters } from '../types/invoice';
import { useLanguage } from '../lib/i18n';
import { PrettySelect } from './PrettySelect';
import { DateRangePicker } from './DateRangePicker';

interface FilterPopoverProps {
  filters: InvoiceFilters;
  clients: ClientRecord[];
  currency: CurrencyCode;
  onApply: (next: Partial<InvoiceFilters>) => void;
}

export function FilterPopover({ filters, clients, currency, onApply }: FilterPopoverProps) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [dateFrom, setDateFrom] = useState(filters.dateFrom);
  const [dateTo, setDateTo] = useState(filters.dateTo);
  const [timeFrom, setTimeFrom] = useState(filters.timeFrom);
  const [timeTo, setTimeTo] = useState(filters.timeTo);
  const [amount, setAmount] = useState(filters.amount);
  const [clientId, setClientId] = useState(filters.clientId);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDateFrom(filters.dateFrom);
    setDateTo(filters.dateTo);
    setTimeFrom(filters.timeFrom);
    setTimeTo(filters.timeTo);
    setAmount(filters.amount);
    setClientId(filters.clientId);
  }, [filters.dateFrom, filters.dateTo, filters.timeFrom, filters.timeTo, filters.amount, filters.clientId]);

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
      if (target?.closest?.('[data-pretty-select-menu="true"]')) return;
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

  const activeCount = [
    filters.dateFrom || filters.dateTo ? 'date' : '',
    filters.timeFrom || filters.timeTo ? 'time' : '',
    filters.amount,
    filters.clientId,
  ].filter(Boolean).length;

  const handleApply = () => {
    onApply({ dateFrom, dateTo, timeFrom, timeTo, amount, clientId });
    setOpen(false);
  };

  const handleReset = () => {
    setDateFrom('');
    setDateTo('');
    setTimeFrom('');
    setTimeTo('');
    setAmount('');
    setClientId('');
    onApply({ dateFrom: '', dateTo: '', timeFrom: '', timeTo: '', amount: '', clientId: '' });
    setOpen(false);
  };

  return (
    <div className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-full text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
          activeCount > 0
            ? 'bg-[#1677FF] hover:bg-[#0E63E0] text-white'
            : 'bg-[#111216] hover:bg-slate-800 text-white'
        }`}
      >
        <SlidersHorizontal className="w-4 h-4" />
        <span>{t('filter.filters')}</span>
        {activeCount > 0 && (
          <span className="ml-0.5 text-xs font-mono text-blue-100 tabular-nums">
            ({activeCount})
          </span>
        )}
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
                      setDateFrom('');
                      setDateTo('');
                      setTimeFrom('');
                      setTimeTo('');
                    }}
                    className="text-xs font-semibold text-[#1677FF] hover:underline cursor-pointer"
                  >
                    {t('common.clear')}
                  </button>
                </div>
                <DateRangePicker
                  dateFrom={dateFrom}
                  dateTo={dateTo}
                  timeFrom={timeFrom}
                  timeTo={timeTo}
                  onChange={(nextFrom, nextTo) => {
                    setDateFrom(nextFrom);
                    setDateTo(nextTo);
                  }}
                  onTimeChange={(nextTimeFrom, nextTimeTo) => {
                    setTimeFrom(nextTimeFrom);
                    setTimeTo(nextTimeTo);
                  }}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-semibold text-slate-600">
                      {t('filter.minAmount')}
                    </span>
                    <button
                      type="button"
                      onClick={() => setAmount('')}
                      className="text-xs font-semibold text-[#1677FF] hover:underline cursor-pointer"
                    >
                      {t('common.clear')}
                    </button>
                  </div>
                  <div className="relative">
                    <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-mono text-slate-500">
                      {CURRENCY_META[currency].symbol}
                    </span>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                      placeholder="5000"
                      className="w-full pl-8 pr-3.5 py-2.5 rounded-xl border border-slate-200 text-xs text-slate-800 font-mono tabular-nums focus:border-[#1677FF] outline-none"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-semibold text-slate-600">{t('filter.client')}</span>
                    <button
                      type="button"
                      onClick={() => setClientId('')}
                      className="text-xs font-semibold text-[#1677FF] hover:underline cursor-pointer"
                    >
                      {t('common.clear')}
                    </button>
                  </div>
                  <PrettySelect
                    value={clientId}
                    onChange={setClientId}
                    ariaLabel={t('filter.client')}
                    showTriggerDot
                    triggerClassName="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 hover:border-slate-300 text-xs text-slate-800 bg-white focus:border-[#1677FF]"
                    options={[
                      { value: '', label: t('filter.allClients'), dotClass: 'bg-[#E5E7EB]' },
                      ...clients.map((c) => ({ value: c.id, label: c.name })),
                    ]}
                  />
                </div>
              </div>

              <div className="pt-1 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={handleApply}
                  className="px-4 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-[#1677FF] text-xs font-bold transition-colors cursor-pointer"
                >
                  {t('common.apply')}
                </button>
                <button
                  type="button"
                  onClick={handleReset}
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

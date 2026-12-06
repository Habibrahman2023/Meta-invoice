import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useLanguage } from '../lib/i18n';

interface PaginationBarProps {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (next: number) => void;
}

export function PaginationBar({ page, pageSize, total, onPageChange }: PaginationBarProps) {
  const { t } = useLanguage();
  if (total === 0) return null;

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const shownCount = Math.min(pageSize, Math.max(0, total - (page - 1) * pageSize));

  const pages: number[] = [];
  const start = Math.max(1, page - 2);
  const end = Math.min(totalPages, start + 6);
  for (let i = start; i <= end; i += 1) {
    pages.push(i);
  }

  return (
    <div className="pt-6 pb-2 flex flex-col items-center gap-3">
      <p className="text-xs font-medium text-slate-500 tabular-nums">
        {t('pagination.showing', { shown: shownCount, total })}
      </p>

      <div className="flex items-center gap-1.5 flex-wrap justify-center">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full bg-[#F4F5F7] hover:bg-slate-200 disabled:opacity-45 text-xs font-semibold text-slate-700 transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          {t('common.prev')}
        </button>

        {pages.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => onPageChange(p)}
            className={`w-8 h-8 rounded-full text-xs font-semibold tabular-nums transition-colors cursor-pointer ${
              p === page
                ? 'bg-[#1677FF] text-white shadow-sm'
                : 'bg-[#F4F5F7] text-slate-600 hover:bg-slate-200'
            }`}
          >
            {p}
          </button>
        ))}

        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full bg-[#F4F5F7] hover:bg-slate-200 disabled:opacity-45 text-xs font-semibold text-slate-700 transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
        >
          {t('common.next')}
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

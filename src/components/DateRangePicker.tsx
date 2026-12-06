import React, { useEffect, useMemo, useState } from 'react';
import { Calendar, ChevronDown, ChevronRight, ChevronUp, Clock, X } from 'lucide-react';
import { useLanguage } from '../lib/i18n';

export type DatePresetKey =
  | ''
  | 'today'
  | 'yesterday'
  | 'day_before_yesterday'
  | 'this_week'
  | 'last_week'
  | 'last_7_days'
  | 'last_15_days'
  | 'last_30_days'
  | 'this_month'
  | 'last_month'
  | 'this_year'
  | 'last_year'
  | 'custom';

export function formatLocalYmd(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseYmd(ymd: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  if (Number.isNaN(dt.getTime())) return null;
  return dt;
}

function formatTimeDisplay(hhmm: string): string {
  if (!/^\d{2}:\d{2}$/.test(hhmm)) return hhmm;
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${mStr} ${suffix}`;
}

export function getDateRangeForPreset(preset: Exclude<DatePresetKey, '' | 'custom'>): {
  from: string;
  to: string;
} {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const d = now.getDate();

  const shiftDays = (delta: number) => new Date(y, m, d + delta);

  switch (preset) {
    case 'today': {
      const day = formatLocalYmd(shiftDays(0));
      return { from: day, to: day };
    }
    case 'yesterday': {
      const day = formatLocalYmd(shiftDays(-1));
      return { from: day, to: day };
    }
    case 'day_before_yesterday': {
      const day = formatLocalYmd(shiftDays(-2));
      return { from: day, to: day };
    }
    case 'this_week': {
      // Bangladesh week: Saturday (day 6) through Today
      const daysSinceSat = (now.getDay() + 1) % 7;
      return {
        from: formatLocalYmd(shiftDays(-daysSinceSat)),
        to: formatLocalYmd(shiftDays(0)),
      };
    }
    case 'last_week': {
      const daysSinceSat = (now.getDay() + 1) % 7;
      const lastSatOffset = -daysSinceSat - 7;
      return {
        from: formatLocalYmd(shiftDays(lastSatOffset)),
        to: formatLocalYmd(shiftDays(lastSatOffset + 6)),
      };
    }
    case 'last_7_days':
      return { from: formatLocalYmd(shiftDays(-6)), to: formatLocalYmd(shiftDays(0)) };
    case 'last_15_days':
      return { from: formatLocalYmd(shiftDays(-14)), to: formatLocalYmd(shiftDays(0)) };
    case 'last_30_days':
      return { from: formatLocalYmd(shiftDays(-29)), to: formatLocalYmd(shiftDays(0)) };
    case 'this_month':
      return {
        from: formatLocalYmd(new Date(y, m, 1)),
        to: formatLocalYmd(new Date(y, m + 1, 0)),
      };
    case 'last_month':
      return {
        from: formatLocalYmd(new Date(y, m - 1, 1)),
        to: formatLocalYmd(new Date(y, m, 0)),
      };
    case 'this_year':
      return {
        from: formatLocalYmd(new Date(y, 0, 1)),
        to: formatLocalYmd(new Date(y, 11, 31)),
      };
    case 'last_year':
      return {
        from: formatLocalYmd(new Date(y - 1, 0, 1)),
        to: formatLocalYmd(new Date(y - 1, 11, 31)),
      };
  }
}

const PRESET_ORDER: Array<Exclude<DatePresetKey, '' | 'custom'>> = [
  'today',
  'yesterday',
  'day_before_yesterday',
  'last_7_days',
  'last_15_days',
  'last_30_days',
  'this_month',
  'last_month',
  'this_year',
  'last_year',
];

export function detectDatePreset(
  dateFrom: string,
  dateTo: string,
  presetOrder: Array<Exclude<DatePresetKey, '' | 'custom'>> = PRESET_ORDER
): DatePresetKey {
  if (!dateFrom && !dateTo) return '';
  for (const key of presetOrder) {
    const range = getDateRangeForPreset(key);
    if (range.from === dateFrom && range.to === dateTo) {
      return key;
    }
  }
  return 'custom';
}

const MONTHS_EN = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const MONTHS_SHORT_EN = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const MONTHS_BN = [
  'জানুয়ারি',
  'ফেব্রুয়ারি',
  'মার্চ',
  'এপ্রিল',
  'মে',
  'জুন',
  'জুলাই',
  'আগস্ট',
  'সেপ্টেম্বর',
  'অক্টোবর',
  'নভেম্বর',
  'ডিসেম্বর',
];

const MONTHS_SHORT_BN = [
  'জানু',
  'ফেব্রু',
  'মার্চ',
  'এপ্রি',
  'মে',
  'জুন',
  'জুলা',
  'আগ',
  'সেপ্টে',
  'অক্টো',
  'নভে',
  'ডিসে',
];

const WEEKDAYS_SHORT_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAYS_SHORT_BN = ['রবি', 'সোম', 'মঙ্গল', 'বুধ', 'বৃহঃ', 'শুক্র', 'শনি'];

const GRID_HEADERS_EN = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const GRID_HEADERS_BN = ['সো', 'ম', 'বু', 'বৃ', 'শু', 'শ', 'র'];

interface DateRangePickerProps {
  dateFrom: string;
  dateTo: string;
  timeFrom: string;
  timeTo: string;
  presetKeys?: Array<Exclude<DatePresetKey, '' | 'custom'>>;
  onChange: (nextFrom: string, nextTo: string) => void;
  onTimeChange: (nextTimeFrom: string, nextTimeTo: string) => void;
}

export function DateRangePicker({
  dateFrom,
  dateTo,
  timeFrom,
  timeTo,
  presetKeys = PRESET_ORDER,
  onChange,
  onTimeChange,
}: DateRangePickerProps) {
  const { lang, t } = useLanguage();
  const todayYmd = formatLocalYmd(new Date());

  const initialAnchor = parseYmd(dateTo) || parseYmd(dateFrom) || new Date();
  const [viewYear, setViewYear] = useState(initialAnchor.getFullYear());
  const [viewMonth, setViewMonth] = useState(initialAnchor.getMonth());
  const [pickingEdge, setPickingEdge] = useState<'start' | 'end'>('start');
  const [hoverYmd, setHoverYmd] = useState<string | null>(null);
  const [showTimeBar, setShowTimeBar] = useState(Boolean(timeFrom || timeTo));

  useEffect(() => {
    const anchor = parseYmd(dateFrom) || parseYmd(dateTo);
    if (anchor) {
      setViewYear(anchor.getFullYear());
      setViewMonth(anchor.getMonth());
    }
  }, [dateFrom, dateTo]);

  useEffect(() => {
    if (timeFrom || timeTo) {
      setShowTimeBar(true);
    }
  }, [timeFrom, timeTo]);

  const activePreset = useMemo(
    () => detectDatePreset(dateFrom, dateTo, presetKeys),
    [dateFrom, dateTo, presetKeys]
  );

  const formatPillDisplay = (ymd: string, placeholder: string): string => {
    if (!ymd) return placeholder;
    if (ymd === todayYmd) return t('filter.todayJump');
    const parsed = parseYmd(ymd);
    if (!parsed) return ymd;
    return `${parsed.getDate()}/${parsed.getMonth() + 1}/${parsed.getFullYear()}`;
  };

  const presetItems = useMemo(() => {
    const getHint = (key: Exclude<DatePresetKey, '' | 'custom'>): string => {
      const { from } = getDateRangeForPreset(key);
      const dt = parseYmd(from);
      if (!dt) return '';
      if (key === 'today' || key === 'yesterday' || key === 'day_before_yesterday') {
        return lang === 'bn' ? WEEKDAYS_SHORT_BN[dt.getDay()] : WEEKDAYS_SHORT_EN[dt.getDay()];
      }
      if (
        key === 'this_week' ||
        key === 'last_week' ||
        key === 'last_7_days' ||
        key === 'last_15_days' ||
        key === 'last_30_days'
      ) {
        const mShort = lang === 'bn' ? MONTHS_SHORT_BN[dt.getMonth()] : MONTHS_SHORT_EN[dt.getMonth()];
        return `${dt.getDate()} ${mShort}`;
      }
      if (key === 'this_month' || key === 'last_month') {
        return lang === 'bn' ? MONTHS_SHORT_BN[dt.getMonth()] : MONTHS_SHORT_EN[dt.getMonth()];
      }
      return String(dt.getFullYear());
    };

    const labelMap: Record<Exclude<DatePresetKey, '' | 'custom'>, string> = {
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

    return presetKeys.map((key) => ({
      key,
      label: labelMap[key],
      hint: getHint(key),
    }));
  }, [lang, presetKeys, t]);

  const calendarCells = useMemo(() => {
    const firstOfMonth = new Date(viewYear, viewMonth, 1);
    const mondayOffset = (firstOfMonth.getDay() + 6) % 7;
    const gridStart = new Date(viewYear, viewMonth, 1 - mondayOffset);

    return Array.from({ length: 42 }, (_, idx) => {
      const cellDate = new Date(
        gridStart.getFullYear(),
        gridStart.getMonth(),
        gridStart.getDate() + idx
      );
      return {
        ymd: formatLocalYmd(cellDate),
        day: cellDate.getDate(),
        inCurrentMonth: cellDate.getMonth() === viewMonth,
        colIdx: idx % 7,
      };
    });
  }, [viewYear, viewMonth]);

  const monthHeading =
    lang === 'bn'
      ? `${MONTHS_BN[viewMonth]} ${viewYear}`
      : `${MONTHS_EN[viewMonth]} ${viewYear}`;

  const weekdayHeaders = lang === 'bn' ? GRID_HEADERS_BN : GRID_HEADERS_EN;

  const shiftMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  const jumpToTodayMonth = () => {
    const now = new Date();
    setViewYear(now.getFullYear());
    setViewMonth(now.getMonth());
  };

  const handleSelectPreset = (key: Exclude<DatePresetKey, '' | 'custom'>) => {
    const range = getDateRangeForPreset(key);
    onChange(range.from, range.to);
    setPickingEdge('start');
    setHoverYmd(null);
    const focusDt = parseYmd(range.to) || parseYmd(range.from);
    if (focusDt) {
      setViewYear(focusDt.getFullYear());
      setViewMonth(focusDt.getMonth());
    }
  };

  const handleDayClick = (ymd: string) => {
    const clicked = parseYmd(ymd);
    if (clicked && (clicked.getMonth() !== viewMonth || clicked.getFullYear() !== viewYear)) {
      setViewYear(clicked.getFullYear());
      setViewMonth(clicked.getMonth());
    }

    if (pickingEdge === 'end' && dateFrom) {
      if (ymd < dateFrom) {
        onChange(ymd, dateFrom);
      } else {
        onChange(dateFrom, ymd);
      }
      setPickingEdge('start');
      setHoverYmd(null);
      return;
    }

    if (!dateFrom || (dateFrom && dateTo)) {
      onChange(ymd, '');
      setPickingEdge('end');
      return;
    }

    if (ymd < dateFrom) {
      onChange(ymd, dateFrom);
    } else {
      onChange(dateFrom, ymd);
    }
    setPickingEdge('start');
    setHoverYmd(null);
  };

  const applyTimePreset = (fromTime: string, toTime: string) => {
    if (!dateFrom && !dateTo) {
      onChange(todayYmd, todayYmd);
    }
    onTimeChange(fromTime, toTime);
    setShowTimeBar(true);
  };

  let previewStart = dateFrom;
  let previewEnd = dateTo;
  if (pickingEdge === 'end' && dateFrom && !dateTo && hoverYmd) {
    if (hoverYmd < dateFrom) {
      previewStart = hoverYmd;
      previewEnd = dateFrom;
    } else {
      previewStart = dateFrom;
      previewEnd = hoverYmd;
    }
  } else if (previewStart && previewEnd && previewStart > previewEnd) {
    const tmp = previewStart;
    previewStart = previewEnd;
    previewEnd = tmp;
  }

  return (
    <div
      className="rounded-2xl border border-slate-200 dark:border-slate-700/70 bg-white overflow-hidden shadow-xs"
      data-date-range-card="true"
    >
      {/* Top 2 Pill Slots matching reference UI (Date + Add time trigger) */}
      <div className="p-2.5 border-b border-slate-200/80 dark:border-slate-700/60 grid grid-cols-1 sm:grid-cols-2 gap-2">
        <div
          role="button"
          tabIndex={0}
          onClick={() => {
            setPickingEdge('start');
            const dt = parseYmd(dateFrom);
            if (dt) {
              setViewYear(dt.getFullYear());
              setViewMonth(dt.getMonth());
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setPickingEdge('start');
            }
          }}
          className={`flex items-center justify-between gap-1.5 px-2.5 py-2 rounded-xl bg-[#F4F5F7] text-xs transition-all cursor-pointer border ${
            pickingEdge === 'start'
              ? 'border-[#5B4CF5] ring-2 ring-[#5B4CF5]/15'
              : 'border-transparent hover:border-slate-300'
          }`}
        >
          <span className="inline-flex items-center gap-1.5 min-w-0">
            <Calendar className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            <span
              className={`truncate font-medium tabular-nums ${
                dateFrom ? 'text-slate-900' : 'text-slate-400'
              }`}
            >
              {formatPillDisplay(dateFrom, t('filter.startDate'))}
            </span>
            {dateFrom && (
              <button
                type="button"
                aria-label={t('common.clear')}
                onClick={(e) => {
                  e.stopPropagation();
                  onChange('', dateTo);
                  setPickingEdge('start');
                }}
                className="p-0.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors cursor-pointer shrink-0"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </span>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setShowTimeBar((prev) => !prev);
            }}
            className={`inline-flex items-center gap-1 text-[11px] font-medium whitespace-nowrap shrink-0 px-1.5 py-0.5 rounded-md transition-colors cursor-pointer ${
              timeFrom
                ? 'text-[#4F46E5] dark:text-[#93c5fd] bg-[#EEF0FF] dark:bg-[#312e81]/40'
                : 'text-slate-400 hover:text-slate-700 hover:bg-slate-200/60'
            }`}
          >
            <Clock className="w-3 h-3 shrink-0" />
            <span className="tabular-nums">
              {timeFrom ? formatTimeDisplay(timeFrom) : t('filter.addTime')}
            </span>
          </button>
        </div>

        <div
          role="button"
          tabIndex={0}
          onClick={() => {
            setPickingEdge('end');
            const dt = parseYmd(dateTo) || parseYmd(dateFrom);
            if (dt) {
              setViewYear(dt.getFullYear());
              setViewMonth(dt.getMonth());
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setPickingEdge('end');
            }
          }}
          className={`flex items-center justify-between gap-1.5 px-2.5 py-2 rounded-xl bg-[#F4F5F7] text-xs transition-all cursor-pointer border ${
            pickingEdge === 'end'
              ? 'border-[#5B4CF5] ring-2 ring-[#5B4CF5]/15'
              : 'border-transparent hover:border-slate-300'
          }`}
        >
          <span className="inline-flex items-center gap-1.5 min-w-0">
            <Calendar className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            <span
              className={`truncate font-medium tabular-nums ${
                dateTo ? 'text-slate-900' : 'text-slate-400'
              }`}
            >
              {formatPillDisplay(dateTo, t('filter.endDate'))}
            </span>
            {dateTo && (
              <button
                type="button"
                aria-label={t('common.clear')}
                onClick={(e) => {
                  e.stopPropagation();
                  onChange(dateFrom, '');
                  setPickingEdge('end');
                }}
                className="p-0.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors cursor-pointer shrink-0"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </span>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setShowTimeBar((prev) => !prev);
            }}
            className={`inline-flex items-center gap-1 text-[11px] font-medium whitespace-nowrap shrink-0 px-1.5 py-0.5 rounded-md transition-colors cursor-pointer ${
              timeTo
                ? 'text-[#4F46E5] dark:text-[#93c5fd] bg-[#EEF0FF] dark:bg-[#312e81]/40'
                : 'text-slate-400 hover:text-slate-700 hover:bg-slate-200/60'
            }`}
          >
            <Clock className="w-3 h-3 shrink-0" />
            <span className="tabular-nums">
              {timeTo ? formatTimeDisplay(timeTo) : t('filter.addTime')}
            </span>
          </button>
        </div>
      </div>

      {/* Expandable Inline Time Picker Bar */}
      {showTimeBar && (
        <div className="px-3 py-2.5 bg-[#F8F9FB] border-b border-slate-200/80 dark:border-slate-700/60 space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 flex-wrap">
              {[
                { label: t('filter.timeFullDay'), from: '00:00', to: '23:59' },
                { label: t('filter.timeMorning'), from: '06:00', to: '11:59' },
                { label: t('filter.timeAfternoon'), from: '12:00', to: '17:59' },
                { label: t('filter.timeEvening'), from: '18:00', to: '23:59' },
              ].map((slot) => {
                const isSlotActive = timeFrom === slot.from && timeTo === slot.to;
                return (
                  <button
                    key={slot.label}
                    type="button"
                    onClick={() => applyTimePreset(slot.from, slot.to)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      isSlotActive
                        ? 'bg-[#5B4CF5] dark:bg-[#4F46E5] text-white'
                        : 'bg-white border border-slate-200 text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {slot.label}
                  </button>
                );
              })}
            </div>

            {(timeFrom || timeTo) && (
              <button
                type="button"
                onClick={() => onTimeChange('', '')}
                className="text-[11px] font-semibold text-[#1677FF] hover:underline cursor-pointer whitespace-nowrap"
              >
                {t('common.clear')}
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] font-semibold text-slate-500 mb-1">
                {t('filter.timeFrom')}
              </label>
              <input
                type="time"
                value={timeFrom}
                onChange={(e) => onTimeChange(e.target.value, timeTo)}
                className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-mono tabular-nums text-slate-800 outline-none focus:border-[#5B4CF5]"
              />
            </div>
            <div>
              <label className="block text-[10px] font-semibold text-slate-500 mb-1">
                {t('filter.timeTo')}
              </label>
              <input
                type="time"
                value={timeTo}
                onChange={(e) => onTimeChange(timeFrom, e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-mono tabular-nums text-slate-800 outline-none focus:border-[#5B4CF5]"
              />
            </div>
          </div>
        </div>
      )}

      {/* Main Split Pane: Left Presets + Right Interactive Calendar */}
      <div className="grid grid-cols-1 sm:grid-cols-[192px_1fr]">
        {/* Left Quick Presets Sidebar */}
        <div className="border-b sm:border-b-0 sm:border-r border-slate-200/80 dark:border-slate-700/60 flex flex-col justify-between">
          <div className="py-1.5 max-h-[238px] overflow-y-auto">
            {presetItems.map((item) => {
              const isActive = activePreset === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => handleSelectPreset(item.key)}
                  className={`w-full flex items-center justify-between gap-2 px-3.5 py-1.5 text-xs text-left transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-[#EEF0FF] dark:bg-[#312e81]/40 text-[#4F46E5] dark:text-[#c7d2fe] font-semibold'
                      : 'text-slate-800 hover:bg-slate-50 font-medium'
                  }`}
                >
                  <span className="truncate whitespace-nowrap">{item.label}</span>
                  <span
                    className={`text-[11px] tabular-nums whitespace-nowrap shrink-0 ${
                      isActive ? 'text-[#5B4CF5] dark:text-[#a5b4fc]' : 'text-slate-400'
                    }`}
                  >
                    {item.hint}
                  </span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => {
              onChange('', '');
              onTimeChange('', '');
              setPickingEdge('start');
              setHoverYmd(null);
            }}
            className={`w-full flex items-center justify-between px-3.5 py-2.5 border-t border-slate-200/80 dark:border-slate-700/60 text-xs font-medium transition-colors cursor-pointer ${
              activePreset === '' && !timeFrom && !timeTo
                ? 'text-[#4F46E5] dark:text-[#a5b4fc] bg-[#EEF0FF]/60 dark:bg-[#312e81]/25'
                : 'text-slate-700 hover:bg-slate-50'
            }`}
          >
            <span className="truncate whitespace-nowrap">{t('filter.presetAll')}</span>
            <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          </button>
        </div>

        {/* Right Month Calendar Panel */}
        <div className="p-3">
          {/* Calendar Header: Month Year + Today ^ v */}
          <div className="flex items-center justify-between gap-2 mb-2.5 px-1">
            <span className="text-[13px] font-bold text-slate-900 truncate whitespace-nowrap">
              {monthHeading}
            </span>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={jumpToTodayMonth}
                className="px-2 py-1 rounded-lg text-[11px] font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer whitespace-nowrap"
              >
                {t('filter.todayJump')}
              </button>
              <button
                type="button"
                aria-label={t('filter.prevMonth')}
                onClick={() => shiftMonth(-1)}
                className="p-1 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <ChevronUp className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                aria-label={t('filter.nextMonth')}
                onClick={() => shiftMonth(1)}
                className="p-1 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Weekday Column Headers */}
          <div className="grid grid-cols-7 mb-1">
            {weekdayHeaders.map((dayName) => (
              <div
                key={dayName}
                className="h-6 flex items-center justify-center text-[11px] font-medium text-slate-400 select-none"
              >
                {dayName}
              </div>
            ))}
          </div>

          {/* 6-Week Date Grid */}
          <div
            className="grid grid-cols-7 gap-y-1"
            onMouseLeave={() => setHoverYmd(null)}
          >
            {calendarCells.map((cell) => {
              const isStart = Boolean(previewStart && cell.ymd === previewStart);
              const isEnd = Boolean(previewEnd && cell.ymd === previewEnd);
              const hasSpan = Boolean(previewStart && previewEnd && previewStart !== previewEnd);
              const isBetween = Boolean(
                hasSpan && cell.ymd > previewStart && cell.ymd < previewEnd
              );
              const isToday = cell.ymd === todayYmd;

              const bandRounding =
                cell.colIdx === 0
                  ? 'rounded-l-lg'
                  : cell.colIdx === 6
                    ? 'rounded-r-lg'
                    : '';

              return (
                <div
                  key={cell.ymd}
                  className="relative h-8 flex items-center justify-center"
                  onMouseEnter={() => {
                    if (pickingEdge === 'end' && dateFrom && !dateTo) {
                      setHoverYmd(cell.ymd);
                    }
                  }}
                >
                  {isBetween && (
                    <span
                      aria-hidden="true"
                      className={`absolute inset-y-0 inset-x-0 bg-[#ECE9FE] dark:bg-[#312e81]/45 ${bandRounding}`}
                    />
                  )}
                  {isStart && hasSpan && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-y-0 right-0 left-1/2 bg-[#ECE9FE] dark:bg-[#312e81]/45"
                    />
                  )}
                  {isEnd && hasSpan && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-y-0 left-0 right-1/2 bg-[#ECE9FE] dark:bg-[#312e81]/45"
                    />
                  )}

                  <button
                    type="button"
                    onClick={() => handleDayClick(cell.ymd)}
                    className={`relative z-10 w-8 h-8 rounded-lg flex items-center justify-center text-xs tabular-nums transition-colors cursor-pointer ${
                      isStart || isEnd
                        ? 'bg-[#5B4CF5] dark:bg-[#4F46E5] text-white font-semibold shadow-xs'
                        : isBetween
                          ? 'text-[#4338CA] dark:text-[#e0e7ff] font-medium hover:bg-[#DDD6FE] dark:hover:bg-[#4338CA]/50'
                          : !cell.inCurrentMonth
                            ? 'text-slate-300 dark:text-slate-500 dark:opacity-45 hover:bg-slate-100'
                            : isToday
                              ? 'text-[#5B4CF5] dark:text-[#93c5fd] font-bold hover:bg-slate-100'
                              : 'text-slate-700 hover:bg-slate-100 font-medium'
                    }`}
                  >
                    {cell.day}
                    {isToday && !isStart && !isEnd && (
                      <span
                        aria-hidden="true"
                        className="absolute bottom-1 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-[#5B4CF5] dark:bg-[#93c5fd]"
                      />
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

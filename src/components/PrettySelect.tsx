import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, X } from 'lucide-react';

export interface PrettySelectOption {
  value: string;
  label: string;
  sublabel?: string;
  searchText?: string;
  dotClass?: string;
}

export const PASTEL_DOT_PALETTE = [
  'bg-[#FBCFE8]', // soft rose pink
  'bg-[#E5E7EB]', // soft neutral gray
  'bg-[#BBF7D0]', // soft mint green
  'bg-[#C7D2FE]', // soft periwinkle lavender
  'bg-[#FDE047]', // soft warm yellow
] as const;

export const CLIENT_DOT_PALETTE = [
  'bg-blue-500',
  'bg-emerald-500',
  'bg-violet-500',
  'bg-amber-500',
  'bg-rose-500',
  'bg-cyan-500',
  'bg-fuchsia-500',
  'bg-teal-500',
  'bg-orange-500',
  'bg-indigo-500',
  'bg-pink-500',
  'bg-lime-500',
] as const;

export function getClientDotClass(seed: string): string {
  const clean = String(seed || '').trim().toLowerCase();
  if (!clean) return 'bg-slate-400';
  let hash = 2166136261;
  for (let i = 0; i < clean.length; i += 1) {
    hash ^= clean.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return CLIENT_DOT_PALETTE[Math.abs(hash) % CLIENT_DOT_PALETTE.length];
}

export function getPastelDotClass(index: number): string {
  return PASTEL_DOT_PALETTE[index % PASTEL_DOT_PALETTE.length];
}

export function getStatusDotClass(status: string): string {
  if (status === 'paid') return 'bg-[#86EFAC]';
  if (status === 'partial') return 'bg-[#FDE047]';
  if (status === 'unpaid') return 'bg-[#FDA4AF]';
  return 'bg-[#CBD5E1]';
}

interface PrettySelectProps {
  value: string;
  options: PrettySelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  triggerClassName?: string;
  chevronClassName?: string;
  menuWidthClassName?: string;
  align?: 'left' | 'right';
  showTriggerDot?: boolean;
  disabled?: boolean;
  customTrigger?: React.ReactNode;
  searchable?: boolean;
  searchPlaceholder?: string;
  emptySearchText?: string;
}

export function PrettySelect({
  value,
  options,
  onChange,
  placeholder = '',
  ariaLabel,
  triggerClassName = 'w-full px-3.5 py-2.5 rounded-xl bg-[#F4F5F7] hover:bg-slate-200/70 border border-transparent focus:border-[#1677FF] text-sm text-slate-900',
  chevronClassName = 'text-slate-500',
  menuWidthClassName = 'min-w-[210px]',
  align = 'left',
  showTriggerDot = false,
  disabled = false,
  customTrigger,
  searchable = false,
  searchPlaceholder = 'Search...',
  emptySearchText = 'No matches found',
}: PrettySelectProps) {
  const [open, setOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const selectedIndex = options.findIndex((o) => o.value === value);
  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined;
  const selectedDot =
    selected?.dotClass || (selectedIndex >= 0 ? getPastelDotClass(selectedIndex) : 'bg-[#E5E7EB]');

  const filteredOptions = useMemo(() => {
    if (!searchable) return options;
    const raw = searchQuery.trim().toLowerCase();
    if (!raw) return options;
    const rawDigits = raw.replace(/[^\d]/g, '');
    return options.filter((opt) => {
      const haystack = `${opt.label} ${opt.sublabel || ''} ${opt.searchText || ''}`.toLowerCase();
      if (haystack.includes(raw)) return true;
      if (rawDigits.length >= 2) {
        const hayDigits = haystack.replace(/[^\d]/g, '');
        if (hayDigits.includes(rawDigits)) return true;
      }
      return false;
    });
  }, [options, searchable, searchQuery]);

  const updatePosition = () => {
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!trigger || !menu) return;

    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const menuWidth = Math.max(rect.width, menu.offsetWidth || 216);
    const menuHeight = menu.offsetHeight || 220;

    let left = align === 'right' ? rect.right - menuWidth : rect.left;
    left = Math.max(12, Math.min(left, vw - menuWidth - 12));

    const spaceBelow = vh - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    let top: number;
    if (spaceBelow >= Math.min(menuHeight, 180) || spaceBelow >= spaceAbove) {
      top = Math.min(rect.bottom + 8, vh - Math.min(menuHeight, 260) - 12);
    } else {
      top = Math.max(12, rect.top - menuHeight - 8);
    }

    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;
    menu.style.minWidth = `${Math.round(Math.max(rect.width, 208))}px`;
    menu.style.maxWidth = `${Math.min(360, vw - 24)}px`;
  };

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    const raf = window.requestAnimationFrame(() => {
      updatePosition();
      if (searchable) {
        searchInputRef.current?.focus();
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open, filteredOptions.length, align, searchable]);

  useEffect(() => {
    if (!open) {
      setSearchQuery('');
      return;
    }
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const handleScrollOrResize = (e: Event) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      updatePosition();
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        title={ariaLabel}
        onClick={() => setOpen((prev) => !prev)}
        className={`inline-flex items-center justify-between gap-2 outline-none transition-all cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed ${triggerClassName}`}
      >
        {customTrigger ?? (
          <>
            <span className="inline-flex items-center gap-2 min-w-0 truncate">
              {showTriggerDot && selected ? (
                <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${selectedDot}`} />
              ) : showTriggerDot ? (
                <span className="w-2.5 h-2.5 rounded-full border border-dashed border-slate-400 shrink-0" />
              ) : null}
              <span className={`truncate ${selected ? '' : 'text-slate-400'}`}>
                {selected ? selected.label : placeholder}
              </span>
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 shrink-0 transition-transform duration-150 ${
                open ? 'rotate-180' : ''
              } ${chevronClassName}`}
            />
          </>
        )}
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            data-pretty-select-menu="true"
            className={`fixed z-[90] bg-white rounded-[20px] border border-slate-200/80 shadow-[0_14px_38px_rgba(15,23,42,0.14)] overflow-hidden ${
              searchable ? 'pb-2' : 'py-2'
            } ${menuWidthClassName}`}
          >
            {searchable && (
              <div className="px-3 pt-2.5 pb-2 border-b border-slate-100">
                <div className="relative flex items-center">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={searchPlaceholder}
                    className="w-full pl-8 pr-7 py-1.5 rounded-xl bg-[#F4F5F7] border border-slate-200/80 focus:border-[#1677FF] text-xs sm:text-sm text-slate-900 outline-none"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        searchInputRef.current?.focus();
                      }}
                      aria-label="Clear search"
                      className="absolute right-2 p-0.5 rounded-full text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="max-h-[268px] overflow-y-auto pt-1">
              {filteredOptions.length === 0 ? (
                <div className="px-4 py-6 text-center text-xs text-slate-400">
                  {emptySearchText}
                </div>
              ) : (
                filteredOptions.map((opt, idx) => {
                  const isSelected = opt.value === value;
                  const dotColor = opt.dotClass || getPastelDotClass(idx);
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onClick={() => {
                        onChange(opt.value);
                        setOpen(false);
                      }}
                      className={`w-full flex items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-[#F3F4F6] text-slate-900'
                          : 'bg-white hover:bg-[#F7F8FA] text-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className={`w-4 h-4 rounded-full shrink-0 shadow-xs ${dotColor}`} />
                        <div className="min-w-0">
                          <p
                            className={`text-[13.5px] leading-snug truncate ${
                              isSelected ? 'font-bold text-slate-900' : 'font-normal text-slate-700'
                            }`}
                          >
                            {opt.label}
                          </p>
                          {opt.sublabel && (
                            <p className="text-[11px] text-slate-400 font-mono tabular-nums truncate">
                              {opt.sublabel}
                            </p>
                          )}
                        </div>
                      </div>

                      <span className="w-4 h-4 flex items-center justify-center shrink-0">
                        {isSelected && (
                          <Check className="w-4 h-4 text-slate-800" strokeWidth={2.5} />
                        )}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}

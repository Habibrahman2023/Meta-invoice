import React from 'react';
import {
  Boxes,
  FileText,
  Home,
  Landmark,
  LayoutTemplate,
  LogOut,
  Moon,
  ReceiptText,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Sun,
  UserRound,
  Users,
} from 'lucide-react';
import { TranslationKey, useLanguage } from '../lib/i18n';

export type NavSection =
  | 'home'
  | 'invoices'
  | 'clients'
  | 'profiles'
  | 'items'
  | 'inventory'
  | 'accounting'
  | 'staff'
  | 'templates'
  | 'settings';

interface SidebarProps {
  active: NavSection;
  onChange: (section: NavSection) => void;
  onLogout: () => void;
  showStaff?: boolean;
  showAccounting?: boolean;
}

const NAV_ITEMS: {
  id: NavSection;
  labelKey: TranslationKey;
  icon: React.ComponentType<{ className?: string }>;
  ownerOnly?: boolean;
  managerOrOwnerOnly?: boolean;
}[] = [
  { id: 'home', labelKey: 'nav.home', icon: Home },
  { id: 'invoices', labelKey: 'nav.invoices', icon: ReceiptText },
  { id: 'clients', labelKey: 'nav.clients', icon: Users },
  { id: 'profiles', labelKey: 'nav.profiles', icon: UserRound },
  { id: 'items', labelKey: 'nav.items', icon: ShoppingBag },
  { id: 'inventory', labelKey: 'nav.inventory', icon: Boxes },
  { id: 'accounting', labelKey: 'nav.accounting', icon: Landmark, managerOrOwnerOnly: true },
  { id: 'staff', labelKey: 'nav.staff', icon: ShieldCheck, ownerOnly: true },
  { id: 'templates', labelKey: 'nav.templates', icon: LayoutTemplate },
  { id: 'settings', labelKey: 'nav.settings', icon: Settings },
];

export function Sidebar({
  active,
  onChange,
  onLogout,
  showStaff = false,
  showAccounting = false,
}: SidebarProps) {
  const { t, isDark, toggleTheme } = useLanguage();
  const visibleItems = NAV_ITEMS.filter(
    (item) => (!item.ownerOnly || showStaff) && (!item.managerOrOwnerOnly || showAccounting)
  );
  const themeLabel = isDark ? t('theme.switchToLight') : t('theme.switchToDark');

  return (
    <>
      {/* Desktop Obsidian Left Rail (Fixed/Sticky while scrolling) */}
      <aside className="no-print hidden md:flex flex-col items-center justify-between w-[76px] lg:w-[82px] xl:w-[88px] shrink-0 sticky top-3 self-start h-[calc(100vh-1.5rem)] overflow-y-auto bg-[#070709] py-5 select-none">
        <div className="flex flex-col items-center w-full">
          <button
            type="button"
            onClick={() => onChange('home')}
            title={t('app.name')}
            className={`w-12 h-12 rounded-2xl flex items-center justify-center shadow-md mb-8 hover:scale-[1.03] transition-all cursor-pointer ${
              isDark
                ? 'bg-[#1a2333] border border-slate-700/60'
                : 'bg-white'
            }`}
          >
            <FileText
              className={`w-6 h-6 ${isDark ? 'text-[#60a5fa]' : 'text-[#1677FF]'}`}
              strokeWidth={2.4}
            />
          </button>

          <nav className="w-full flex flex-col items-center gap-1.5" aria-label="Main navigation">
            {visibleItems.map((item) => {
              const Icon = item.icon;
              const isActive = active === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onChange(item.id)}
                  className={`relative w-full py-2.5 flex flex-col items-center justify-center gap-1.5 transition-colors cursor-pointer group ${
                    isActive ? 'text-[#1677FF]' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute left-0 top-1/2 -translate-y-1/2 w-[3.5px] h-9 rounded-r-full bg-[#1677FF]"
                    />
                  )}
                  <Icon className="w-5 h-5" />
                  <span className="text-[11px] font-medium tracking-wide whitespace-nowrap">
                    {t(item.labelKey)}
                  </span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="flex flex-col items-center gap-2.5 pt-3">
          <button
            type="button"
            onClick={toggleTheme}
            title={themeLabel}
            aria-label={themeLabel}
            aria-pressed={isDark}
            className={`w-11 h-11 rounded-2xl flex items-center justify-center transition-colors cursor-pointer ${
              isDark
                ? 'bg-amber-400/15 hover:bg-amber-400/25 text-amber-300'
                : 'bg-white/5 hover:bg-white/15 text-slate-300 hover:text-white'
            }`}
          >
            {isDark ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
          </button>

          <button
            type="button"
            onClick={onLogout}
            title={t('nav.signOut')}
            className="w-11 h-11 rounded-2xl bg-white/5 hover:bg-red-500/15 text-slate-400 hover:text-red-400 flex items-center justify-center transition-colors cursor-pointer"
          >
            <LogOut className="w-5 h-5" />
          </button>
        </div>
      </aside>

      {/* Mobile Compact Bottom Navigation Bar */}
      <nav
        aria-label="Mobile navigation"
        className="no-print md:hidden fixed bottom-0 inset-x-0 z-40 bg-[#070709] border-t border-white/10 px-1 py-1.5 flex items-center justify-around overflow-x-auto"
      >
        {visibleItems.map((item) => {
          const Icon = item.icon;
          const isActive = active === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onChange(item.id)}
              className={`flex flex-col items-center justify-center px-1.5 py-1 rounded-xl transition-colors shrink-0 ${
                isActive ? 'text-[#1677FF]' : 'text-slate-400'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span className="text-[10px] font-medium mt-0.5 whitespace-nowrap">
                {t(item.labelKey)}
              </span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={toggleTheme}
          title={themeLabel}
          aria-label={themeLabel}
          aria-pressed={isDark}
          className={`flex flex-col items-center justify-center px-1.5 py-1 rounded-xl transition-colors shrink-0 ${
            isDark ? 'text-amber-300' : 'text-slate-400'
          }`}
        >
          {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          <span className="text-[10px] font-medium mt-0.5 whitespace-nowrap">
            {t('settings.darkModeShort')}
          </span>
        </button>
      </nav>
    </>
  );
}

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Cloud,
  Download,
  Eye,
  EyeOff,
  HardDrive,
  KeyRound,
  Link2,
  Lock,
  LogOut,
  Mail,
  Moon,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  RotateCcw,
  Rows3,
  Search,
  Server,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
  Type,
  Upload,
} from 'lucide-react';
import {
  BusinessProfile,
  CatalogItem,
  ClientRecord,
  CURRENCY_META,
  CurrencyCode,
  formatMoney,
  getInvoiceBalanceDue,
  InvoiceRecord,
  roundCurrency,
  TemplateId,
  UserAccount,
} from '../types/invoice';
import { PaginationBar } from './PaginationBar';
import { downloadInvoicePdf, InvoiceSheet, TEMPLATE_OPTIONS } from './InvoiceTemplates';
import { ConfirmResetModal } from './EntityModals';
import { getClientDotClass, PrettySelect } from './PrettySelect';
import { PWAInstallButton } from './PWAComponents';
import { BanglaFont, LanguageSwitcher, useLanguage } from '../lib/i18n';
import {
  buildClientPortalUrl,
  buildWhatsAppUrl,
  copyTextToClipboard,
  getDefaultWhatsAppTemplate,
  WHATSAPP_PLACEHOLDERS,
  WhatsAppIcon,
} from '../lib/shareUtils';
import { GoogleDriveBackupSection } from './GoogleDriveBackupSection';
import type { WorkspaceBackupPayload } from '../lib/dataService';

const PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const;

function toBengaliDigits(val: number): string {
  const digits = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
  return String(val).replace(/[0-9]/g, (d) => digits[Number(d)]);
}

export const ClientsView = React.memo(function ClientsView({
  clients,
  invoices = [],
  defaultCurrency = 'BDT',
  canDelete = true,
  onAdd,
  onView,
  onCollectBulkPayment,
  onCopyDirectPortalLink,
  onEdit,
  onDelete,
  onNotify,
}: {
  clients: ClientRecord[];
  invoices?: InvoiceRecord[];
  defaultCurrency?: CurrencyCode;
  canDelete?: boolean;
  onAdd: () => void;
  onView: (client: ClientRecord) => void;
  onCollectBulkPayment?: (clientId: string) => void;
  onCopyDirectPortalLink?: (client: ClientRecord) => Promise<void>;
  onEdit: (client: ClientRecord) => void;
  onDelete: (client: ClientRecord) => void;
  onNotify?: (msg: string) => void;
}) {
  const { lang, t, stripedRows } = useLanguage();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(10);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [portalLinkCopied, setPortalLinkCopied] = useState(false);
  const [copiedDirectClientId, setCopiedDirectClientId] = useState<string | null>(null);

  const handleCopyPortalLink = async () => {
    const ok = await copyTextToClipboard(buildClientPortalUrl());
    if (ok) {
      setPortalLinkCopied(true);
      onNotify?.(t('clients.portalLinkCopied'));
      window.setTimeout(() => setPortalLinkCopied(false), 2000);
    }
  };

  const handleCopyClientDirectLink = async (client: ClientRecord) => {
    if (!onCopyDirectPortalLink) return;
    await onCopyDirectPortalLink(client);
    setCopiedDirectClientId(client.id);
    window.setTimeout(() => {
      setCopiedDirectClientId((prev) => (prev === client.id ? null : prev));
    }, 2200);
  };

  const clientStatsById = useMemo(() => {
    const map = new Map<string, { due: number; hasInvoices: boolean; currency: CurrencyCode }>();
    for (const inv of invoices) {
      const prev = map.get(inv.clientId) || {
        due: 0,
        hasInvoices: false,
        currency: inv.currency || defaultCurrency,
      };
      if (inv.status !== 'draft') {
        prev.hasInvoices = true;
        prev.due = roundCurrency(prev.due + getInvoiceBalanceDue(inv));
      }
      map.set(inv.clientId, prev);
    }
    return map;
  }, [invoices, defaultCurrency]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return clients;
    return clients.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.address.toLowerCase().includes(q) ||
        c.phoneNumber.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q)
    );
  }, [clients, search]);

  const safePage = Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize)));
  const paged = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);
  const pageSizeOptions = useMemo(
    () =>
      PAGE_SIZE_OPTIONS.map((size) => ({
        value: String(size),
        label: t('pagination.perPage', {
          count: lang === 'bn' ? toBengaliDigits(size) : size,
        }),
      })),
    [lang, t]
  );

  return (
    <div className="space-y-7">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-baseline gap-2.5">
          <h1 className="text-2xl sm:text-[28px] font-bold text-slate-900 tracking-tight">
            {t('clients.title')}
          </h1>
          <span className="text-sm text-slate-500 tabular-nums">({clients.length})</span>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap sm:flex-nowrap">
          <div className="relative flex-1 sm:w-64">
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
          <PrettySelect
            value={String(pageSize)}
            onChange={(next) => {
              setPageSize(Number(next));
              setPage(1);
            }}
            ariaLabel={t('pagination.perPageAria')}
            align="right"
            showTriggerDot
            triggerClassName="px-3.5 py-2.5 rounded-full bg-[#F4F5F7] hover:bg-slate-200/80 text-xs font-semibold text-slate-800 whitespace-nowrap"
            options={pageSizeOptions}
          />
          <button
            type="button"
            onClick={() => void handleCopyPortalLink()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-full bg-[#F4F5F7] hover:bg-slate-200/80 text-slate-800 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {portalLinkCopied ? (
              <Check className="w-3.5 h-3.5 text-emerald-600" />
            ) : (
              <Link2 className="w-3.5 h-3.5 text-[#1677FF]" />
            )}
            {portalLinkCopied ? t('clients.portalLinkCopied') : t('clients.portalLinkBtn')}
          </button>
          <button
            type="button"
            onClick={onAdd}
            className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] text-white text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            {t('clients.addBtn')}
          </button>
        </div>
      </div>

      {paged.length === 0 ? (
        <div className="border border-slate-200/80 rounded-3xl py-14 px-6 text-center bg-[#FAFAFB]">
          <p className="text-base font-bold text-slate-900 mb-1">
            {search ? t('clients.emptySearch') : t('clients.emptyTitle')}
          </p>
          <p className="text-sm text-slate-500 mb-5">{t('clients.emptyDesc')}</p>
          <button
            type="button"
            onClick={onAdd}
            className="px-5 py-2.5 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] text-white text-sm font-semibold cursor-pointer"
          >
            {t('clients.addFirst')}
          </button>
        </div>
      ) : (
        <>
          <div className="w-full overflow-x-auto">
            <table className="w-full min-w-[540px] md:min-w-0 border-collapse">
              <thead>
                <tr className="text-left text-sm font-bold text-slate-900 border-b border-slate-100">
                  <th className="py-3.5 pl-2 pr-3">{t('clients.colName')}</th>
                  <th className="py-3.5 px-3">{t('clients.colAddress')}</th>
                  <th className="py-3.5 px-3">{t('clients.colPhone')}</th>
                  <th className="py-3.5 px-3 text-right">{t('clients.colDue')}</th>
                  <th className="py-3.5 pl-3 pr-2 text-right">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody
                data-striped={stripedRows ? 'true' : undefined}
                className="divide-y divide-slate-100/90 text-sm"
              >
                {paged.map((client, idx) => {
                  const checked = selectedIds.includes(client.id);
                  const isShaded = stripedRows && idx % 2 === 1;
                  const stat = clientStatsById.get(client.id);
                  return (
                    <tr
                      key={client.id}
                      className={`transition-colors ${
                        isShaded
                          ? 'bg-[#F4F7FC] hover:bg-[#EBF2FF]/80'
                          : 'bg-white hover:bg-slate-50/90'
                      }`}
                    >
                      <td className={`py-4 pl-2 pr-3 ${stripedRows ? 'rounded-l-2xl' : ''}`}>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedIds((prev) =>
                                prev.includes(client.id)
                                  ? prev.filter((id) => id !== client.id)
                                  : [...prev, client.id]
                              )
                            }
                            aria-label={`Select ${client.name}`}
                            className={`w-[18px] h-[18px] rounded-full border-2 flex items-center justify-center shrink-0 cursor-pointer ${
                              checked
                                ? 'bg-[#1677FF] border-[#1677FF] text-white'
                                : 'border-[#1677FF]/60 bg-white'
                            }`}
                          >
                            {checked && <Check className="w-3 h-3" strokeWidth={3} />}
                          </button>
                          <span
                            className={`w-2.5 h-2.5 rounded-full shrink-0 ${getClientDotClass(
                              client.id || client.name
                            )}`}
                          />
                          <span className="font-medium text-slate-900">{client.name}</span>
                        </div>
                      </td>
                      <td className="py-4 px-3 text-slate-600 max-w-[220px] truncate">
                        {client.address || '—'}
                      </td>
                      <td className="py-4 px-3 font-mono text-slate-800 tabular-nums whitespace-nowrap">
                        {client.phoneNumber || '—'}
                      </td>
                      <td className="py-4 px-3 text-right whitespace-nowrap">
                        {stat && stat.due > 0 ? (
                          <span className="inline-flex px-2.5 py-0.5 rounded-full bg-red-50 text-red-700 text-xs font-mono font-bold tabular-nums">
                            {formatMoney(stat.due, stat.currency)}
                          </span>
                        ) : stat && stat.hasInvoices ? (
                          <span className="inline-flex px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-xs font-semibold">
                            {t('clients.settledBadge')}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className={`py-4 pl-3 pr-2 ${stripedRows ? 'rounded-r-2xl' : ''}`}>
                        <div className="flex items-center justify-end gap-2">
                          {(() => {
                            const waUrl = client.phoneNumber
                              ? buildWhatsAppUrl(client.phoneNumber)
                              : '';
                            return waUrl ? (
                              <a
                                href={waUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                title={t('whatsapp.chatClient')}
                                aria-label={`${t('whatsapp.chatClient')} - ${client.name}`}
                                className="w-8 h-8 rounded-full bg-[#25D366] hover:bg-[#1EBE5D] text-white flex items-center justify-center transition-colors shrink-0"
                              >
                                <WhatsAppIcon className="w-4 h-4" />
                              </a>
                            ) : (
                              <button
                                type="button"
                                disabled
                                title={t('whatsapp.noPhone')}
                                aria-label={t('whatsapp.noPhone')}
                                className="w-8 h-8 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center cursor-not-allowed shrink-0"
                              >
                                <WhatsAppIcon className="w-4 h-4" />
                              </button>
                            );
                          })()}
                          {onCopyDirectPortalLink && (
                            <button
                              type="button"
                              onClick={() => void handleCopyClientDirectLink(client)}
                              title={t('clients.directLinkTitle', { name: client.name })}
                              aria-label={t('clients.directLinkTitle', { name: client.name })}
                              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                                copiedDirectClientId === client.id
                                  ? 'bg-emerald-100 text-emerald-700'
                                  : 'bg-blue-50 hover:bg-blue-100 text-[#1677FF]'
                              }`}
                            >
                              {copiedDirectClientId === client.id ? (
                                <Check className="w-3.5 h-3.5" />
                              ) : (
                                <Link2 className="w-3.5 h-3.5" />
                              )}
                              <span>{t('clients.directLinkBtn')}</span>
                            </button>
                          )}
                          {stat && stat.due > 0 && onCollectBulkPayment && (
                            <button
                              type="button"
                              onClick={() => onCollectBulkPayment(client.id)}
                              className="px-3.5 py-1.5 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                            >
                              {t('payments.collectBtn')}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onView(client)}
                            className="px-4 py-1.5 rounded-full bg-[#111216] hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                          >
                            {t('clients.statementBtn')}
                          </button>
                          <button
                            type="button"
                            onClick={() => onEdit(client)}
                            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap ${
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
                              onClick={() => onDelete(client)}
                              aria-label={`Delete ${client.name}`}
                              className="w-8 h-8 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] text-white flex items-center justify-center cursor-pointer"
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
            total={filtered.length}
            onPageChange={setPage}
          />
        </>
      )}
    </div>
  );
});

export const ProfilesView = React.memo(function ProfilesView({
  profiles,
  canManage = true,
  onAdd,
  onView,
  onEdit,
  onDelete,
}: {
  profiles: BusinessProfile[];
  canManage?: boolean;
  onAdd: () => void;
  onView: (profile: BusinessProfile) => void;
  onEdit: (profile: BusinessProfile) => void;
  onDelete: (profile: BusinessProfile) => void;
}) {
  const { lang, t, stripedRows } = useLanguage();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(10);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return profiles;
    return profiles.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.address.toLowerCase().includes(q) ||
        p.phoneNumber.toLowerCase().includes(q)
    );
  }, [profiles, search]);

  const safePage = Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize)));
  const paged = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);
  const pageSizeOptions = useMemo(
    () =>
      PAGE_SIZE_OPTIONS.map((size) => ({
        value: String(size),
        label: t('pagination.perPage', {
          count: lang === 'bn' ? toBengaliDigits(size) : size,
        }),
      })),
    [lang, t]
  );

  return (
    <div className="space-y-7">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-baseline gap-2.5">
          <h1 className="text-2xl sm:text-[28px] font-bold text-slate-900 tracking-tight">
            {t('profiles.title')}
          </h1>
          <span className="text-sm text-slate-500 tabular-nums">({profiles.length})</span>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap sm:flex-nowrap">
          <div className="relative flex-1 sm:w-64">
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
          <PrettySelect
            value={String(pageSize)}
            onChange={(next) => {
              setPageSize(Number(next));
              setPage(1);
            }}
            ariaLabel={t('pagination.perPageAria')}
            align="right"
            showTriggerDot
            triggerClassName="px-3.5 py-2.5 rounded-full bg-[#F4F5F7] hover:bg-slate-200/80 text-xs font-semibold text-slate-800 whitespace-nowrap"
            options={pageSizeOptions}
          />
          {canManage && (
            <button
              type="button"
              onClick={onAdd}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] text-white text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              {t('profiles.addBtn')}
            </button>
          )}
        </div>
      </div>

      {paged.length === 0 ? (
        <div className="border border-slate-200/80 rounded-3xl py-14 px-6 text-center bg-[#FAFAFB]">
          <p className="text-base font-bold text-slate-900 mb-1">
            {search ? t('profiles.emptySearch') : t('profiles.emptyTitle')}
          </p>
          <p className="text-sm text-slate-500 mb-5">{t('profiles.emptyDesc')}</p>
          {canManage && (
            <button
              type="button"
              onClick={onAdd}
              className="px-5 py-2.5 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] text-white text-sm font-semibold cursor-pointer"
            >
              {t('profiles.addFirst')}
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="w-full overflow-x-auto">
            <table className="w-full min-w-[540px] md:min-w-0 border-collapse">
              <thead>
                <tr className="text-left text-sm font-bold text-slate-900 border-b border-slate-100">
                  <th className="py-3.5 pl-2 pr-3">{t('clients.colName')}</th>
                  <th className="py-3.5 px-3">{t('clients.colAddress')}</th>
                  <th className="py-3.5 px-3">{t('clients.colPhone')}</th>
                  <th className="py-3.5 pl-3 pr-2 text-right">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody
                data-striped={stripedRows ? 'true' : undefined}
                className="divide-y divide-slate-100/90 text-sm"
              >
                {paged.map((profile, idx) => {
                  const checked = selectedIds.includes(profile.id);
                  const isShaded = stripedRows && idx % 2 === 1;
                  return (
                    <tr
                      key={profile.id}
                      className={`transition-colors ${
                        isShaded
                          ? 'bg-[#F4F7FC] hover:bg-[#EBF2FF]/80'
                          : 'bg-white hover:bg-slate-50/90'
                      }`}
                    >
                      <td className={`py-4 pl-2 pr-3 ${stripedRows ? 'rounded-l-2xl' : ''}`}>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedIds((prev) =>
                                prev.includes(profile.id)
                                  ? prev.filter((id) => id !== profile.id)
                                  : [...prev, profile.id]
                              )
                            }
                            aria-label={`Select ${profile.name}`}
                            className={`w-[18px] h-[18px] rounded-full border-2 flex items-center justify-center shrink-0 cursor-pointer ${
                              checked
                                ? 'bg-[#1677FF] border-[#1677FF] text-white'
                                : 'border-[#1677FF]/60 bg-white'
                            }`}
                          >
                            {checked && <Check className="w-3 h-3" strokeWidth={3} />}
                          </button>
                          <span className="font-medium text-slate-900">{profile.name}</span>
                        </div>
                      </td>
                      <td className="py-4 px-3 text-slate-600 max-w-[260px] truncate">
                        {profile.address || '—'}
                      </td>
                      <td className="py-4 px-3 font-mono text-slate-800 tabular-nums whitespace-nowrap">
                        {profile.phoneNumber || '—'}
                      </td>
                      <td className={`py-4 pl-3 pr-2 ${stripedRows ? 'rounded-r-2xl' : ''}`}>
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => onView(profile)}
                            className="px-4 py-1.5 rounded-full bg-[#111216] hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                          >
                            {t('common.view')}
                          </button>
                          {canManage && (
                            <>
                              <button
                                type="button"
                                onClick={() => onEdit(profile)}
                                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap ${
                                  isShaded
                                    ? 'bg-white border border-slate-200/80 hover:bg-slate-100'
                                    : 'bg-[#F4F5F7] hover:bg-slate-200'
                                }`}
                              >
                                <Pencil className="w-3 h-3" />
                                {t('common.edit')}
                              </button>
                              <button
                                type="button"
                                onClick={() => onDelete(profile)}
                                aria-label={`Delete ${profile.name}`}
                                className="w-8 h-8 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] text-white flex items-center justify-center cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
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
            total={filtered.length}
            onPageChange={setPage}
          />
        </>
      )}
    </div>
  );
});

export const ItemsView = React.memo(function ItemsView({
  items,
  currency,
  canDelete = true,
  onAdd,
  onView,
  onEdit,
  onDelete,
  onToggleShowInInvoice,
}: {
  items: CatalogItem[];
  currency: CurrencyCode;
  canDelete?: boolean;
  onAdd: () => void;
  onView: (item: CatalogItem) => void;
  onEdit: (item: CatalogItem) => void;
  onDelete: (item: CatalogItem) => void;
  onToggleShowInInvoice?: (item: CatalogItem) => Promise<void>;
}) {
  const { lang, t, stripedRows } = useLanguage();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(10);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [togglingInvoiceId, setTogglingInvoiceId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (it) =>
        it.name.toLowerCase().includes(q) ||
        it.description.toLowerCase().includes(q) ||
        (it.sku || '').toLowerCase().includes(q) ||
        (it.category || '').toLowerCase().includes(q)
    );
  }, [items, search]);

  const safePage = Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize)));
  const paged = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);
  const pageSizeOptions = useMemo(
    () =>
      PAGE_SIZE_OPTIONS.map((size) => ({
        value: String(size),
        label: t('pagination.perPage', {
          count: lang === 'bn' ? toBengaliDigits(size) : size,
        }),
      })),
    [lang, t]
  );

  return (
    <div className="space-y-7">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-baseline gap-2.5">
          <h1 className="text-2xl sm:text-[28px] font-bold text-slate-900 tracking-tight">
            {t('items.title')}
          </h1>
          <span className="text-sm text-slate-500 tabular-nums">({items.length})</span>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap sm:flex-nowrap">
          <div className="relative flex-1 sm:w-64">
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
          <PrettySelect
            value={String(pageSize)}
            onChange={(next) => {
              setPageSize(Number(next));
              setPage(1);
            }}
            ariaLabel={t('pagination.perPageAria')}
            align="right"
            showTriggerDot
            triggerClassName="px-3.5 py-2.5 rounded-full bg-[#F4F5F7] hover:bg-slate-200/80 text-xs font-semibold text-slate-800 whitespace-nowrap"
            options={pageSizeOptions}
          />
          <button
            type="button"
            onClick={onAdd}
            className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] text-white text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            {t('items.addBtn')}
          </button>
        </div>
      </div>

      {paged.length === 0 ? (
        <div className="border border-slate-200/80 rounded-3xl py-14 px-6 text-center bg-[#FAFAFB]">
          <p className="text-base font-bold text-slate-900 mb-1">
            {search ? t('items.emptySearch') : t('items.emptyTitle')}
          </p>
          <p className="text-sm text-slate-500 mb-5">{t('items.emptyDesc')}</p>
          <button
            type="button"
            onClick={onAdd}
            className="px-5 py-2.5 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] text-white text-sm font-semibold cursor-pointer"
          >
            {t('items.addFirst')}
          </button>
        </div>
      ) : (
        <>
          <div className="w-full overflow-x-auto">
            <table className="w-full min-w-[460px] md:min-w-0 border-collapse">
              <thead>
                <tr className="text-left text-sm font-bold text-slate-900 border-b border-slate-100">
                  <th className="py-3.5 pl-2 pr-3">{t('items.colName')}</th>
                  <th className="py-3.5 px-3">{t('items.colStock')}</th>
                  <th className="py-3.5 px-3 text-right">{t('items.colAmount')}</th>
                  <th className="py-3.5 pl-3 pr-2 text-right">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody
                data-striped={stripedRows ? 'true' : undefined}
                className="divide-y divide-slate-100/90 text-sm"
              >
                {paged.map((item, idx) => {
                  const checked = selectedIds.includes(item.id);
                  const isShaded = stripedRows && idx % 2 === 1;
                  const qty = Number(item.stockQty ?? 0);
                  const threshold = Number(item.lowStockAlert ?? 5);
                  const isOut = Boolean(item.trackStock) && qty <= 0;
                  const isLow = Boolean(item.trackStock) && qty > 0 && qty <= threshold;
                  return (
                    <tr
                      key={item.id}
                      className={`transition-colors ${
                        isShaded
                          ? 'bg-[#F4F7FC] hover:bg-[#EBF2FF]/80'
                          : 'bg-white hover:bg-slate-50/90'
                      }`}
                    >
                      <td className={`py-4 pl-2 pr-3 ${stripedRows ? 'rounded-l-2xl' : ''}`}>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedIds((prev) =>
                                prev.includes(item.id)
                                  ? prev.filter((id) => id !== item.id)
                                  : [...prev, item.id]
                              )
                            }
                            aria-label={`Select ${item.name}`}
                            className={`w-[18px] h-[18px] rounded-full border-2 flex items-center justify-center shrink-0 cursor-pointer ${
                              checked
                                ? 'bg-[#1677FF] border-[#1677FF] text-white'
                                : 'border-[#1677FF]/60 bg-white'
                            }`}
                          >
                            {checked && <Check className="w-3 h-3" strokeWidth={3} />}
                          </button>
                          <div className="min-w-0">
                            <p className="font-medium text-slate-900">{item.name}</p>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-400">
                              {item.unitLabel && (
                                <span>{t('items.perUnit', { unit: item.unitLabel })}</span>
                              )}
                              {item.sku && (
                                <span className="font-mono text-[11px] text-slate-500">
                                  · {item.sku}
                                </span>
                              )}
                              {item.category && <span>· {item.category}</span>}
                              {item.showInInvoice === false && (
                                <span className="text-amber-700 font-medium">
                                  · {t('items.hiddenInInvoiceTag')}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-4 px-3 whitespace-nowrap">
                        {item.trackStock ? (
                          <span
                            className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold font-mono tabular-nums ${
                              isOut
                                ? 'bg-red-50 text-red-700'
                                : isLow
                                  ? 'bg-amber-50 text-amber-700'
                                  : 'bg-emerald-50 text-emerald-700'
                            }`}
                          >
                            {isOut
                              ? `${t('items.outOfStock')}${qty < 0 ? ` (${Math.round(qty * 100) / 100})` : ''}`
                              : isLow
                                ? t('items.lowStock', { qty: Math.round(qty * 100) / 100 })
                                : t('items.inStock', { qty: Math.round(qty * 100) / 100 })}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-400">{t('items.untracked')}</span>
                        )}
                      </td>
                      <td className="py-4 px-3 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                        <div>{formatMoney(item.unitPrice, currency)}</div>
                        {Number(item.costPrice ?? 0) > 0 && (
                          <div className="text-[11px] font-normal text-slate-400">
                            {t('items.colCost')}: {formatMoney(Number(item.costPrice), currency)}
                          </div>
                        )}
                      </td>
                      <td className={`py-4 pl-3 pr-2 ${stripedRows ? 'rounded-r-2xl' : ''}`}>
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => onView(item)}
                            className="px-4 py-1.5 rounded-full bg-[#111216] hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                          >
                            {t('common.view')}
                          </button>
                          <button
                            type="button"
                            onClick={() => onEdit(item)}
                            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap ${
                              isShaded
                                ? 'bg-white border border-slate-200/80 hover:bg-slate-100'
                                : 'bg-[#F4F5F7] hover:bg-slate-200'
                            }`}
                          >
                            <Pencil className="w-3 h-3" />
                            {t('common.edit')}
                          </button>
                          {canDelete && onToggleShowInInvoice && (
                            <button
                              type="button"
                              disabled={togglingInvoiceId === item.id}
                              onClick={async () => {
                                setTogglingInvoiceId(item.id);
                                try {
                                  await onToggleShowInInvoice(item);
                                } finally {
                                  setTogglingInvoiceId(null);
                                }
                              }}
                              title={
                                item.showInInvoice === false
                                  ? t('inventory.invoiceHidden')
                                  : t('inventory.invoiceShown')
                              }
                              aria-label={`${t('inventory.colShowInInvoice')}: ${item.name}`}
                              className={`w-8 h-8 rounded-full inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50 shrink-0 ${
                                item.showInInvoice === false
                                  ? 'bg-slate-100 hover:bg-slate-200 text-slate-500'
                                  : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700'
                              }`}
                            >
                              {item.showInInvoice === false ? (
                                <EyeOff className="w-3.5 h-3.5" />
                              ) : (
                                <Eye className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => onDelete(item)}
                              aria-label={`Delete ${item.name}`}
                              className="w-8 h-8 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] text-white flex items-center justify-center cursor-pointer"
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
            total={filtered.length}
            onPageChange={setPage}
          />
        </>
      )}
    </div>
  );
});

export function TemplatesView({
  defaultTemplate,
  sampleInvoice,
  sampleProfile,
  sampleClient,
  currency,
  onSetDefault,
  onNotify,
}: {
  defaultTemplate: TemplateId;
  sampleInvoice?: InvoiceRecord;
  sampleProfile?: BusinessProfile;
  sampleClient?: ClientRecord;
  currency: CurrencyCode;
  onSetDefault: (tpl: TemplateId) => Promise<void>;
  onNotify: (msg: string) => void;
}) {
  const { t } = useLanguage();
  const [activePreview, setActivePreview] = useState<TemplateId>(defaultTemplate);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const previewRef = useRef<HTMLDivElement>(null);

  const previewInvoice: InvoiceRecord = sampleInvoice || {
    id: 'preview',
    invoiceNumber: 'INV-1041',
    docType: 'invoice',
    clientId: 'preview-client',
    clientName: 'Bengal Apparel Ltd.',
    profileId: 'preview-profile',
    profileName: 'Dhaka Digital Studio',
    issueDate: '2026-11-23',
    dueDate: '2026-12-08',
    currency,
    status: 'paid',
    templateId: activePreview,
    subtotal: 60000,
    taxRate: 5,
    taxAmount: 3000,
    discountAmount: 2000,
    totalAmount: 61000,
    notes: 'Thank you for your business.',
    lineItems: [
      {
        name: 'Website Design & Development',
        description: 'Responsive corporate website with Tailwind CSS',
        quantity: 1,
        unitPrice: 45000,
        lineTotal: 45000,
      },
      {
        name: 'Monthly SEO & Performance',
        description: 'Technical SEO setup and speed tuning',
        quantity: 1,
        unitPrice: 15000,
        lineTotal: 15000,
      },
    ],
    createdAt: new Date().toISOString(),
  };

  return (
    <div className="space-y-7">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-[28px] font-bold text-slate-900 tracking-tight">
            {t('templates.title')}
          </h1>
          <p className="text-sm text-slate-500 mt-1">{t('templates.subtitle')}</p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            disabled={exporting}
            onClick={async () => {
              if (!previewRef.current) return;
              setExporting(true);
              try {
                await downloadInvoicePdf(previewRef.current, `Invoice_Template_${activePreview}`);
                onNotify(t('toast.samplePdfDownloaded'));
              } finally {
                setExporting(false);
              }
            }}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-[#F4F5F7] hover:bg-slate-200 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            {exporting ? t('details.exporting') : t('templates.downloadSample')}
          </button>

          <button
            type="button"
            disabled={saving || activePreview === defaultTemplate}
            onClick={async () => {
              setSaving(true);
              try {
                await onSetDefault(activePreview);
              } finally {
                setSaving(false);
              }
            }}
            className="px-5 py-2.5 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] disabled:opacity-55 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            {activePreview === defaultTemplate
              ? t('templates.currentDefault')
              : saving
                ? t('common.updating')
                : t('templates.setDefault')}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-4 space-y-3.5">
          {TEMPLATE_OPTIONS.map((tpl) => {
            const isSelected = activePreview === tpl.id;
            const isDefault = defaultTemplate === tpl.id;
            return (
              <button
                key={tpl.id}
                type="button"
                onClick={() => setActivePreview(tpl.id)}
                className={`w-full text-left p-5 rounded-3xl border transition-all cursor-pointer ${
                  isSelected
                    ? 'bg-blue-50/50 border-[#1677FF] shadow-xs'
                    : 'bg-[#F8F9FB] border-slate-200/80 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="text-sm font-bold text-slate-900">{t(tpl.nameKey)}</span>
                  {isDefault && (
                    <span className="text-[11px] font-bold text-[#1677FF]">
                      {t('templates.defaultBadge')}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">{t(tpl.subtitleKey)}</p>
              </button>
            );
          })}
        </div>

        <div className="lg:col-span-8 bg-[#F4F5F7] rounded-3xl p-4 sm:p-6">
          <div ref={previewRef}>
            <InvoiceSheet
              invoice={previewInvoice}
              profile={sampleProfile}
              client={sampleClient}
              templateOverride={activePreview}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

export function SettingsView({
  user,
  dataCounts,
  onSaveSettings,
  onSaveBackupLogin,
  onLinkCloud,
  onSyncNow,
  syncing = false,
  lastSyncedAt = null,
  onChangePassword,
  onSeedSampleData,
  onExportBackup,
  onRestoreBackup,
  onRestoreParsedBackup,
  mobileToken = null,
  workspacePayload,
  onNotify,
  onResetItemStockToZero,
  onResetAllData,
  onOpenSetupGuide,
  onLogout,
}: {
  user: UserAccount;
  dataCounts: { invoices: number; clients: number; profiles: number; items: number };
  onSaveSettings: (data: {
    name: string;
    email?: string;
    mobileNumber?: string;
    defaultCurrency: CurrencyCode;
    defaultTemplate: TemplateId;
    invoicePrefix: string;
    defaultTaxRate: number;
    whatsappMessageTemplate?: string;
  }) => Promise<void>;
  onSaveBackupLogin?: (mobileNumber: string, password: string) => Promise<void>;
  onLinkCloud?: (opts: {
    method: 'email';
    email?: string;
    password?: string;
    isSignUp?: boolean;
  }) => Promise<{ needsConfirmation?: boolean } | void>;
  onSyncNow?: () => Promise<void>;
  syncing?: boolean;
  lastSyncedAt?: string | null;
  onChangePassword?: (currentPassword: string, newPassword: string) => Promise<void>;
  onSeedSampleData: () => Promise<void>;
  onExportBackup: () => void;
  onRestoreBackup: (file: File) => Promise<void>;
  onRestoreParsedBackup?: (
    payload: Partial<WorkspaceBackupPayload>
  ) => Promise<{ profiles: number; clients: number; items: number; invoices: number }>;
  mobileToken?: string | null;
  workspacePayload?: Omit<WorkspaceBackupPayload, 'version' | 'exportedAt'>;
  onNotify?: (msg: string, tone?: 'info' | 'error') => void;
  onResetItemStockToZero?: (item: CatalogItem) => Promise<void>;
  onResetAllData: () => Promise<void>;
  onOpenSetupGuide?: () => void;
  onLogout: () => void;
}) {
  const { lang, t, bnFont, setBnFont, stripedRows, setStripedRows, isDark, toggleTheme } =
    useLanguage();
  const isOwner = user.role === 'owner';
  const isManagerOrOwner = user.role === 'owner' || user.role === 'manager';
  const isCloudLinked = Boolean(user.authMode === 'supabase' || user.cloudLinked || user.googleLinked);

  const [name, setName] = useState(user.name);
  const [email, setEmail] = useState(user.email || '');
  const [mobileNumber, setMobileNumber] = useState(user.mobileNumber || '');
  const [defaultCurrency, setDefaultCurrency] = useState<CurrencyCode>(user.defaultCurrency);
  const [defaultTemplate, setDefaultTemplate] = useState<TemplateId>(user.defaultTemplate);
  const [invoicePrefix, setInvoicePrefix] = useState(user.invoicePrefix);
  const [defaultTaxRate, setDefaultTaxRate] = useState(String(user.defaultTaxRate));
  const [whatsappMessageTemplate, setWhatsappMessageTemplate] = useState(
    user.whatsappMessageTemplate || ''
  );
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  const trackedItems = useMemo(
    () => (workspacePayload?.items || []).filter((it) => Boolean(it.trackStock)),
    [workspacePayload?.items]
  );
  const [selectedZeroItemId, setSelectedZeroItemId] = useState<string>('');
  const [zeroConfirmItem, setZeroConfirmItem] = useState<CatalogItem | null>(null);
  const [zeroConfirmStep, setZeroConfirmStep] = useState<1 | 2>(1);
  const [resettingStock, setResettingStock] = useState(false);

  const selectedZeroItem = useMemo(() => {
    if (trackedItems.length === 0) return null;
    return (
      trackedItems.find((it) => it.id === selectedZeroItemId) ||
      trackedItems.find((it) => Math.abs(Number(it.stockQty ?? 0)) >= 0.0001) ||
      trackedItems[0]
    );
  }, [trackedItems, selectedZeroItemId]);

  const [backupMobile, setBackupMobile] = useState(user.mobileNumber || '');
  const [backupPassword, setBackupPassword] = useState('');
  const [backupSaving, setBackupSaving] = useState(false);
  const [backupErr, setBackupErr] = useState('');

  const [linkingCloud, setLinkingCloud] = useState(false);
  const [linkEmailOpen, setLinkEmailOpen] = useState(false);
  const [linkIsSignUp, setLinkIsSignUp] = useState(false);
  const [linkEmail, setLinkEmail] = useState(user.email || '');
  const [linkPassword, setLinkPassword] = useState('');
  const [linkNotice, setLinkNotice] = useState('');
  const [linkErr, setLinkErr] = useState('');

  useEffect(() => {
    setName(user.name);
    setEmail(user.email || '');
    setMobileNumber(user.mobileNumber || '');
    setBackupMobile(user.mobileNumber || '');
    setLinkEmail(user.email || '');
    setDefaultCurrency(user.defaultCurrency);
    setDefaultTemplate(user.defaultTemplate);
    setInvoicePrefix(user.invoicePrefix);
    setDefaultTaxRate(String(user.defaultTaxRate));
    setWhatsappMessageTemplate(user.whatsappMessageTemplate || '');
  }, [
    user.id,
    user.name,
    user.email,
    user.mobileNumber,
    user.defaultCurrency,
    user.defaultTemplate,
    user.invoicePrefix,
    user.defaultTaxRate,
    user.whatsappMessageTemplate,
  ]);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pwSaving, setPwSaving] = useState(false);
  const [pwError, setPwError] = useState('');
  const [seeding, setSeeding] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const backupInputRef = useRef<HTMLInputElement>(null);
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetting, setResetting] = useState(false);

  const roleLabel =
    user.role === 'owner'
      ? t('staff.roleOwner')
      : user.role === 'manager'
        ? t('staff.roleManager')
        : t('staff.roleStaff');

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError('');
    const cleanedMobile = mobileNumber.trim();
    if (cleanedMobile && cleanedMobile.replace(/[\s\-()]/g, '').length < 7) {
      setSaveError(t('auth.errMobile'));
      return;
    }
    setSaving(true);
    try {
      await onSaveSettings({
        name: name.trim() || user.name,
        email: email.trim().toLowerCase(),
        mobileNumber: cleanedMobile,
        defaultCurrency,
        defaultTemplate,
        invoicePrefix: invoicePrefix.trim() || 'INV-',
        defaultTaxRate: Math.max(0, Math.min(100, Number(defaultTaxRate) || 0)),
        whatsappMessageTemplate: whatsappMessageTemplate.trim(),
      });
    } catch (err: any) {
      setSaveError(err?.message || 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleBackupLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSaveBackupLogin) return;
    setBackupErr('');
    const cleanedMobile = backupMobile.trim();
    if (cleanedMobile && cleanedMobile.replace(/[\s\-()]/g, '').length < 7) {
      setBackupErr(t('auth.errMobile'));
      return;
    }
    if (backupPassword && backupPassword.length < 6) {
      setBackupErr(t('auth.errPassword'));
      return;
    }
    if (!cleanedMobile && !backupPassword) {
      setBackupErr(t('auth.errMobile'));
      return;
    }
    setBackupSaving(true);
    try {
      await onSaveBackupLogin(cleanedMobile, backupPassword);
      setBackupPassword('');
    } catch (err: any) {
      setBackupErr(err?.message || 'Unable to save backup credentials.');
    } finally {
      setBackupSaving(false);
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onChangePassword) return;
    setPwError('');
    if (newPassword.length < 6) {
      setPwError(t('auth.errPassword'));
      return;
    }
    setPwSaving(true);
    try {
      await onChangePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
    } catch (err: any) {
      setPwError(err?.message || 'Unable to update password.');
    } finally {
      setPwSaving(false);
    }
  };

  return (
    <div className="space-y-8 max-w-3xl">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-[28px] font-bold text-slate-900 tracking-tight">
            {t('settings.title')}
          </h1>
          <p className="text-sm text-slate-500 mt-1">{t('settings.subtitle')}</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <PWAInstallButton compact />
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-red-50 hover:bg-red-100 text-red-600 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
          >
            <LogOut className="w-4 h-4" />
            {t('nav.signOut')}
          </button>
        </div>
      </div>

      {/* Language & Bangla Font Card */}
      <div className="bg-[#F8F9FB] rounded-3xl border border-slate-200/80 p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200/80">
          <div>
            <h2 className="text-base font-bold text-slate-900">{t('settings.language')}</h2>
            <p className="text-xs text-slate-500 mt-0.5">বাংলা / English</p>
          </div>
          <LanguageSwitcher />
        </div>

        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <Type className="w-4 h-4 text-[#1677FF]" />
            <div>
              <h3 className="text-sm font-bold text-slate-900">{t('settings.banglaFont')}</h3>
              <p className="text-xs text-slate-500">{t('settings.banglaFontDesc')}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {(
              [
                {
                  id: 'hind-siliguri' as BanglaFont,
                  nameKey: 'settings.fontHindName' as const,
                  descKey: 'settings.fontHindDesc' as const,
                  previewClass: 'font-bn-hind',
                },
                {
                  id: 'noto-serif-bengali' as BanglaFont,
                  nameKey: 'settings.fontNotoSerifName' as const,
                  descKey: 'settings.fontNotoSerifDesc' as const,
                  previewClass: 'font-bn-noto-serif',
                },
              ] as const
            ).map((opt) => {
              const active = bnFont === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setBnFont(opt.id)}
                  className={`text-left p-4 rounded-2xl border transition-all cursor-pointer ${
                    active
                      ? 'bg-blue-50/60 border-[#1677FF] shadow-xs'
                      : 'bg-white border-slate-200/90 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className={`text-sm font-bold text-slate-900 ${opt.previewClass}`}>
                      {t(opt.nameKey)}
                    </span>
                    {active && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#1677FF] text-white text-[10px] font-bold">
                        <Check className="w-3 h-3" strokeWidth={3} />
                        {t('settings.fontActive')}
                      </span>
                    )}
                  </div>
                  <p className={`text-sm text-slate-800 py-1.5 ${opt.previewClass}`}>
                    {t('settings.fontPreviewSample')}
                  </p>
                  <p className="text-[11px] text-slate-500 leading-relaxed">{t(opt.descKey)}</p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Dark Theme Toggle */}
        <div className="pt-5 border-t border-slate-200/80 flex items-center justify-between gap-4">
          <div className="flex items-start gap-2.5 min-w-0">
            {isDark ? (
              <Sun className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            ) : (
              <Moon className="w-4 h-4 text-[#1677FF] shrink-0 mt-0.5" />
            )}
            <div>
              <h3 className="text-sm font-bold text-slate-900">{t('settings.darkMode')}</h3>
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                {t('settings.darkModeDesc')}
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={isDark}
            aria-label={t('settings.darkMode')}
            onClick={toggleTheme}
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
              isDark ? 'bg-[#1677FF]' : 'bg-slate-300'
            }`}
          >
            <span
              data-keep-light="true"
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
                isDark ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        {/* Table Alternating Row Shading Toggle */}
        <div className="pt-5 border-t border-slate-200/80 flex items-center justify-between gap-4">
          <div className="flex items-start gap-2.5 min-w-0">
            <Rows3 className="w-4 h-4 text-[#1677FF] shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-bold text-slate-900">{t('settings.stripedRows')}</h3>
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                {t('settings.stripedRowsDesc')}
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={stripedRows}
            aria-label={t('settings.stripedRows')}
            onClick={() => setStripedRows(!stripedRows)}
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
              stripedRows ? 'bg-[#1677FF]' : 'bg-slate-300'
            }`}
          >
            <span
              data-keep-light="true"
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
                stripedRows ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>
      </div>

      {/* Billing & Workspace Preferences */}
      <form
        onSubmit={handleSave}
        className="bg-[#F8F9FB] rounded-3xl border border-slate-200/80 p-6 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">{t('settings.workspacePrefs')}</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {t('settings.signedInAs')}{' '}
              <span className="font-mono font-semibold text-slate-700">
                {user.mobileNumber || user.email || user.name}
              </span>
              {!isOwner && user.workspaceOwnerName && (
                <span className="ml-2 text-slate-500">
                  · {t('staff.workspaceOf', { owner: user.workspaceOwnerName })}
                </span>
              )}
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#1677FF]/10 text-[#1677FF] text-xs font-bold">
            <ShieldCheck className="w-3.5 h-3.5" />
            {roleLabel}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5">
              {t('settings.displayName')}
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={!isOwner && user.authMode === 'supabase'}
              className="w-full px-4 py-2.5 rounded-xl bg-white border border-slate-200 focus:border-[#1677FF] disabled:bg-slate-100 disabled:text-slate-500 text-sm outline-none"
            />
          </div>

          {isOwner && user.authMode === 'mobile' && (
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                {t('settings.emailLabel')}
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@gmail.com"
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-white border border-slate-200 focus:border-[#1677FF] text-sm outline-none"
                />
              </div>
            </div>
          )}

          {isOwner && (
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                {t('settings.mobileLabel')}
              </label>
              <div className="relative">
                <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="tel"
                  value={mobileNumber}
                  onChange={(e) => setMobileNumber(e.target.value)}
                  placeholder={t('settings.mobilePlaceholder')}
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-white border border-slate-200 focus:border-[#1677FF] text-sm font-mono outline-none"
                />
              </div>
            </div>
          )}

          {isOwner && (
            <>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                  {t('settings.defaultCurrency')}
                </label>
                <PrettySelect
                  value={defaultCurrency}
                  onChange={(next) => setDefaultCurrency(next as CurrencyCode)}
                  ariaLabel={t('settings.defaultCurrency')}
                  showTriggerDot
                  triggerClassName="w-full px-4 py-2.5 rounded-xl bg-white border border-slate-200 hover:border-slate-300 focus:border-[#1677FF] text-sm text-slate-900"
                  options={(Object.keys(CURRENCY_META) as CurrencyCode[]).map((code) => ({
                    value: code,
                    label: CURRENCY_META[code].label,
                  }))}
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                  {t('settings.invoicePrefix')}
                </label>
                <input
                  type="text"
                  value={invoicePrefix}
                  onChange={(e) => setInvoicePrefix(e.target.value)}
                  placeholder="INV-"
                  className="w-full px-4 py-2.5 rounded-xl bg-white border border-slate-200 focus:border-[#1677FF] text-sm font-mono outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                  {t('settings.defaultTaxRate')}
                </label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.5"
                  value={defaultTaxRate}
                  onChange={(e) => setDefaultTaxRate(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl bg-white border border-slate-200 focus:border-[#1677FF] text-sm font-mono tabular-nums outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                  {t('settings.defaultTemplate')}
                </label>
                <PrettySelect
                  value={defaultTemplate}
                  onChange={(next) => setDefaultTemplate(next as TemplateId)}
                  ariaLabel={t('settings.defaultTemplate')}
                  showTriggerDot
                  triggerClassName="w-full px-4 py-2.5 rounded-xl bg-white border border-slate-200 hover:border-slate-300 focus:border-[#1677FF] text-sm text-slate-900"
                  options={TEMPLATE_OPTIONS.map((tpl) => ({
                    value: tpl.id,
                    label: t(tpl.nameKey),
                  }))}
                />
              </div>

              <div className="sm:col-span-2 pt-3 border-t border-slate-200/80 space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-start gap-2">
                    <div className="w-7 h-7 rounded-xl bg-[#25D366] text-white flex items-center justify-center shrink-0 mt-0.5">
                      <WhatsAppIcon className="w-4 h-4" />
                    </div>
                    <div>
                      <label
                        htmlFor="whatsapp-default-template"
                        className="block text-xs font-bold text-slate-900"
                      >
                        {t('settings.whatsappTitle')}
                      </label>
                      <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                        {t('settings.whatsappDesc')}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setWhatsappMessageTemplate(getDefaultWhatsAppTemplate(lang))}
                    className="px-3 py-1.5 rounded-full bg-white border border-slate-200 hover:bg-slate-100 text-[11px] font-semibold text-slate-700 cursor-pointer whitespace-nowrap"
                  >
                    {t('settings.whatsappResetDefault')}
                  </button>
                </div>

                <textarea
                  id="whatsapp-default-template"
                  rows={5}
                  maxLength={1000}
                  value={whatsappMessageTemplate}
                  onChange={(e) => setWhatsappMessageTemplate(e.target.value)}
                  placeholder={getDefaultWhatsAppTemplate(lang)}
                  className="w-full px-4 py-3 rounded-xl bg-white border border-slate-200 focus:border-[#1677FF] text-sm leading-relaxed outline-none resize-y"
                />

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-slate-500 mr-1">
                    {t('settings.whatsappVarsHint')}
                  </span>
                  {WHATSAPP_PLACEHOLDERS.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() =>
                        setWhatsappMessageTemplate((prev) =>
                          prev ? `${prev}${prev.endsWith(' ') || prev.endsWith('\n') ? '' : ' '}${tag}` : tag
                        )
                      }
                      className="px-2.5 py-1 rounded-full bg-white border border-slate-200 hover:border-[#1677FF] hover:text-[#1677FF] text-[11px] font-mono font-medium text-slate-700 transition-colors cursor-pointer"
                    >
                      {tag}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>

        {saveError && (
          <p role="alert" className="text-xs font-semibold text-red-600">
            {saveError}
          </p>
        )}

        {(isOwner || user.authMode === 'mobile') && (
          <div className="flex justify-end pt-1">
            <button
              type="submit"
              disabled={saving}
              className="px-6 py-2.5 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
            >
              {saving ? t('common.saving') : t('settings.savePrefs')}
            </button>
          </div>
        )}
      </form>

      {/* Linked Accounts & Two-Way Sync Card (Owner-only) */}
      {isOwner && (
        <div className="bg-[#F8F9FB] rounded-3xl border border-slate-200/80 p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <div className="w-9 h-9 rounded-2xl bg-[#1677FF] text-white flex items-center justify-center shrink-0 mt-0.5">
                <Link2 className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {t('settings.linkedAccountsTitle')}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                  {t('settings.linkedAccountsDesc')}
                </p>
              </div>
            </div>

            {onSyncNow && isCloudLinked && (
              <button
                type="button"
                disabled={syncing || linkingCloud}
                onClick={async () => {
                  setLinkErr('');
                  setLinkNotice('');
                  try {
                    await onSyncNow();
                  } catch (err: any) {
                    setLinkErr(err?.message || 'Sync failed.');
                  }
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-60 text-slate-800 text-xs font-bold cursor-pointer whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-[#1677FF] ${syncing ? 'animate-spin' : ''}`} />
                {syncing ? t('settings.syncingNow') : t('settings.syncNowBtn')}
              </button>
            )}
          </div>

          {/* Linked Status Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-2xl bg-white border border-slate-200/90 p-3.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-slate-500">
                  {t('settings.googleStatusLabel')}
                </p>
                <p className="text-xs font-mono font-semibold text-slate-900 truncate mt-0.5">
                  {user.email || '—'}
                </p>
              </div>
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold shrink-0 ${
                  isCloudLinked
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-amber-50 text-amber-700'
                }`}
              >
                {isCloudLinked ? t('settings.statusLinked') : t('settings.statusUnlinked')}
              </span>
            </div>

            <div className="rounded-2xl bg-white border border-slate-200/90 p-3.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-slate-500">
                  {t('settings.mobileStatusLabel')}
                </p>
                <p className="text-xs font-mono font-semibold text-slate-900 truncate mt-0.5">
                  {user.mobileNumber || '—'}
                </p>
              </div>
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold shrink-0 ${
                  user.mobileNumber
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-amber-50 text-amber-700'
                }`}
              >
                {user.mobileNumber ? t('settings.statusLinked') : t('settings.statusUnlinked')}
              </span>
            </div>
          </div>

          {lastSyncedAt && (
            <p className="text-[11px] text-slate-500 font-medium">
              {t('settings.lastSynced', { time: lastSyncedAt })}
            </p>
          )}

          {linkErr && (
            <div className="px-4 py-2.5 rounded-xl bg-red-50 text-red-700 text-xs">{linkErr}</div>
          )}

          {linkNotice && (
            <div className="px-4 py-2.5 rounded-xl bg-emerald-50 text-emerald-800 text-xs">
              {linkNotice}
            </div>
          )}

          {/* Link Supabase Cloud Account for Mobile-Signed-In Owners */}
          {user.authMode === 'mobile' && onLinkCloud && (
            <div className="pt-1 space-y-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={linkingCloud || syncing}
                  onClick={() => {
                    setLinkErr('');
                    setLinkNotice('');
                    setLinkEmailOpen((prev) => !prev);
                  }}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] disabled:opacity-60 text-white text-xs font-bold cursor-pointer transition-colors"
                >
                  <Mail className="w-3.5 h-3.5" />
                  {t('settings.linkWithEmailBtn')}
                </button>
              </div>

              {linkEmailOpen && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setLinkErr('');
                    setLinkNotice('');
                    const clean = linkEmail.trim().toLowerCase();
                    if (!clean || !clean.includes('@')) {
                      setLinkErr(t('auth.errEmail'));
                      return;
                    }
                    if (linkPassword.length < 6) {
                      setLinkErr(t('auth.errPassword'));
                      return;
                    }
                    setLinkingCloud(true);
                    try {
                      const res = await onLinkCloud({
                        method: 'email',
                        email: clean,
                        password: linkPassword,
                        isSignUp: linkIsSignUp,
                      });
                      if (res && 'needsConfirmation' in res && res.needsConfirmation) {
                        setLinkNotice(t('auth.cloudConfirmNotice'));
                        setLinkIsSignUp(false);
                      } else {
                        setLinkPassword('');
                        setLinkEmailOpen(false);
                      }
                    } catch (err: any) {
                      setLinkErr(err?.message || 'Unable to link Supabase Cloud account.');
                    } finally {
                      setLinkingCloud(false);
                    }
                  }}
                  className="rounded-2xl bg-white border border-slate-200 p-4 space-y-3"
                >
                  <div className="flex items-center gap-1 p-1 rounded-full bg-slate-100 w-fit">
                    <button
                      type="button"
                      onClick={() => setLinkIsSignUp(false)}
                      className={`px-3 py-1 rounded-full text-xs font-bold cursor-pointer ${
                        !linkIsSignUp ? 'bg-[#1677FF] text-white' : 'text-slate-600'
                      }`}
                    >
                      {t('auth.cloudSignInTab')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setLinkIsSignUp(true)}
                      className={`px-3 py-1 rounded-full text-xs font-bold cursor-pointer ${
                        linkIsSignUp ? 'bg-[#1677FF] text-white' : 'text-slate-600'
                      }`}
                    >
                      {t('auth.cloudSignUpTab')}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="email"
                      required
                      value={linkEmail}
                      onChange={(e) => setLinkEmail(e.target.value)}
                      placeholder={t('auth.emailPlaceholder')}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-sm outline-none"
                    />
                    <input
                      type="password"
                      required
                      value={linkPassword}
                      onChange={(e) => setLinkPassword(e.target.value)}
                      placeholder={t('auth.passwordPlaceholder')}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-sm outline-none"
                    />
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={linkingCloud}
                      className="px-5 py-2 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
                    >
                      {linkingCloud
                        ? t('settings.linkingGoogle')
                        : isCloudLinked
                          ? t('settings.relinkGoogleBtn')
                          : t('settings.linkGoogleBtn')}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {/* Link / Update Backup Mobile & Password for Cloud-Signed-In Owners */}
          {user.authMode === 'supabase' && onSaveBackupLogin && (
            <form onSubmit={handleBackupLoginSubmit} className="pt-4 border-t border-slate-200/80 space-y-4">
              <div className="flex items-start gap-2">
                <KeyRound className="w-4 h-4 text-[#1677FF] shrink-0 mt-0.5" />
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    {t('settings.backupLoginTitle')}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                    {t('settings.backupLoginDesc')}
                  </p>
                </div>
              </div>

              {backupErr && (
                <div className="px-4 py-2.5 rounded-xl bg-red-50 text-red-700 text-xs">
                  {backupErr}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                    {t('auth.mobileNumber')}
                  </label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="tel"
                      value={backupMobile}
                      onChange={(e) => setBackupMobile(e.target.value)}
                      placeholder="01712345678"
                      className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-white border border-slate-200 focus:border-[#1677FF] text-sm font-mono outline-none"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                    {t('auth.password')}
                  </label>
                  <input
                    type="password"
                    value={backupPassword}
                    onChange={(e) => setBackupPassword(e.target.value)}
                    placeholder={t('auth.passwordPlaceholder')}
                    className="w-full px-4 py-2.5 rounded-xl bg-white border border-slate-200 focus:border-[#1677FF] text-sm outline-none"
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={backupSaving}
                  className="px-5 py-2.5 rounded-full bg-[#111216] hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                >
                  {backupSaving ? t('common.saving') : t('settings.backupLoginSave')}
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* Password Update */}
      {user.authMode === 'mobile' && onChangePassword && (
        <form
          onSubmit={handlePasswordSubmit}
          className="bg-[#F8F9FB] rounded-3xl border border-slate-200/80 p-6 space-y-4"
        >
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-slate-700" />
            <h2 className="text-base font-bold text-slate-900">{t('settings.changePassword')}</h2>
          </div>

          {pwError && (
            <div className="px-4 py-2.5 rounded-xl bg-red-50 text-red-700 text-xs">{pwError}</div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                {t('settings.currentPassword')}
              </label>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl bg-white border border-slate-200 focus:border-[#1677FF] text-sm outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                {t('settings.newPassword')}
              </label>
              <input
                type="password"
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder={t('auth.passwordPlaceholder')}
                className="w-full px-4 py-2.5 rounded-xl bg-white border border-slate-200 focus:border-[#1677FF] text-sm outline-none"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={pwSaving}
              className="px-5 py-2.5 rounded-full bg-[#111216] hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
            >
              {pwSaving ? t('common.updating') : t('settings.updatePassword')}
            </button>
          </div>
        </form>
      )}

      {isOwner && workspacePayload && onRestoreParsedBackup && onNotify && (
        <GoogleDriveBackupSection
          user={user}
          mobileToken={mobileToken}
          workspacePayload={workspacePayload}
          onRestoreParsedBackup={onRestoreParsedBackup}
          onNotify={onNotify}
        />
      )}

      {/* Data Storage & Backup */}
      <div className="bg-[#F8F9FB] rounded-3xl border border-slate-200/80 p-6 space-y-4">
        <div className="flex items-start gap-3">
          <div
            className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
              user.authMode === 'supabase'
                ? 'bg-emerald-50 text-emerald-600'
                : 'bg-amber-50 text-amber-600'
            }`}
          >
            {user.authMode === 'supabase' ? (
              <Cloud className="w-5 h-5" />
            ) : (
              <HardDrive className="w-5 h-5" />
            )}
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900">{t('settings.storageTitle')}</h2>
            <p className="text-xs font-semibold text-slate-700 mt-0.5">
              {user.authMode === 'supabase'
                ? t('settings.storageCloudLabel')
                : t('settings.storageLocalLabel')}
            </p>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">
              {user.authMode === 'supabase'
                ? t('settings.storageCloudDesc')
                : t('settings.storageLocalDesc')}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={onExportBackup}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-white border border-slate-200 hover:bg-slate-100 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-[#1677FF]" />
            {t('settings.exportBackup')}
          </button>

          {isManagerOrOwner && (
            <>
              <input
                ref={backupInputRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  setRestoring(true);
                  try {
                    await onRestoreBackup(file);
                  } finally {
                    setRestoring(false);
                  }
                }}
              />
              <button
                type="button"
                disabled={restoring}
                onClick={() => backupInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-[#111216] hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                {restoring ? t('settings.restoringBackup') : t('settings.restoreBackup')}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Quick 100 Bengali Demo Data Seed (Manager & Owner) */}
      {isManagerOrOwner && (
        <div className="bg-[#F8F9FB] rounded-3xl border border-slate-200/80 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-bold text-slate-900">{t('settings.sampleTitle')}</h2>
            <p className="text-xs text-slate-500 mt-0.5">{t('settings.sampleDesc')}</p>
          </div>
          <button
            type="button"
            disabled={seeding}
            onClick={async () => {
              setSeeding(true);
              try {
                await onSeedSampleData();
              } finally {
                setSeeding(false);
              }
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-60 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#1677FF]" />
            {seeding ? t('settings.loadingDemo') : t('invoices.loadSample')}
          </button>
        </div>
      )}

      {/* Server & Database Connection Guide (Owner-only) */}
      {isOwner && onOpenSetupGuide && (
        <div className="bg-[#F8F9FB] rounded-3xl border border-slate-200/80 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-2xl bg-slate-900 text-white flex items-center justify-center shrink-0">
              <Server className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">{t('setup.settingsCardTitle')}</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {user.authMode === 'supabase'
                  ? t('setup.settingsCardReadyDesc')
                  : t('setup.settingsCardLocalDesc')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenSetupGuide}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-white border border-slate-200 hover:bg-slate-100 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
          >
            <Server className="w-3.5 h-3.5 text-[#1677FF]" />
            {t('setup.openGuideBtn')}
          </button>
        </div>
      )}

      {/* Reset Specific Item Stock to 0 (Manager & Owner — safely tucked inside Settings) */}
      {isManagerOrOwner && onResetItemStockToZero && trackedItems.length > 0 && (
        <div className="bg-[#F8F9FB] rounded-3xl border border-slate-200/80 p-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
              <RotateCcw className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900">
                {t('settings.zeroStockTitle')}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                {t('settings.zeroStockDesc')}
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="flex-1 min-w-0">
              <PrettySelect
                value={selectedZeroItem?.id || ''}
                onChange={(val) => setSelectedZeroItemId(val)}
                ariaLabel={t('settings.zeroStockSelectLabel')}
                triggerClassName="w-full px-4 py-2.5 rounded-xl bg-white border border-slate-200 hover:border-slate-300 text-sm font-semibold text-slate-900 justify-between"
                options={trackedItems.map((it) => {
                  const qty = Math.round(Number(it.stockQty ?? 0) * 100) / 100;
                  return {
                    value: it.id,
                    label: it.name,
                    sublabel: `${qty} ${it.unitLabel || ''}`.trim(),
                  };
                })}
              />
            </div>
            <button
              type="button"
              disabled={
                !selectedZeroItem ||
                resettingStock ||
                Math.abs(Number(selectedZeroItem.stockQty ?? 0)) < 0.0001
              }
              onClick={() => {
                if (selectedZeroItem) {
                  setZeroConfirmStep(1);
                  setZeroConfirmItem(selectedZeroItem);
                }
              }}
              className="inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-full bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {t('inventory.zeroStockBtn')}
            </button>
          </div>
        </div>
      )}

      {/* Danger Zone: Reset All Workspace Data (Owner-only, 2-Step Confirmation) */}
      {isOwner && (
        <div className="bg-red-50/60 rounded-3xl border border-red-200/80 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-bold text-red-700">{t('settings.resetTitle')}</h2>
            <p className="text-xs text-red-700/80 mt-0.5">{t('settings.resetDesc')}</p>
          </div>
          <button
            type="button"
            disabled={resetting}
            onClick={() => setResetModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer whitespace-nowrap shrink-0 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            {t('settings.resetBtn')}
          </button>
        </div>
      )}

      {zeroConfirmItem &&
        onResetItemStockToZero &&
        typeof document !== 'undefined' &&
        createPortal(
          (() => {
            const curQty = Math.round(Number(zeroConfirmItem.stockQty ?? 0) * 100) / 100;
            const unitSuffix = zeroConfirmItem.unitLabel ? ` ${zeroConfirmItem.unitLabel}` : '';
            const curQtyDisplay = `${curQty}${unitSuffix}`;
            const closeZeroModal = () => {
              if (!resettingStock) {
                setZeroConfirmItem(null);
                setZeroConfirmStep(1);
              }
            };
            return (
              <div
                className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-4"
                onClick={closeZeroModal}
              >
                <div
                  role="dialog"
                  aria-modal="true"
                  onClick={(e) => e.stopPropagation()}
                  className="w-full max-w-md bg-white rounded-[28px] border border-slate-200/80 shadow-2xl p-6 space-y-4"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div
                      className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
                        zeroConfirmStep === 1
                          ? 'bg-amber-50 text-amber-600'
                          : 'bg-rose-100 text-rose-600'
                      }`}
                    >
                      <RotateCcw className="w-5 h-5" />
                    </div>
                    <span
                      className={`px-3 py-1 rounded-full text-[11px] font-bold ${
                        zeroConfirmStep === 1
                          ? 'bg-amber-50 text-amber-700'
                          : 'bg-rose-50 text-rose-700'
                      }`}
                    >
                      {zeroConfirmStep === 1 ? t('reset.step1Badge') : t('reset.step2Badge')}
                    </span>
                  </div>

                  {zeroConfirmStep === 1 ? (
                    <>
                      <div className="min-w-0">
                        <h3 className="text-lg font-bold text-slate-900">
                          {t('inventory.zeroStockConfirmTitle', { name: zeroConfirmItem.name })}
                        </h3>
                        <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
                          {t('inventory.zeroStockConfirm', { name: zeroConfirmItem.name })}
                        </p>
                      </div>
                      <div className="px-4 py-3 rounded-2xl bg-[#F4F5F7] flex items-center justify-between text-xs">
                        <span className="text-slate-600 font-semibold">
                          {t('inventory.zeroStockCurrentLabel')}
                        </span>
                        <span className="font-mono font-bold tabular-nums text-slate-900">
                          {curQtyDisplay} → 0{unitSuffix}
                        </span>
                      </div>
                      <div className="flex items-center justify-end gap-2.5 pt-2">
                        <button
                          type="button"
                          onClick={closeZeroModal}
                          className="px-4 py-2.5 rounded-full bg-[#F4F5F7] hover:bg-slate-200 text-slate-700 text-sm font-semibold cursor-pointer transition-colors"
                        >
                          {t('common.cancel')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setZeroConfirmStep(2)}
                          className="px-5 py-2.5 rounded-full bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold cursor-pointer transition-colors"
                        >
                          {t('inventory.zeroStockStep1Continue')}
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="min-w-0">
                        <h3 className="text-lg font-bold text-rose-700">
                          {t('inventory.zeroStockStep2Title')}
                        </h3>
                        <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
                          {t('inventory.zeroStockStep2Desc', {
                            name: zeroConfirmItem.name,
                            qty: curQtyDisplay,
                          })}
                        </p>
                      </div>
                      <div className="px-4 py-3 rounded-2xl bg-rose-50/70 border border-rose-200/80 flex items-center justify-between text-xs">
                        <span className="text-rose-700 font-semibold">{zeroConfirmItem.name}</span>
                        <span className="font-mono font-bold tabular-nums text-rose-700">
                          {curQtyDisplay} → 0{unitSuffix}
                        </span>
                      </div>
                      <div className="flex items-center justify-end gap-2.5 pt-2">
                        <button
                          type="button"
                          disabled={resettingStock}
                          onClick={() => setZeroConfirmStep(1)}
                          className="px-4 py-2.5 rounded-full bg-[#F4F5F7] hover:bg-slate-200 text-slate-700 text-sm font-semibold cursor-pointer disabled:opacity-50 transition-colors"
                        >
                          {t('reset.step2Back')}
                        </button>
                        <button
                          type="button"
                          disabled={resettingStock}
                          onClick={async () => {
                            const target = zeroConfirmItem;
                            setResettingStock(true);
                            try {
                              await onResetItemStockToZero(target);
                              setZeroConfirmItem(null);
                              setZeroConfirmStep(1);
                            } finally {
                              setResettingStock(false);
                            }
                          }}
                          className="px-5 py-2.5 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold cursor-pointer disabled:opacity-50 transition-colors"
                        >
                          {resettingStock ? t('common.saving') : t('inventory.zeroStockStep2Confirm')}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </div>
            );
          })(),
          document.body
        )}

      <ConfirmResetModal
        open={resetModalOpen}
        counts={dataCounts}
        loading={resetting}
        onCancel={() => setResetModalOpen(false)}
        onConfirm={async () => {
          setResetting(true);
          try {
            await onResetAllData();
            setResetModalOpen(false);
          } finally {
            setResetting(false);
          }
        }}
      />
    </div>
  );
}

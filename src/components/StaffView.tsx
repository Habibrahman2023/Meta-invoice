import React, { useEffect, useMemo, useState } from 'react';
import {
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  Pencil,
  Phone,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import { AuthMode, DataScope, StaffMember, StaffRole, StaffStatus } from '../types/invoice';
import { StaffInput } from '../lib/dataService';
import { PaginationBar } from './PaginationBar';
import { PrettySelect } from './PrettySelect';
import { useLanguage } from '../lib/i18n';

const PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const;

function toBengaliDigits(val: number): string {
  const digits = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
  return String(val).replace(/[0-9]/g, (d) => digits[Number(d)]);
}

export function StaffView({
  staff,
  onAdd,
  onEdit,
  onToggleStatus,
  onDelete,
}: {
  staff: StaffMember[];
  onAdd: () => void;
  onEdit: (member: StaffMember) => void;
  onToggleStatus: (member: StaffMember) => Promise<void>;
  onDelete: (member: StaffMember) => void;
}) {
  const { lang, t, stripedRows } = useLanguage();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(10);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return staff;
    return staff.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.email.toLowerCase().includes(q) ||
        s.mobileNumber.toLowerCase().includes(q) ||
        s.role.toLowerCase().includes(q)
    );
  }, [staff, search]);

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
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-baseline gap-2.5">
            <h1 className="text-2xl sm:text-[28px] font-bold text-slate-900 tracking-tight">
              {t('staff.title')}
            </h1>
            <span className="text-sm text-slate-500 tabular-nums">({staff.length})</span>
          </div>
          <p className="text-sm text-slate-500 mt-1">{t('staff.subtitle')}</p>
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
            {t('staff.addBtn')}
          </button>
        </div>
      </div>

      {/* Multi-login & Failover Info Card */}
      <div className="rounded-3xl bg-[#F4F7FC] border border-blue-100 px-5 py-4 flex items-start gap-3.5">
        <div className="w-9 h-9 rounded-2xl bg-[#1677FF] text-white flex items-center justify-center shrink-0 mt-0.5">
          <ShieldCheck className="w-4 h-4" />
        </div>
        <div className="min-w-0">
          <p className="text-sm font-bold text-slate-900">{t('staff.loginGuideTitle')}</p>
          <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
            {t('staff.loginGuideDesc')}
          </p>
        </div>
      </div>

      {paged.length === 0 ? (
        <div className="border border-slate-200/80 rounded-3xl py-14 px-6 text-center bg-[#FAFAFB]">
          <div className="w-12 h-12 rounded-2xl bg-blue-50 text-[#1677FF] flex items-center justify-center mx-auto mb-3.5">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <p className="text-base font-bold text-slate-900 mb-1">
            {search ? t('staff.emptySearch') : t('staff.emptyTitle')}
          </p>
          <p className="text-sm text-slate-500 max-w-md mx-auto mb-5">{t('staff.emptyDesc')}</p>
          <button
            type="button"
            onClick={onAdd}
            className="px-5 py-2.5 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] text-white text-sm font-semibold cursor-pointer"
          >
            {t('staff.addFirst')}
          </button>
        </div>
      ) : (
        <>
          <div className="w-full overflow-x-auto">
            <table className="w-full min-w-[600px] lg:min-w-0 border-collapse">
              <thead>
                <tr className="bg-[#F4F5F7] text-left text-[13px] font-bold text-slate-900">
                  <th className="py-3.5 pl-4 pr-3 rounded-l-full">{t('staff.colName')}</th>
                  <th className="py-3.5 px-3">{t('staff.colLogin')}</th>
                  <th className="py-3.5 px-3">{t('staff.colRole')}</th>
                  <th className="py-3.5 px-3">{t('staff.colStatus')}</th>
                  <th className="py-3.5 pl-3 pr-4 rounded-r-full text-right">
                    {t('common.actions')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100/90 text-sm">
                {paged.map((member, idx) => {
                  const isShaded = stripedRows && idx % 2 === 1;
                  const isActive = member.status === 'active';
                  return (
                    <tr
                      key={member.id}
                      className={`transition-colors ${
                        isShaded
                          ? 'bg-[#F4F7FC] hover:bg-[#EBF2FF]/80'
                          : 'bg-white hover:bg-slate-50/90'
                      }`}
                    >
                      <td className={`py-4 pl-4 pr-3 ${stripedRows ? 'rounded-l-2xl' : ''}`}>
                        <div className="flex items-center gap-3">
                          <div
                            className={`w-9 h-9 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
                              isActive
                                ? 'bg-[#1677FF]/12 text-[#1677FF]'
                                : 'bg-slate-200 text-slate-500'
                            }`}
                          >
                            {member.name.slice(0, 1).toUpperCase()}
                          </div>
                          <div>
                            <p className="font-semibold text-slate-900">{member.name}</p>
                            <p className="text-[11px] text-slate-400 mt-0.5">
                              {member.hasPassword
                                ? t('staff.hasPasswordBadge')
                                : t('staff.googleOnlyBadge')}
                            </p>
                          </div>
                        </div>
                      </td>

                      <td className="py-4 px-3">
                        <div className="space-y-1">
                          {member.email && (
                            <div className="flex items-center gap-1.5 text-xs text-slate-700 font-mono">
                              <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              <span className="truncate max-w-[220px]">{member.email}</span>
                            </div>
                          )}
                          {member.mobileNumber && (
                            <div className="flex items-center gap-1.5 text-xs text-slate-700 font-mono tabular-nums">
                              <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              <span>{member.mobileNumber}</span>
                            </div>
                          )}
                          {!member.email && !member.mobileNumber && (
                            <span className="text-slate-400">—</span>
                          )}
                        </div>
                      </td>

                      <td className="py-4 px-3">
                        <div className="flex flex-col items-start gap-1.5">
                          <span
                            className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-bold ${
                              member.role === 'manager'
                                ? 'bg-[#111216] text-white'
                                : 'bg-blue-50 text-[#1677FF]'
                            }`}
                          >
                            {member.role === 'manager'
                              ? t('staff.roleManager')
                              : t('staff.roleStaff')}
                          </span>
                          <span
                            className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                              member.dataScope === 'own'
                                ? 'bg-amber-50 text-amber-800 border border-amber-200/80'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {member.dataScope === 'own' ? t('staff.scopeOwn') : t('staff.scopeAll')}
                          </span>
                        </div>
                      </td>

                      <td className="py-4 px-3">
                        <button
                          type="button"
                          disabled={togglingId === member.id}
                          onClick={async () => {
                            setTogglingId(member.id);
                            try {
                              await onToggleStatus(member);
                            } finally {
                              setTogglingId(null);
                            }
                          }}
                          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold transition-colors cursor-pointer disabled:opacity-60 ${
                            isActive
                              ? 'bg-[#22C55E] hover:bg-[#16A34A] text-white'
                              : 'bg-slate-500 hover:bg-slate-600 text-white'
                          }`}
                        >
                          {isActive ? (
                            <UserCheck className="w-3.5 h-3.5" />
                          ) : (
                            <UserX className="w-3.5 h-3.5" />
                          )}
                          {isActive ? t('staff.statusActive') : t('staff.statusDisabled')}
                        </button>
                      </td>

                      <td className={`py-4 pl-3 pr-4 ${stripedRows ? 'rounded-r-2xl' : ''}`}>
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => onEdit(member)}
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
                            onClick={() => onDelete(member)}
                            aria-label={`Delete ${member.name}`}
                            className="w-8 h-8 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] text-white flex items-center justify-center cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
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
            total={filtered.length}
            onPageChange={setPage}
          />
        </>
      )}
    </div>
  );
}

export function StaffFormModal({
  open,
  editing,
  authMode,
  onClose,
  onSave,
}: {
  open: boolean;
  editing: StaffMember | null;
  authMode: AuthMode;
  onClose: () => void;
  onSave: (data: StaffInput, id?: string) => Promise<void>;
}) {
  const { t } = useLanguage();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [role, setRole] = useState<StaffRole>('staff');
  const [dataScope, setDataScope] = useState<DataScope>('all');
  const [status, setStatus] = useState<StaffStatus>('active');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setName(editing?.name || '');
    setEmail(editing?.email || '');
    setMobileNumber(editing?.mobileNumber || '');
    setPassword('');
    setShowPassword(false);
    setRole(editing?.role || 'staff');
    setDataScope(editing?.dataScope === 'own' ? 'own' : 'all');
    setStatus(editing?.status || 'active');
    setError('');
  }, [open, editing]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const cleanName = name.trim();
    const cleanEmail = email.trim().toLowerCase();
    const cleanMobile = mobileNumber.trim();

    if (cleanName.length < 2) {
      setError(t('auth.errName'));
      return;
    }

    if (authMode === 'supabase' && (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail))) {
      setError(t('staff.errEmailRequired'));
      return;
    }

    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError(t('auth.errEmail'));
      return;
    }

    if (!cleanEmail && !cleanMobile) {
      setError(t('staff.errContactRequired'));
      return;
    }

    if (cleanMobile && cleanMobile.replace(/[\s\-()]/g, '').length < 7) {
      setError(t('auth.errMobile'));
      return;
    }

    if (!editing && authMode === 'mobile' && cleanMobile && password.length < 6) {
      setError(t('staff.errPasswordRequired'));
      return;
    }

    if (password && password.length < 6) {
      setError(t('auth.errPassword'));
      return;
    }

    setSaving(true);
    try {
      await onSave(
        {
          name: cleanName,
          email: cleanEmail,
          mobileNumber: cleanMobile,
          password: password || undefined,
          role,
          dataScope,
          status,
        },
        editing?.id
      );
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Unable to save staff member.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-white rounded-[26px] shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between shrink-0">
          <h2 className="text-lg font-bold text-slate-900">
            {editing ? t('staff.modalEdit') : t('staff.modalAdd')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="w-8 h-8 rounded-full bg-[#F4F5F7] hover:bg-slate-200 flex items-center justify-center text-slate-600 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto">
          {error && (
            <div className="px-4 py-2.5 rounded-2xl bg-red-50 border border-red-200 text-xs text-red-700">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5">
              {t('staff.fieldName')}
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('staff.fieldNamePlaceholder')}
              className="w-full px-4 py-2.5 rounded-xl bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-sm outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                {authMode === 'supabase' ? t('staff.fieldEmailRequired') : t('staff.fieldEmail')}
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required={authMode === 'supabase'}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="staff@gmail.com"
                  className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-sm outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                {t('staff.fieldMobile')}
              </label>
              <div className="relative">
                <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="tel"
                  value={mobileNumber}
                  onChange={(e) => setMobileNumber(e.target.value)}
                  placeholder="01712345678"
                  className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-sm font-mono outline-none"
                />
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5">
              {t('staff.fieldPassword')}
            </label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={
                  editing ? t('staff.fieldPasswordEditHint') : t('auth.passwordPlaceholder')
                }
                autoComplete="new-password"
                className="w-full pl-10 pr-10 py-2.5 rounded-xl bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-sm outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                {t('staff.fieldRole')}
              </label>
              <PrettySelect
                value={role}
                onChange={(next) => setRole(next as StaffRole)}
                ariaLabel={t('staff.fieldRole')}
                showTriggerDot
                triggerClassName="w-full px-4 py-2.5 rounded-xl bg-[#F4F5F7] hover:bg-slate-200/70 border border-transparent focus:border-[#1677FF] text-sm text-slate-900"
                options={[
                  { value: 'staff', label: t('staff.roleStaff'), dotClass: 'bg-blue-400' },
                  { value: 'manager', label: t('staff.roleManager'), dotClass: 'bg-slate-800' },
                ]}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                {t('staff.fieldStatus')}
              </label>
              <PrettySelect
                value={status}
                onChange={(next) => setStatus(next as StaffStatus)}
                ariaLabel={t('staff.fieldStatus')}
                showTriggerDot
                triggerClassName="w-full px-4 py-2.5 rounded-xl bg-[#F4F5F7] hover:bg-slate-200/70 border border-transparent focus:border-[#1677FF] text-sm text-slate-900"
                options={[
                  { value: 'active', label: t('staff.statusActive'), dotClass: 'bg-emerald-500' },
                  { value: 'disabled', label: t('staff.statusDisabled'), dotClass: 'bg-slate-400' },
                ]}
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5">
              {t('staff.fieldScope')}
            </label>
            <PrettySelect
              value={dataScope}
              onChange={(next) => setDataScope(next as DataScope)}
              ariaLabel={t('staff.fieldScope')}
              showTriggerDot
              triggerClassName="w-full px-4 py-2.5 rounded-xl bg-[#F4F5F7] hover:bg-slate-200/70 border border-transparent focus:border-[#1677FF] text-sm text-slate-900"
              options={[
                { value: 'all', label: t('staff.scopeAll'), dotClass: 'bg-[#1677FF]' },
                { value: 'own', label: t('staff.scopeOwn'), dotClass: 'bg-amber-500' },
              ]}
            />
          </div>

          <div className="rounded-2xl bg-[#F8F9FB] border border-slate-200/80 px-4 py-3 text-xs text-slate-600 leading-relaxed space-y-1.5">
            <p>
              <span className="font-bold text-slate-800">
                {role === 'manager' ? t('staff.roleManager') : t('staff.roleStaff')}:{' '}
              </span>
              {role === 'manager' ? t('staff.roleManagerDesc') : t('staff.roleStaffDesc')}
            </p>
            <p>
              <span className="font-bold text-slate-800">
                {dataScope === 'own' ? t('staff.scopeOwn') : t('staff.scopeAll')}:{' '}
              </span>
              {dataScope === 'own' ? t('staff.scopeOwnDesc') : t('staff.scopeAllDesc')}
            </p>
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
              className="px-6 py-2.5 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
            >
              {saving ? t('common.saving') : editing ? t('staff.updateBtn') : t('staff.saveBtn')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

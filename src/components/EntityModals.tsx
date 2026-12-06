import React, { useEffect, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import {
  BusinessProfile,
  CatalogItem,
  ClientRecord,
  CurrencyCode,
  formatDisplayDate,
  formatMoney,
  InvoiceRecord,
} from '../types/invoice';
import { useLanguage } from '../lib/i18n';
import { WhatsAppIcon } from '../lib/shareUtils';

export function ClientFormModal({
  open,
  editing,
  onClose,
  onSave,
}: {
  open: boolean;
  editing: ClientRecord | null;
  onClose: () => void;
  onSave: (data: Omit<ClientRecord, 'id' | 'createdAt'>, id?: string) => Promise<void>;
}) {
  const { t } = useLanguage();
  const [name, setName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setName(editing?.name || '');
    setPhoneNumber(editing?.phoneNumber || '');
    setEmail(editing?.email || '');
    setAddress(editing?.address || '');
    setNotes(editing?.notes || '');
  }, [open, editing]);

  if (!open) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Client name is required.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave(
        {
          name: name.trim(),
          phoneNumber: phoneNumber.trim(),
          email: email.trim(),
          address: address.trim(),
          notes: notes.trim(),
        },
        editing?.id
      );
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to save client.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="bg-white w-full max-w-lg rounded-[28px] shadow-2xl border border-slate-200 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-lg font-bold text-slate-900">
            {editing ? t('clients.modalEdit') : t('clients.modalAdd')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full text-slate-400 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={submit} className="p-6 space-y-4">
          {error && (
            <div className="px-4 py-2.5 rounded-xl bg-red-50 text-red-700 text-xs">{error}</div>
          )}
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5">
              {t('clients.fieldName')}
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Bengal Apparel Ltd."
              className="w-full px-4 py-2.5 rounded-xl bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-sm outline-none"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                {t('clients.fieldPhone')}
              </label>
              <input
                type="tel"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                placeholder="01715667788"
                className="w-full px-4 py-2.5 rounded-xl bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-sm font-mono tabular-nums outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                {t('clients.fieldEmail')}
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="client@company.com"
                className="w-full px-4 py-2.5 rounded-xl bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-sm outline-none"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5">
              {t('clients.fieldAddress')}
            </label>
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full px-4 py-2.5 rounded-xl bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-sm outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5">
              {t('clients.fieldNotes')}
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-4 py-2.5 rounded-xl bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-sm outline-none resize-none"
            />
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
              {saving ? t('common.saving') : editing ? t('clients.updateBtn') : t('clients.saveBtn')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function ProfileFormModal({
  open,
  editing,
  onClose,
  onSave,
}: {
  open: boolean;
  editing: BusinessProfile | null;
  onClose: () => void;
  onSave: (data: Omit<BusinessProfile, 'id' | 'createdAt'>, id?: string) => Promise<void>;
}) {
  const { t } = useLanguage();
  const [name, setName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [taxId, setTaxId] = useState('');
  const [paymentNotes, setPaymentNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setName(editing?.name || '');
    setPhoneNumber(editing?.phoneNumber || '');
    setEmail(editing?.email || '');
    setAddress(editing?.address || '');
    setTaxId(editing?.taxId || '');
    setPaymentNotes(editing?.paymentNotes || '');
  }, [open, editing]);

  if (!open) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Business profile name is required.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave(
        {
          name: name.trim(),
          phoneNumber: phoneNumber.trim(),
          email: email.trim(),
          address: address.trim(),
          taxId: taxId.trim(),
          paymentNotes: paymentNotes.trim(),
        },
        editing?.id
      );
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to save profile.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="bg-white w-full max-w-lg rounded-[28px] shadow-2xl border border-slate-200 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-lg font-bold text-slate-900">
            {editing ? t('profiles.modalEdit') : t('profiles.modalAdd')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full text-slate-400 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={submit} className="p-6 space-y-4">
          {error && (
            <div className="px-4 py-2.5 rounded-xl bg-red-50 text-red-700 text-xs">{error}</div>
          )}
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5">
              {t('profiles.fieldName')}
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Dhaka Digital Studio"
              className="w-full px-4 py-2.5 rounded-xl bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-sm outline-none"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                {t('clients.fieldPhone')}
              </label>
              <input
                type="tel"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                placeholder="01711223344"
                className="w-full px-4 py-2.5 rounded-xl bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-sm font-mono tabular-nums outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                {t('clients.fieldEmail')}
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="billing@business.com"
                className="w-full px-4 py-2.5 rounded-xl bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-sm outline-none"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                {t('clients.fieldAddress')}
              </label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-sm outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                {t('profiles.fieldTaxId')}
              </label>
              <input
                type="text"
                value={taxId}
                onChange={(e) => setTaxId(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-sm font-mono outline-none"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5">
              {t('profiles.fieldPayment')}
            </label>
            <textarea
              rows={2}
              value={paymentNotes}
              onChange={(e) => setPaymentNotes(e.target.value)}
              className="w-full px-4 py-2.5 rounded-xl bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-sm outline-none resize-none"
            />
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
              {saving
                ? t('common.saving')
                : editing
                  ? t('profiles.updateBtn')
                  : t('profiles.saveBtn')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function ItemFormModal({
  open,
  editing,
  currency,
  onClose,
  onSave,
}: {
  open: boolean;
  editing: CatalogItem | null;
  currency: CurrencyCode;
  onClose: () => void;
  onSave: (data: Omit<CatalogItem, 'id' | 'createdAt'>, id?: string) => Promise<void>;
}) {
  const { t } = useLanguage();
  const [name, setName] = useState('');
  const [unitPrice, setUnitPrice] = useState('0');
  const [unitLabel, setUnitLabel] = useState('Unit');
  const [description, setDescription] = useState('');
  const [sku, setSku] = useState('');
  const [category, setCategory] = useState('');
  const [costPrice, setCostPrice] = useState('0');
  const [trackStock, setTrackStock] = useState(false);
  const [showInInvoice, setShowInInvoice] = useState(true);
  const [stockQty, setStockQty] = useState('0');
  const [lowStockAlert, setLowStockAlert] = useState('5');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setName(editing?.name || '');
    setUnitPrice(editing ? String(editing.unitPrice) : '');
    setUnitLabel(editing?.unitLabel || 'Service');
    setDescription(editing?.description || '');
    setSku(editing?.sku || '');
    setCategory(editing?.category || '');
    setCostPrice(editing?.costPrice !== undefined ? String(editing.costPrice) : '0');
    setTrackStock(Boolean(editing?.trackStock));
    setShowInInvoice(editing ? editing.showInInvoice !== false : true);
    setStockQty(editing?.stockQty !== undefined ? String(editing.stockQty) : '0');
    setLowStockAlert(editing?.lowStockAlert !== undefined ? String(editing.lowStockAlert) : '5');
  }, [open, editing]);

  if (!open) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Item name is required.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave(
        {
          name: name.trim(),
          unitPrice: Math.max(0, Number(unitPrice) || 0),
          unitLabel: unitLabel.trim() || 'Unit',
          description: description.trim(),
          sku: sku.trim(),
          category: category.trim(),
          costPrice: Math.max(0, Number(costPrice) || 0),
          trackStock,
          showInInvoice,
          stockQty: trackStock ? Number(stockQty) || 0 : 0,
          lowStockAlert: Math.max(0, Number(lowStockAlert) || 0),
        },
        editing?.id
      );
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to save item.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="bg-white w-full max-w-lg rounded-[28px] shadow-2xl border border-slate-200 overflow-hidden max-h-[92vh] flex flex-col">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
          <h2 className="text-lg font-bold text-slate-900">
            {editing ? t('items.modalEdit') : t('items.modalAdd')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full text-slate-400 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={submit} className="p-6 space-y-4 overflow-y-auto">
          {error && (
            <div className="px-4 py-2.5 rounded-xl bg-red-50 text-red-700 text-xs">{error}</div>
          )}
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5">
              {t('items.fieldName')}
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Website Design"
              className="w-full px-4 py-2.5 rounded-xl bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-sm outline-none"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                {t('items.fieldPrice', { currency })}
              </label>
              <input
                type="number"
                min="0"
                step="any"
                required
                value={unitPrice}
                onChange={(e) => setUnitPrice(e.target.value)}
                placeholder="15000"
                className="w-full px-4 py-2.5 rounded-xl bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-sm font-mono tabular-nums outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                {t('items.fieldCostPrice', { currency })}
              </label>
              <input
                type="number"
                min="0"
                step="any"
                value={costPrice}
                onChange={(e) => setCostPrice(e.target.value)}
                placeholder="0"
                className="w-full px-4 py-2.5 rounded-xl bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-sm font-mono tabular-nums outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                {t('items.fieldUnit')}
              </label>
              <input
                type="text"
                value={unitLabel}
                onChange={(e) => setUnitLabel(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-sm outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                {t('items.fieldSku')}
              </label>
              <input
                type="text"
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                placeholder="SKU-101"
                className="w-full px-4 py-2.5 rounded-xl bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-sm font-mono outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                {t('items.fieldCategory')}
              </label>
              <input
                type="text"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="Hardware"
                className="w-full px-4 py-2.5 rounded-xl bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-sm outline-none"
              />
            </div>
          </div>

          <div className="rounded-2xl bg-[#F8F9FB] border border-slate-200/80 p-3.5 space-y-3">
            <label className="flex items-start justify-between gap-3 cursor-pointer">
              <div>
                <p className="text-xs font-bold text-slate-800">{t('items.fieldTrackStock')}</p>
                <p className="text-[11px] text-slate-500 mt-0.5">{t('items.fieldTrackStockHint')}</p>
              </div>
              <input
                type="checkbox"
                checked={trackStock}
                onChange={(e) => setTrackStock(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-[#1677FF] rounded cursor-pointer shrink-0"
              />
            </label>

            {trackStock && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    {t('items.fieldStockQty')}
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={stockQty}
                    onChange={(e) => setStockQty(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl bg-white border border-slate-200 focus:border-[#1677FF] text-sm font-mono tabular-nums outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    {t('items.fieldLowStockAlert')}
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={lowStockAlert}
                    onChange={(e) => setLowStockAlert(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl bg-white border border-slate-200 focus:border-[#1677FF] text-sm font-mono tabular-nums outline-none"
                  />
                </div>
              </div>
            )}

            <label className="flex items-start justify-between gap-3 cursor-pointer pt-2.5 border-t border-slate-200/70">
              <div>
                <p className="text-xs font-bold text-slate-800">{t('items.fieldShowInInvoice')}</p>
                <p className="text-[11px] text-slate-500 mt-0.5">{t('items.fieldShowInInvoiceHint')}</p>
              </div>
              <input
                type="checkbox"
                checked={showInInvoice}
                onChange={(e) => setShowInInvoice(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-[#1677FF] rounded cursor-pointer shrink-0"
              />
            </label>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5">
              {t('items.fieldDesc')}
            </label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-4 py-2.5 rounded-xl bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-sm outline-none resize-none"
            />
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
              {saving ? t('common.saving') : editing ? t('items.updateBtn') : t('items.saveBtn')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function EntityDetailModal({
  title,
  fields,
  relatedInvoices,
  whatsappUrl,
  onSelectInvoice,
  onClose,
}: {
  title: string;
  fields: { label: string; value: string; mono?: boolean }[];
  relatedInvoices?: InvoiceRecord[];
  whatsappUrl?: string;
  onSelectInvoice?: (inv: InvoiceRecord) => void;
  onClose: () => void;
}) {
  const { t } = useLanguage();
  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="bg-white w-full max-w-lg rounded-[28px] shadow-2xl border border-slate-200 overflow-hidden max-h-[88vh] flex flex-col">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-lg font-bold text-slate-900 truncate pr-4">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full text-slate-400 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5">
          <dl className="divide-y divide-slate-100">
            {fields.map((f) => (
              <div key={f.label} className="py-3 flex flex-col sm:flex-row sm:justify-between gap-1">
                <dt className="text-xs font-semibold text-slate-500">{f.label}</dt>
                <dd
                  className={`text-sm text-slate-900 sm:text-right max-w-xs break-words ${
                    f.mono ? 'font-mono tabular-nums' : ''
                  }`}
                >
                  {f.value || '—'}
                </dd>
              </div>
            ))}
          </dl>

          {relatedInvoices && relatedInvoices.length > 0 && (
            <div className="pt-2 border-t border-slate-200">
              <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-3">
                {t('entity.linkedInvoices', { count: relatedInvoices.length })}
              </h3>
              <div className="space-y-2">
                {relatedInvoices.map((inv) => (
                  <button
                    key={inv.id}
                    type="button"
                    onClick={() => {
                      onClose();
                      onSelectInvoice?.(inv);
                    }}
                    className="w-full px-4 py-2.5 rounded-2xl bg-[#F4F5F7] hover:bg-slate-200/80 flex items-center justify-between text-left transition-colors cursor-pointer"
                  >
                    <div>
                      <p className="text-sm font-semibold text-slate-900 font-mono">
                        {inv.invoiceNumber}
                      </p>
                      <p className="text-xs text-slate-500">{formatDisplayDate(inv.issueDate)}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-sm font-bold text-slate-900 font-mono tabular-nums">
                        {formatMoney(inv.totalAmount, inv.currency)}
                      </p>
                      <p className="text-[11px] font-semibold text-slate-500">
                        {t(
                          inv.status === 'paid'
                            ? 'status.paid'
                            : inv.status === 'draft'
                              ? 'status.draft'
                              : 'status.unpaid'
                        )}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-slate-100 flex items-center justify-end gap-2.5 flex-wrap">
          {whatsappUrl && (
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#25D366] hover:bg-[#1EBE5D] text-white text-xs font-bold transition-colors"
            >
              <WhatsAppIcon className="w-3.5 h-3.5" />
              {t('whatsapp.chatClient')}
            </a>
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-full bg-[#111216] hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
          >
            {t('common.close')}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ConfirmDeleteModal({
  title,
  message,
  loading,
  onConfirm,
  onCancel,
}: {
  title: string;
  message: string;
  loading: boolean;
  onConfirm: () => Promise<void>;
  onCancel: () => void;
}) {
  const { t } = useLanguage();
  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="bg-white w-full max-w-md rounded-[28px] shadow-2xl border border-slate-200 p-6">
        <div className="w-11 h-11 rounded-2xl bg-red-50 text-red-600 flex items-center justify-center mb-4">
          <AlertTriangle className="w-5 h-5" />
        </div>
        <h3 className="text-lg font-bold text-slate-900 mb-1.5">{title}</h3>
        <p className="text-sm text-slate-600 mb-6">{message}</p>
        <div className="flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={loading}
            onClick={onCancel}
            className="px-5 py-2.5 rounded-full bg-[#F4F5F7] hover:bg-slate-200 text-slate-700 text-sm font-semibold cursor-pointer"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void onConfirm()}
            className="px-5 py-2.5 rounded-full bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
          >
            {loading ? t('common.deleting') : t('common.delete')}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ConfirmResetModal({
  open,
  counts,
  loading,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  counts: { invoices: number; clients: number; profiles: number; items: number };
  loading: boolean;
  onConfirm: () => Promise<void>;
  onCancel: () => void;
}) {
  const { t } = useLanguage();
  const [step, setStep] = useState<1 | 2>(1);
  const [acknowledged, setAcknowledged] = useState(false);

  useEffect(() => {
    if (open) {
      setStep(1);
      setAcknowledged(false);
    }
  }, [open]);

  if (!open) return null;

  const totalRecords = counts.invoices + counts.clients + counts.profiles + counts.items;

  return (
    <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="bg-white w-full max-w-md rounded-[28px] shadow-2xl border border-slate-200 p-6">
        <div className="flex items-center justify-between mb-4">
          <div
            className={`w-11 h-11 rounded-2xl flex items-center justify-center ${
              step === 1 ? 'bg-amber-50 text-amber-600' : 'bg-red-100 text-red-600'
            }`}
          >
            <AlertTriangle className="w-5 h-5" />
          </div>
          <span
            className={`px-3 py-1 rounded-full text-[11px] font-bold ${
              step === 1 ? 'bg-amber-50 text-amber-700' : 'bg-red-50 text-red-700'
            }`}
          >
            {step === 1 ? t('reset.step1Badge') : t('reset.step2Badge')}
          </span>
        </div>

        {step === 1 ? (
          <>
            <h3 className="text-lg font-bold text-slate-900 mb-1.5">{t('reset.step1Title')}</h3>
            <p className="text-sm text-slate-600 leading-relaxed mb-4">{t('reset.step1Desc')}</p>

            <div className="grid grid-cols-2 gap-2.5 mb-6">
              <div className="px-3.5 py-2.5 rounded-2xl bg-[#F4F5F7] flex items-center justify-between text-xs">
                <span className="text-slate-600 font-medium">{t('reset.summaryInvoices')}</span>
                <span className="font-mono font-bold text-slate-900 tabular-nums">
                  {counts.invoices}
                </span>
              </div>
              <div className="px-3.5 py-2.5 rounded-2xl bg-[#F4F5F7] flex items-center justify-between text-xs">
                <span className="text-slate-600 font-medium">{t('reset.summaryClients')}</span>
                <span className="font-mono font-bold text-slate-900 tabular-nums">
                  {counts.clients}
                </span>
              </div>
              <div className="px-3.5 py-2.5 rounded-2xl bg-[#F4F5F7] flex items-center justify-between text-xs">
                <span className="text-slate-600 font-medium">{t('reset.summaryProfiles')}</span>
                <span className="font-mono font-bold text-slate-900 tabular-nums">
                  {counts.profiles}
                </span>
              </div>
              <div className="px-3.5 py-2.5 rounded-2xl bg-[#F4F5F7] flex items-center justify-between text-xs">
                <span className="text-slate-600 font-medium">{t('reset.summaryItems')}</span>
                <span className="font-mono font-bold text-slate-900 tabular-nums">
                  {counts.items}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={onCancel}
                className="px-5 py-2.5 rounded-full bg-[#F4F5F7] hover:bg-slate-200 text-slate-700 text-sm font-semibold cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                onClick={() => setStep(2)}
                className="px-5 py-2.5 rounded-full bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold cursor-pointer"
              >
                {t('reset.step1Continue')}
              </button>
            </div>
          </>
        ) : (
          <>
            <h3 className="text-lg font-bold text-red-700 mb-1.5">{t('reset.step2Title')}</h3>
            <div className="px-4 py-3 rounded-2xl bg-red-50 border border-red-200/80 text-sm text-red-800 leading-relaxed mb-4">
              {t('reset.step2Desc', { total: totalRecords })}
            </div>

            <label className="flex items-start gap-2.5 p-3 rounded-2xl bg-[#F8F9FB] border border-slate-200 mb-6 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={acknowledged}
                onChange={(e) => setAcknowledged(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-red-600 cursor-pointer shrink-0"
              />
              <span className="text-xs font-semibold text-slate-800 leading-snug">
                {t('reset.step2Checkbox')}
              </span>
            </label>

            <div className="flex items-center justify-end gap-2.5 flex-wrap">
              <button
                type="button"
                disabled={loading}
                onClick={() => setStep(1)}
                className="px-4 py-2.5 rounded-full bg-[#F4F5F7] hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
              >
                {t('reset.step2Back')}
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={onCancel}
                className="px-4 py-2.5 rounded-full bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={loading || !acknowledged}
                onClick={() => void onConfirm()}
                className="px-5 py-2.5 rounded-full bg-red-600 hover:bg-red-700 disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-bold cursor-pointer"
              >
                {loading ? t('settings.resetting') : t('reset.step2Confirm')}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export type CurrencyCode = 'BDT' | 'USD' | 'EUR' | 'GBP';
export type TemplateId = 'classic' | 'modern' | 'executive';
export type InvoiceStatus = 'paid' | 'partial' | 'unpaid' | 'draft';
export type InvoicePaymentMethod = 'cash' | 'bkash' | 'nagad' | 'bank' | 'card' | 'other';
export type DocumentType = 'invoice' | 'estimate';
export type AuthMode = 'mobile' | 'supabase';
export type UserRole = 'owner' | 'manager' | 'staff';
export type StaffRole = 'manager' | 'staff';
export type StaffStatus = 'active' | 'disabled';
export type DataScope = 'all' | 'own';

export interface UserAccount {
  id: string;
  name: string;
  mobileNumber: string;
  email?: string;
  authMode: AuthMode;
  role: UserRole;
  dataScope?: DataScope;
  status?: StaffStatus;
  cloudLinked?: boolean;
  googleLinked?: boolean;
  workspaceOwnerId?: string;
  workspaceOwnerName?: string;
  defaultCurrency: CurrencyCode;
  defaultTemplate: TemplateId;
  invoicePrefix: string;
  defaultTaxRate: number;
  whatsappMessageTemplate?: string;
}

export interface StaffMember {
  id: string;
  name: string;
  email: string;
  mobileNumber: string;
  role: StaffRole;
  dataScope: DataScope;
  status: StaffStatus;
  staffUid?: string;
  hasPassword?: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface BusinessProfile {
  id: string;
  name: string;
  address: string;
  phoneNumber: string;
  email: string;
  taxId: string;
  paymentNotes: string;
  createdAt: string;
  updatedAt?: string;
}

export interface ClientRecord {
  id: string;
  name: string;
  address: string;
  phoneNumber: string;
  email: string;
  notes: string;
  portalToken?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface CatalogItem {
  id: string;
  name: string;
  description: string;
  unitPrice: number;
  unitLabel: string;
  sku?: string;
  category?: string;
  costPrice?: number;
  stockQty?: number;
  lowStockAlert?: number;
  trackStock?: boolean;
  showInInvoice?: boolean;
  createdAt: string;
  updatedAt?: string;
}

export type InventoryMovementType = 'purchase' | 'sale' | 'adjustment' | 'return';
export type InventoryReferenceType = 'manual' | 'invoice' | 'expense';

export interface InventoryMovementRecord {
  id: string;
  itemId: string;
  itemName: string;
  movementType: InventoryMovementType;
  quantityDelta: number;
  unitCost: number;
  totalCost: number;
  balanceAfter: number;
  referenceType: InventoryReferenceType;
  referenceId?: string;
  referenceLabel?: string;
  note: string;
  movementDate: string;
  createdByUserId?: string;
  createdByName?: string;
  createdAt: string;
}

export type AccountingEntryType = 'expense' | 'income' | 'capital' | 'drawing';

export interface AccountingEntryRecord {
  id: string;
  entryType: AccountingEntryType;
  category: string;
  title: string;
  amount: number;
  currency: CurrencyCode;
  paymentMethod: InvoicePaymentMethod;
  entryDate: string;
  reference: string;
  partyName: string;
  note: string;
  linkedItemId?: string;
  linkedMovementId?: string;
  createdByUserId?: string;
  createdByName?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface InvoiceLineItem {
  id?: string;
  itemId?: string | null;
  name: string;
  description: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface InvoicePaymentRecord {
  id: string;
  invoiceId: string;
  invoiceNumber?: string;
  receiptNumber: string;
  amount: number;
  paymentDate: string;
  method: InvoicePaymentMethod;
  reference: string;
  note: string;
  createdByUserId?: string;
  createdByName?: string;
  createdAt: string;
}

export interface InvoiceRecord {
  id: string;
  invoiceNumber: string;
  docType: DocumentType;
  clientId: string;
  clientName: string;
  profileId: string;
  profileName: string;
  issueDate: string;
  dueDate: string;
  currency: CurrencyCode;
  status: InvoiceStatus;
  templateId: TemplateId;
  subtotal: number;
  taxRate: number;
  taxAmount: number;
  discountAmount: number;
  totalAmount: number;
  paidAmount?: number;
  payments?: InvoicePaymentRecord[];
  notes: string;
  shareToken?: string;
  lineItems: InvoiceLineItem[];
  createdByUserId?: string;
  createdByEmail?: string;
  createdByName?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface PublicInvoicePayload {
  invoice: InvoiceRecord;
  profile: {
    name: string;
    address: string;
    phoneNumber: string;
    email: string;
    taxId: string;
    paymentNotes: string;
  } | null;
  client: {
    name: string;
    address: string;
    phoneNumber: string;
    email: string;
  } | null;
}

export interface OnlineMember {
  userId: string;
  name: string;
  role: UserRole;
}

export interface InvoiceFilters {
  status: 'all' | 'due' | InvoiceStatus;
  search: string;
  dateFrom: string;
  dateTo: string;
  timeFrom: string;
  timeTo: string;
  amount: string;
  clientId: string;
}

export interface DashboardSummary {
  overallAmount: number;
  overallCount: number;
  paidAmount: number;
  paidCount: number;
  unpaidAmount: number;
  unpaidCount: number;
  draftCount: number;
}

export const CURRENCY_META: Record<CurrencyCode, { symbol: string; label: string; locale: string }> = {
  BDT: { symbol: '৳', label: 'BDT (৳)', locale: 'en-BD' },
  USD: { symbol: '$', label: 'USD ($)', locale: 'en-US' },
  EUR: { symbol: '€', label: 'EUR (€)', locale: 'de-DE' },
  GBP: { symbol: '£', label: 'GBP (£)', locale: 'en-GB' },
};

export function formatMoney(amount: number, currency: CurrencyCode): string {
  const meta = CURRENCY_META[currency] || CURRENCY_META.BDT;
  const raw = Number.isFinite(amount) ? amount : 0;
  const safe = Math.abs(raw) < 0.000001 ? 0 : raw;
  const isNegative = safe < 0;
  const absVal = Math.abs(safe);
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: absVal % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(absVal);
  return `${isNegative ? '-' : ''}${meta.symbol}${formatted}`;
}

export function roundCurrency(amount: number): number {
  const safe = Number.isFinite(amount) ? amount : 0;
  return Math.round(safe * 100) / 100;
}

export function getInvoicePaidAmount(
  inv: Pick<InvoiceRecord, 'status' | 'totalAmount' | 'paidAmount' | 'payments'>
): number {
  const total = Math.max(0, roundCurrency(Number(inv.totalAmount) || 0));
  if (inv.status === 'draft') {
    if (typeof inv.paidAmount === 'number' && inv.paidAmount > 0) {
      return Math.min(total, roundCurrency(inv.paidAmount));
    }
    return 0;
  }
  if (typeof inv.paidAmount === 'number' && Number.isFinite(inv.paidAmount)) {
    if (inv.status === 'paid' && inv.paidAmount === 0 && (!inv.payments || inv.payments.length === 0)) {
      return total;
    }
    return Math.min(total, Math.max(0, roundCurrency(inv.paidAmount)));
  }
  if (Array.isArray(inv.payments) && inv.payments.length > 0) {
    const sum = inv.payments.reduce((acc, p) => acc + (Number(p.amount) || 0), 0);
    return Math.min(total, Math.max(0, roundCurrency(sum)));
  }
  return inv.status === 'paid' ? total : 0;
}

export function getInvoiceBalanceDue(
  inv: Pick<InvoiceRecord, 'status' | 'totalAmount' | 'paidAmount' | 'payments'>
): number {
  if (inv.status === 'draft') return 0;
  const total = Math.max(0, roundCurrency(Number(inv.totalAmount) || 0));
  const paid = getInvoicePaidAmount(inv);
  return Math.max(0, roundCurrency(total - paid));
}

export function getEffectiveInvoiceStatus(
  inv: Pick<InvoiceRecord, 'status' | 'totalAmount' | 'paidAmount' | 'payments'>
): InvoiceStatus {
  if (inv.status === 'draft') return 'draft';
  const total = Math.max(0, roundCurrency(Number(inv.totalAmount) || 0));
  const paid = getInvoicePaidAmount(inv);
  if (total <= 0) {
    return inv.status === 'paid' ? 'paid' : 'unpaid';
  }
  if (paid >= total) return 'paid';
  if (paid > 0) return 'partial';
  return 'unpaid';
}

export function formatDisplayDate(isoDate: string): string {
  if (!isoDate) return '—';
  const parsed = new Date(`${isoDate.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

export interface DriveBackupConfig {
  enabled: boolean;
  folderId: string;
  folderName: string;
  accountEmail: string;
  lastBackupDate: string;
  lastBackupAt: string;
}

export interface DailyBackupSnapshotMeta {
  id: string;
  backupDate: string;
  invoiceCount: number;
  clientCount: number;
  profileCount: number;
  itemCount: number;
  driveSyncedAt: string;
  createdAt: string;
}

export interface DriveBackupOverview {
  config: DriveBackupConfig;
  todayDate: string;
  snapshots: DailyBackupSnapshotMeta[];
}

export interface ClientPortalBusinessMatch {
  selectionToken: string;
  clientName: string;
  businessName: string;
  businessAddress: string;
  businessPhone: string;
}

export interface ClientPortalStatementPayload {
  client: ClientRecord;
  profiles: BusinessProfile[];
  invoices: InvoiceRecord[];
  defaultCurrency: CurrencyCode;
}

const INVENTORY_PURCHASE_CATEGORIES = new Set([
  'inventory purchase',
  'stock purchase',
  'ad dollar purchase',
  'dollar purchase',
  'পণ্য ক্রয়',
  'পণ্য ক্রয়',
  'ডলার ক্রয় (meta ads)',
  'ডলার ক্রয় (meta ads)',
]);

/**
 * Returns true if an expense entry represents an inventory / stock / ad-dollar purchase.
 * Such purchases are cash outflows (affecting Cash/Wallet balances), NOT P&L operating expenses,
 * because their cost is already deducted via COGS when the items are sold on invoices.
 */
export function isInventoryPurchaseAccountingEntry(entry: AccountingEntryRecord): boolean {
  if (!entry || entry.entryType !== 'expense') return false;
  if (entry.linkedMovementId && entry.linkedMovementId.trim()) return true;
  if (entry.linkedItemId && entry.linkedItemId.trim()) return true;
  const cat = (entry.category || '').trim().toLowerCase();
  if (cat && INVENTORY_PURCHASE_CATEGORIES.has(cat)) return true;
  const title = (entry.title || '').trim().toLowerCase();
  if (title.startsWith('stock purchase:') || title.startsWith('binance usdt purchase:')) {
    return true;
  }
  return false;
}


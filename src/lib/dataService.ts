import {
  getSupabaseAccessToken,
  handleSupabaseError,
  OperationType,
  supabase,
} from './supabase';
import {
  AccountingEntryRecord,
  AccountingEntryType,
  BusinessProfile,
  CatalogItem,
  ClientPortalBusinessMatch,
  ClientPortalStatementPayload,
  ClientRecord,
  CurrencyCode,
  DailyBackupSnapshotMeta,
  DataScope,
  DocumentType,
  DriveBackupConfig,
  DriveBackupOverview,
  InventoryMovementRecord,
  InventoryMovementType,
  InventoryReferenceType,
  InvoiceLineItem,
  InvoicePaymentMethod,
  InvoicePaymentRecord,
  InvoiceRecord,
  InvoiceStatus,
  PublicInvoicePayload,
  StaffMember,
  StaffRole,
  StaffStatus,
  TemplateId,
  UserAccount,
  UserRole,
} from '../types/invoice';
import { generateClientShareToken } from './shareUtils';

function createClientSideId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

function generateClientReceiptNumber(): string {
  const d = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, '0');
  return `REC-${d}-${rand}`;
}

function roundMoney(val: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

const VALID_INVOICE_PAYMENT_METHODS = new Set<InvoicePaymentMethod>([
  'cash',
  'bkash',
  'nagad',
  'bank',
  'card',
  'other',
]);

function mapSupabasePaymentRow(row: any): InvoicePaymentRecord {
  const method = VALID_INVOICE_PAYMENT_METHODS.has(row?.method) ? row.method : 'cash';
  return {
    id: row.id,
    invoiceId: row.invoice_id,
    receiptNumber: row.receipt_number || '',
    amount: Number(row.amount || 0),
    paymentDate: row.payment_date || '',
    method,
    reference: row.reference || '',
    note: row.note || '',
    createdByUserId: row.created_by_uid || '',
    createdByName: row.created_by_name || '',
    createdAt: row.created_at || new Date().toISOString(),
  };
}

const VALID_MOVEMENT_TYPES = new Set<InventoryMovementType>([
  'purchase',
  'sale',
  'adjustment',
  'return',
]);
const VALID_REFERENCE_TYPES = new Set<InventoryReferenceType>(['manual', 'invoice', 'expense']);
const VALID_ACCOUNTING_ENTRY_TYPES = new Set<AccountingEntryType>([
  'expense',
  'income',
  'capital',
  'drawing',
]);

type InvoiceStockSyncReason = 'create' | 'edit' | 'draft' | 'estimate' | 'deleted' | 'sync';

function roundStockQty(val: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 1000) / 1000;
}

function buildOrphanReversalMovementId(invoiceId: string, itemId: string): string {
  const input = `${invoiceId}:${itemId}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
  }
  return `mov_orev_${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

function mapSupabaseMovementRow(row: any): InventoryMovementRecord {
  const movementType = VALID_MOVEMENT_TYPES.has(row?.movement_type)
    ? (row.movement_type as InventoryMovementType)
    : 'adjustment';
  const referenceType = VALID_REFERENCE_TYPES.has(row?.reference_type)
    ? (row.reference_type as InventoryReferenceType)
    : 'manual';
  const qtyDelta = Number(row.quantity_delta || 0);
  const unitCost = Number(row.unit_cost || 0);
  const totalCost =
    row.total_cost !== undefined && row.total_cost !== null
      ? Number(row.total_cost)
      : roundMoney(Math.abs(qtyDelta) * unitCost);
  return {
    id: row.id,
    itemId: row.item_id || '',
    itemName: row.item_name || '',
    movementType,
    quantityDelta: qtyDelta,
    unitCost,
    totalCost,
    balanceAfter: Number(row.balance_after || 0),
    referenceType,
    referenceId: row.reference_id || '',
    referenceLabel: row.reference_label || '',
    note: row.note || '',
    movementDate: row.movement_date || '',
    createdByUserId: row.created_by_uid || '',
    createdByName: row.created_by_name || '',
    createdAt: row.created_at || new Date().toISOString(),
  };
}

function mapSupabaseAccountingRow(row: any): AccountingEntryRecord {
  const entryType = VALID_ACCOUNTING_ENTRY_TYPES.has(row?.entry_type)
    ? (row.entry_type as AccountingEntryType)
    : 'expense';
  const paymentMethod = VALID_INVOICE_PAYMENT_METHODS.has(row?.payment_method)
    ? (row.payment_method as InvoicePaymentMethod)
    : 'cash';
  const currency = (['BDT', 'USD', 'EUR', 'GBP'].includes(row?.currency)
    ? row.currency
    : 'BDT') as CurrencyCode;
  return {
    id: row.id,
    entryType,
    category: row.category || '',
    title: row.title || '',
    amount: Number(row.amount || 0),
    currency,
    paymentMethod,
    entryDate: row.entry_date || '',
    reference: row.reference || '',
    partyName: row.party_name || '',
    note: row.note || '',
    linkedItemId: row.linked_item_id || undefined,
    linkedMovementId: row.linked_movement_id || undefined,
    createdByUserId: row.created_by_uid || '',
    createdByName: row.created_by_name || '',
    createdAt: row.created_at || new Date().toISOString(),
    updatedAt: row.updated_at || row.created_at || new Date().toISOString(),
  };
}

function clampString(val: unknown, maxLen: number): string {
  return typeof val === 'string' ? val.trim().slice(0, maxLen) : '';
}

function clampNumber(val: unknown, min = 0, max = 1_000_000_000): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

function parseIsoMs(val?: string): number {
  if (!val) return 0;
  const normalized = val.includes('T') ? val : `${val.replace(' ', 'T')}Z`;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : 0;
}

export interface InvoicePaymentInput {
  amount: number;
  paymentDate: string;
  method: InvoicePaymentMethod;
  reference?: string;
  note?: string;
}

export interface BulkClientPaymentInput extends InvoicePaymentInput {
  currency?: CurrencyCode;
}

export interface BulkClientPaymentResult {
  receiptNumber: string;
  totalAmount: number;
  invoices: InvoiceRecord[];
  payments: InvoicePaymentRecord[];
}

export interface InvoiceInput {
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
  taxRate: number;
  discountAmount: number;
  notes: string;
  lineItems: InvoiceLineItem[];
  paidAmount?: number;
  initialPayment?: InvoicePaymentInput;
}

export interface StaffInput {
  name: string;
  email: string;
  mobileNumber: string;
  password?: string;
  role: StaffRole;
  dataScope?: DataScope;
  status: StaffStatus;
}

export interface InventoryAdjustmentInput {
  itemId: string;
  movementType: InventoryMovementType;
  quantity?: number;
  quantityDelta?: number;
  direction?: 'in' | 'out';
  unitCost?: number;
  movementDate?: string;
  referenceLabel?: string;
  note?: string;
  recordExpense?: boolean;
  expenseAmount?: number;
  expenseTitle?: string;
  expenseCategory?: string;
  paymentMethod?: InvoicePaymentMethod;
  partyName?: string;
  currency?: CurrencyCode;
}

export interface InventoryTransferInput {
  sourceItemId: string;
  targetItemId: string;
  transferQuantity: number;
  netReceivedQuantity?: number;
  movementDate?: string;
  referenceLabel?: string;
  note?: string;
  sourceUnitCost?: number;
}

export interface AccountingEntryInput {
  entryType: AccountingEntryType;
  category: string;
  title: string;
  amount: number;
  currency: CurrencyCode;
  paymentMethod: InvoicePaymentMethod;
  entryDate: string;
  reference?: string;
  partyName?: string;
  note?: string;
  linkedItemId?: string;
  linkedMovementId?: string;
}

export type SyncEntityType =
  | 'profile'
  | 'client'
  | 'item'
  | 'invoice'
  | 'staff'
  | 'inventory_movement'
  | 'accounting_entry';

export interface SyncDeletedEntry {
  entityType: SyncEntityType;
  entityId: string;
  deletedAt: string;
}

export interface SyncWorkspaceResponse {
  ok: boolean;
  linked: boolean;
  pushedToServer: number;
  profiles: BusinessProfile[];
  clients: ClientRecord[];
  items: CatalogItem[];
  invoices: InvoiceRecord[];
  staff: StaffMember[];
  inventoryMovements?: InventoryMovementRecord[];
  accountingEntries?: AccountingEntryRecord[];
  serverDeleted: SyncDeletedEntry[];
  error?: string;
}

export interface TwoWaySyncOutcome {
  ok: boolean;
  linked: boolean;
  pushedToServer: number;
  pulledToCloud: number;
  deletedFromCloud: number;
  error?: string;
}

export interface WorkspaceBackupPayload {
  version: number;
  backupDate?: string;
  exportedAt: string;
  profiles: BusinessProfile[];
  clients: ClientRecord[];
  items: CatalogItem[];
  invoices: InvoiceRecord[];
  inventoryMovements?: InventoryMovementRecord[];
  accountingEntries?: AccountingEntryRecord[];
}

export type SessionRestoreResult =
  | { status: 'ok'; user: UserAccount }
  | { status: 'unauthenticated' }
  | { status: 'offline' };

export async function restoreMobileSessionDetailed(): Promise<SessionRestoreResult> {
  try {
    const res = await fetch('/api/auth/me', {
      method: 'GET',
      credentials: 'include',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
    });
    if (res.status === 401 || res.status === 403) {
      return { status: 'unauthenticated' };
    }
    if (!res.ok) {
      return res.status >= 500 ? { status: 'offline' } : { status: 'unauthenticated' };
    }
    const data = await res.json().catch(() => ({}));
    if (!data?.user) return { status: 'unauthenticated' };
    const parsedUser = data.user as UserAccount;
    return {
      status: 'ok',
      user: {
        ...parsedUser,
        role: parsedUser.role || 'owner',
      },
    };
  } catch {
    return { status: 'offline' };
  }
}

export async function restoreMobileSession(): Promise<UserAccount | null> {
  const res = await restoreMobileSessionDetailed();
  return res.status === 'ok' ? res.user : null;
}

export async function fetchRegistrationStatus(): Promise<{ ownerExists: boolean }> {
  try {
    const res = await fetch('/api/auth/registration-status', {
      method: 'GET',
      cache: 'no-store',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
    });
    if (!res.ok) return { ownerExists: false };
    const data = await res.json().catch(() => ({}));
    return { ownerExists: Boolean(data?.ownerExists) };
  } catch {
    return { ownerExists: false };
  }
}

export async function tryCloudServerSession(
  accessToken: string
): Promise<{
  matched: boolean;
  token?: string;
  user?: UserAccount;
  disabledError?: string;
  ownerAlreadyExists?: boolean;
}> {
  try {
    const res = await fetch('/api/auth/cloud-session', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({ accessToken }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 403) {
      return {
        matched: false,
        disabledError: data?.error || 'Account disabled.',
        ownerAlreadyExists: data?.code === 'OWNER_ALREADY_EXISTS',
      };
    }
    if (!res.ok || !data?.matched) {
      return { matched: false };
    }
    const parsedUser = data.user as UserAccount;
    return {
      matched: true,
      token: data.token,
      user: { ...parsedUser, role: parsedUser.role || 'owner' },
    };
  } catch {
    // Express server unreachable -> allow seamless Supabase Cloud failover
    return { matched: false };
  }
}

export async function syncCloudCredentialsToServer(
  accessToken: string,
  payload:
    | {
        action: 'owner_credentials';
        ownerName?: string;
        mobileNumber?: string;
        password?: string;
      }
    | {
        action: 'upsert_staff';
        ownerName?: string;
        staff: StaffInput & { id: string };
      }
    | {
        action: 'delete_staff';
        staffId: string;
      }
): Promise<{ ok: boolean; error?: string; code?: string }> {
  try {
    const res = await fetch('/api/auth/cloud-sync-credentials', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({ accessToken, ...payload }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        error: data?.error || `Sync failed (${res.status})`,
        code: typeof data?.code === 'string' ? data.code : undefined,
      };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Server is currently unreachable.' };
  }
}

export async function syncWorkspaceWithServer(
  accessToken: string,
  payload: {
    roleHint: UserRole;
    ownerPrefs?: {
      name: string;
      defaultCurrency: CurrencyCode;
      defaultTemplate: TemplateId;
      invoicePrefix: string;
      defaultTaxRate: number;
    };
    profiles: BusinessProfile[];
    clients: ClientRecord[];
    items: CatalogItem[];
    invoices: InvoiceRecord[];
    staff?: StaffMember[];
    inventoryMovements?: InventoryMovementRecord[];
    accountingEntries?: AccountingEntryRecord[];
    deleted?: SyncDeletedEntry[];
  }
): Promise<SyncWorkspaceResponse> {
  try {
    const res = await fetch('/api/sync/workspace', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({ accessToken, ...payload }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        linked: false,
        pushedToServer: 0,
        profiles: [],
        clients: [],
        items: [],
        invoices: [],
        staff: [],
        inventoryMovements: [],
        accountingEntries: [],
        serverDeleted: [],
        error: data?.error || `Sync failed (${res.status})`,
      };
    }
    return {
      ok: true,
      linked: Boolean(data?.linked),
      pushedToServer: Number(data?.pushedToServer || 0),
      profiles: Array.isArray(data?.profiles) ? data.profiles : [],
      clients: Array.isArray(data?.clients) ? data.clients : [],
      items: Array.isArray(data?.items) ? data.items : [],
      invoices: Array.isArray(data?.invoices) ? data.invoices : [],
      staff: Array.isArray(data?.staff) ? data.staff : [],
      inventoryMovements: Array.isArray(data?.inventoryMovements) ? data.inventoryMovements : [],
      accountingEntries: Array.isArray(data?.accountingEntries) ? data.accountingEntries : [],
      serverDeleted: Array.isArray(data?.serverDeleted) ? data.serverDeleted : [],
    };
  } catch {
    return {
      ok: false,
      linked: false,
      pushedToServer: 0,
      profiles: [],
      clients: [],
      items: [],
      invoices: [],
      staff: [],
      inventoryMovements: [],
      accountingEntries: [],
      serverDeleted: [],
      error: 'Server is currently unreachable.',
    };
  }
}

export class ApiClient {
  private token: string | null;

  constructor(token: string | null) {
    this.token = token;
  }

  private async request<T>(url: string, options: RequestInit = {}): Promise<T> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      ...(options.headers as Record<string, string>),
    };
    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }
    const res = await fetch(url, { ...options, credentials: 'include', headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status})`) as Error & {
        code?: string;
        status?: number;
      };
      err.status = res.status;
      if (typeof data?.code === 'string') err.code = data.code;
      throw err;
    }
    return data as T;
  }

  async loadAll(): Promise<{
    profiles: BusinessProfile[];
    clients: ClientRecord[];
    items: CatalogItem[];
    invoices: InvoiceRecord[];
    inventoryMovements: InventoryMovementRecord[];
    accountingEntries: AccountingEntryRecord[];
  }> {
    const [p, c, i, inv, mov, acc] = await Promise.all([
      this.request<{ profiles: BusinessProfile[] }>('/api/profiles'),
      this.request<{ clients: ClientRecord[] }>('/api/clients'),
      this.request<{ items: CatalogItem[] }>('/api/items'),
      this.request<{ invoices: InvoiceRecord[] }>('/api/invoices'),
      this.request<{ movements: InventoryMovementRecord[] }>('/api/inventory/movements').catch(() => ({
        movements: [],
      })),
      this.request<{ entries: AccountingEntryRecord[] }>('/api/accounting/entries').catch(() => ({
        entries: [],
      })),
    ]);
    return {
      profiles: p.profiles,
      clients: c.clients,
      items: i.items,
      invoices: inv.invoices,
      inventoryMovements: mov.movements || [],
      accountingEntries: acc.entries || [],
    };
  }

  async loadWorkspaceInit(sinceDays?: number): Promise<{
    serverTime: string;
    hasOlderRecords: boolean;
    profiles: BusinessProfile[];
    clients: ClientRecord[];
    items: CatalogItem[];
    invoices: InvoiceRecord[];
    staff: StaffMember[];
    inventoryMovements: InventoryMovementRecord[];
    accountingEntries: AccountingEntryRecord[];
  }> {
    const query =
      typeof sinceDays === 'number' && sinceDays > 0
        ? `/api/workspace-init?sinceDays=${Math.round(sinceDays)}`
        : '/api/workspace-init';
    const res = await this.request<{
      serverTime?: string;
      hasOlderRecords?: boolean;
      profiles: BusinessProfile[];
      clients: ClientRecord[];
      items: CatalogItem[];
      invoices: InvoiceRecord[];
      staff: StaffMember[];
      inventoryMovements?: InventoryMovementRecord[];
      accountingEntries?: AccountingEntryRecord[];
    }>(query);
    return {
      serverTime: res.serverTime || new Date().toISOString(),
      hasOlderRecords: Boolean(res.hasOlderRecords),
      profiles: res.profiles || [],
      clients: res.clients || [],
      items: res.items || [],
      invoices: res.invoices || [],
      staff: res.staff || [],
      inventoryMovements: res.inventoryMovements || [],
      accountingEntries: res.accountingEntries || [],
    };
  }

  async loadWorkspaceDelta(since: string): Promise<{
    fullRefreshRequired: boolean;
    serverTime: string;
    profiles: BusinessProfile[];
    clients: ClientRecord[];
    items: CatalogItem[];
    invoices: InvoiceRecord[];
    inventoryMovements: InventoryMovementRecord[];
    accountingEntries: AccountingEntryRecord[];
    staff: StaffMember[];
    tombstones: Array<{ entityType: string; entityId: string; deletedAt: string }>;
  }> {
    const res = await this.request<{
      fullRefreshRequired?: boolean;
      serverTime?: string;
      profiles?: BusinessProfile[];
      clients?: ClientRecord[];
      items?: CatalogItem[];
      invoices?: InvoiceRecord[];
      inventoryMovements?: InventoryMovementRecord[];
      accountingEntries?: AccountingEntryRecord[];
      staff?: StaffMember[];
      tombstones?: Array<{ entityType: string; entityId: string; deletedAt: string }>;
    }>(`/api/workspace-delta?since=${encodeURIComponent(since)}`);
    return {
      fullRefreshRequired: Boolean(res.fullRefreshRequired),
      serverTime: res.serverTime || new Date().toISOString(),
      profiles: res.profiles || [],
      clients: res.clients || [],
      items: res.items || [],
      invoices: res.invoices || [],
      inventoryMovements: res.inventoryMovements || [],
      accountingEntries: res.accountingEntries || [],
      staff: res.staff || [],
      tombstones: res.tombstones || [],
    };
  }

  async saveProfile(input: Omit<BusinessProfile, 'id' | 'createdAt'>, id?: string) {
    if (id) {
      const res = await this.request<{ profile: BusinessProfile }>(`/api/profiles/${id}`, {
        method: 'PUT',
        body: JSON.stringify(input),
      });
      return res.profile;
    }
    const res = await this.request<{ profile: BusinessProfile }>('/api/profiles', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return res.profile;
  }

  async deleteProfile(id: string) {
    await this.request(`/api/profiles/${id}`, { method: 'DELETE' });
  }

  async saveClient(input: Omit<ClientRecord, 'id' | 'createdAt'>, id?: string) {
    if (id) {
      const res = await this.request<{ client: ClientRecord }>(`/api/clients/${id}`, {
        method: 'PUT',
        body: JSON.stringify(input),
      });
      return res.client;
    }
    const res = await this.request<{ client: ClientRecord }>('/api/clients', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return res.client;
  }

  async resetClientPortalToken(id: string): Promise<ClientRecord> {
    const res = await this.request<{ client: ClientRecord }>(
      `/api/clients/${encodeURIComponent(id)}/reset-portal-link`,
      { method: 'POST' }
    );
    return res.client;
  }

  async deleteClient(id: string) {
    await this.request(`/api/clients/${id}`, { method: 'DELETE' });
  }

  async saveItem(
    input: Omit<CatalogItem, 'id' | 'createdAt'>,
    id?: string,
    options?: { skipMovementLog?: boolean }
  ) {
    if (id) {
      const res = await this.request<{ item: CatalogItem }>(`/api/items/${id}`, {
        method: 'PUT',
        body: JSON.stringify(
          options?.skipMovementLog ? { ...input, skipMovementLog: true } : input
        ),
      });
      return res.item;
    }
    const res = await this.request<{ item: CatalogItem }>('/api/items', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return res.item;
  }

  async deleteItem(
    id: string
  ): Promise<{ ok: boolean; deletedMovementIds?: string[]; deletedAccountingIds?: string[] }> {
    return this.request<{
      ok: boolean;
      deletedMovementIds?: string[];
      deletedAccountingIds?: string[];
    }>(`/api/items/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  async listInventoryMovements(): Promise<InventoryMovementRecord[]> {
    const res = await this.request<{ movements: InventoryMovementRecord[] }>('/api/inventory/movements');
    return res.movements || [];
  }

  async adjustInventory(input: InventoryAdjustmentInput): Promise<{
    item: CatalogItem;
    movement: InventoryMovementRecord;
    accountingEntry: AccountingEntryRecord | null;
  }> {
    return this.request<{
      item: CatalogItem;
      movement: InventoryMovementRecord;
      accountingEntry: AccountingEntryRecord | null;
    }>('/api/inventory/adjust', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  async transferInventory(input: InventoryTransferInput): Promise<{
    sourceItem: CatalogItem;
    targetItem: CatalogItem;
    outMovement: InventoryMovementRecord;
    inMovement: InventoryMovementRecord;
  }> {
    return this.request<{
      sourceItem: CatalogItem;
      targetItem: CatalogItem;
      outMovement: InventoryMovementRecord;
      inMovement: InventoryMovementRecord;
    }>('/api/inventory/transfer', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  async deleteInventoryMovement(
    id: string
  ): Promise<{
    ok: boolean;
    item: CatalogItem | null;
    deletedIds?: string[];
    deletedAccountingIds?: string[];
  }> {
    return this.request<{
      ok: boolean;
      item: CatalogItem | null;
      deletedIds?: string[];
      deletedAccountingIds?: string[];
    }>(`/api/inventory/movements/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  async listAccountingEntries(): Promise<AccountingEntryRecord[]> {
    const res = await this.request<{ entries: AccountingEntryRecord[] }>('/api/accounting/entries');
    return res.entries || [];
  }

  async saveAccountingEntry(input: AccountingEntryInput, id?: string): Promise<AccountingEntryRecord> {
    if (id) {
      const res = await this.request<{ entry: AccountingEntryRecord }>(
        `/api/accounting/entries/${encodeURIComponent(id)}`,
        {
          method: 'PUT',
          body: JSON.stringify(input),
        }
      );
      return res.entry;
    }
    const res = await this.request<{ entry: AccountingEntryRecord }>('/api/accounting/entries', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return res.entry;
  }

  async deleteAccountingEntry(id: string) {
    await this.request(`/api/accounting/entries/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  async saveInvoice(input: InvoiceInput, id?: string) {
    if (id) {
      const res = await this.request<{ invoice: InvoiceRecord }>(`/api/invoices/${id}`, {
        method: 'PUT',
        body: JSON.stringify(input),
      });
      return res.invoice;
    }
    const res = await this.request<{ invoice: InvoiceRecord }>('/api/invoices', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return res.invoice;
  }

  async getPublicInvoice(token: string): Promise<PublicInvoicePayload> {
    const res = await fetch(`/api/public/invoices/${encodeURIComponent(token)}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    const text = await res.text();
    let data: any = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = {};
    }
    if (!res.ok) {
      throw new Error(data?.error || 'Invoice not found.');
    }
    return data as PublicInvoicePayload;
  }

  async lookupClientPortal(phone: string): Promise<{ matches: ClientPortalBusinessMatch[] }> {
    const res = await fetch('/api/public/client-portal/lookup', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({ phone }),
    });
    const text = await res.text();
    let data: any = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = {};
    }
    if (!res.ok) {
      throw new Error(data?.error || 'Unable to find client account.');
    }
    return {
      matches: Array.isArray(data?.matches) ? data.matches : [],
    };
  }

  async createClientPortalSession(
    selectionToken: string
  ): Promise<{ token: string; statement: ClientPortalStatementPayload }> {
    const res = await fetch('/api/public/client-portal/session', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({ selectionToken }),
    });
    const text = await res.text();
    let data: any = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = {};
    }
    if (!res.ok) {
      throw new Error(data?.error || 'Unable to open client statement.');
    }
    return data as { token: string; statement: ClientPortalStatementPayload };
  }

  async getClientPortalStatement(token: string): Promise<ClientPortalStatementPayload> {
    const res = await fetch('/api/public/client-portal/statement', {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
    });
    const text = await res.text();
    let data: any = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = {};
    }
    if (!res.ok) {
      throw new Error(data?.error || 'Client portal session expired.');
    }
    return data as ClientPortalStatementPayload;
  }

  async openDirectClientPortal(
    portalToken: string
  ): Promise<{ token: string; statement: ClientPortalStatementPayload }> {
    const res = await fetch(
      `/api/public/client-portal/direct/${encodeURIComponent(portalToken)}`,
      {
        method: 'GET',
        headers: {
          Accept: 'application/json',
        },
      }
    );
    const text = await res.text();
    let data: any = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = {};
    }
    if (!res.ok) {
      throw new Error(data?.error || 'This direct portal link is invalid or has been reset.');
    }
    return data as { token: string; statement: ClientPortalStatementPayload };
  }

  async updateInvoiceStatus(id: string, status: InvoiceStatus) {
    return this.request<{ ok: boolean; status: InvoiceStatus; invoice?: InvoiceRecord }>(
      `/api/invoices/${encodeURIComponent(id)}/status`,
      {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }
    );
  }

  async recordInvoicePayment(
    invoiceId: string,
    input: InvoicePaymentInput
  ): Promise<{ invoice: InvoiceRecord; payment: InvoicePaymentRecord }> {
    return this.request<{ invoice: InvoiceRecord; payment: InvoicePaymentRecord }>(
      `/api/invoices/${encodeURIComponent(invoiceId)}/payments`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
  }

  async recordBulkClientPayment(
    clientId: string,
    input: BulkClientPaymentInput
  ): Promise<BulkClientPaymentResult> {
    return this.request<BulkClientPaymentResult>(
      `/api/clients/${encodeURIComponent(clientId)}/payments/bulk`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
  }

  async deleteInvoicePayment(
    invoiceId: string,
    paymentId: string
  ): Promise<{ invoice: InvoiceRecord; updatedInvoices: InvoiceRecord[] }> {
    const res = await this.request<{ invoice: InvoiceRecord; updatedInvoices?: InvoiceRecord[] }>(
      `/api/invoices/${encodeURIComponent(invoiceId)}/payments/${encodeURIComponent(paymentId)}`,
      {
        method: 'DELETE',
      }
    );
    return {
      invoice: res.invoice,
      updatedInvoices:
        Array.isArray(res.updatedInvoices) && res.updatedInvoices.length > 0
          ? res.updatedInvoices
          : [res.invoice],
    };
  }

  async updateInvoiceTemplate(id: string, templateId: TemplateId) {
    await this.request(`/api/invoices/${id}/template`, {
      method: 'PATCH',
      body: JSON.stringify({ templateId }),
    });
  }

  async deleteInvoice(id: string) {
    await this.request(`/api/invoices/${id}`, { method: 'DELETE' });
  }

  async listStaff(): Promise<StaffMember[]> {
    const res = await this.request<{ staff: StaffMember[] }>('/api/staff');
    return res.staff;
  }

  async saveStaff(input: StaffInput, id?: string): Promise<StaffMember> {
    if (id) {
      const res = await this.request<{ staff: StaffMember }>(`/api/staff/${id}`, {
        method: 'PUT',
        body: JSON.stringify(input),
      });
      return res.staff;
    }
    const res = await this.request<{ staff: StaffMember }>('/api/staff', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return res.staff;
  }

  async deleteStaff(id: string) {
    await this.request(`/api/staff/${id}`, { method: 'DELETE' });
  }

  async updateSettings(input: {
    name: string;
    email?: string;
    mobileNumber?: string;
    defaultCurrency: CurrencyCode;
    defaultTemplate: TemplateId;
    invoicePrefix: string;
    defaultTaxRate: number;
    whatsappMessageTemplate?: string;
  }) {
    const res = await this.request<{ user: UserAccount }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(input),
    });
    return res.user;
  }

  async changePassword(currentPassword: string, newPassword: string) {
    await this.request('/api/auth/password', {
      method: 'PUT',
      body: JSON.stringify({ currentPassword, newPassword }),
    });
  }

  async seedSampleData() {
    await this.request('/api/sample-data', { method: 'POST' });
  }

  async resetAllData() {
    await this.request('/api/reset-data', { method: 'POST' });
  }

  async restoreBackup(payload: Partial<WorkspaceBackupPayload>) {
    return this.request<{
      ok: boolean;
      counts: { profiles: number; clients: number; items: number; invoices: number };
    }>('/api/backup/restore', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async linkCloudAccount(accessToken: string): Promise<UserAccount> {
    const res = await this.request<{ ok: boolean; user: UserAccount }>('/api/auth/link-cloud', {
      method: 'POST',
      body: JSON.stringify({ accessToken }),
    });
    return res.user;
  }

  async logout() {
    await this.request('/api/auth/logout', { method: 'POST' });
  }
}

export class SupabaseClient {
  private currentUserId: string | null = null;
  private currentEmail = '';
  private workspaceOwnerId: string | null = null;
  private userRole: UserRole = 'owner';
  private userDataScope: DataScope = 'all';
  private userDisplayName = '';
  private orphanReconcilePromise: Promise<{
    items: CatalogItem[];
    movements: InventoryMovementRecord[];
    reconciled: number;
  } | null> | null = null;

  private async getSessionUser() {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) {
      throw new Error('Not signed in to Supabase Cloud.');
    }
    this.currentUserId = data.user.id;
    this.currentEmail = (data.user.email || '').trim().toLowerCase();
    return data.user;
  }

  private get uid(): string {
    if (!this.currentUserId) {
      throw new Error('Not signed in to Supabase Cloud.');
    }
    return this.currentUserId;
  }

  private get targetOwnerId(): string {
    return this.workspaceOwnerId || this.uid;
  }

  resetWorkspaceContext() {
    this.currentUserId = null;
    this.currentEmail = '';
    this.workspaceOwnerId = null;
    this.userRole = 'owner';
    this.userDataScope = 'all';
    this.userDisplayName = '';
  }

  async ensureUserProfile(
    sessionUser?: { id: string; email?: string | null; user_metadata?: Record<string, any> } | null,
    opts?: { allowCreateOwner?: boolean }
  ): Promise<UserAccount> {
    let u: { id: string; email?: string | null; user_metadata?: Record<string, any> };
    if (sessionUser?.id) {
      this.currentUserId = sessionUser.id;
      this.currentEmail = (sessionUser.email || '').trim().toLowerCase();
      u = sessionUser;
    } else {
      u = await this.getSessionUser();
    }
    const normalizedEmail = (u.email || '').trim().toLowerCase();
    const metaName =
      typeof u.user_metadata?.full_name === 'string' && u.user_metadata.full_name.trim()
        ? u.user_metadata.full_name.trim()
        : typeof u.user_metadata?.name === 'string' && u.user_metadata.name.trim()
          ? u.user_metadata.name.trim()
          : '';

    // 1. Check if this verified email is an active Staff member in the Owner's workspace
    if (normalizedEmail) {
      const { data: staffRows, error: staffErr } = await supabase
        .from('staff_members')
        .select('*')
        .eq('email', normalizedEmail);

      if (!staffErr && Array.isArray(staffRows)) {
        const activeInvite = staffRows.find(
          (v: any) => v.status === 'active' && v.owner_id && v.owner_id !== u.id
        );

        if (activeInvite) {
          const staffRole: StaffRole = activeInvite.role === 'manager' ? 'manager' : 'staff';
          const staffDataScope: DataScope = activeInvite.data_scope === 'own' ? 'own' : 'all';

          if (activeInvite.staff_uid !== u.id) {
            await supabase
              .from('staff_members')
              .update({
                staff_uid: u.id,
                updated_at: new Date().toISOString(),
              })
              .eq('id', activeInvite.id);
          }

          await supabase.from('workspace_access').upsert({
            staff_uid: u.id,
            owner_id: activeInvite.owner_id,
            staff_id: activeInvite.id,
            email: normalizedEmail,
            role: staffRole,
            data_scope: staffDataScope,
            status: 'active',
            updated_at: new Date().toISOString(),
          });

          this.workspaceOwnerId = activeInvite.owner_id;
          this.userRole = staffRole;
          this.userDataScope = staffDataScope;
          this.userDisplayName = activeInvite.name || metaName || 'Staff Member';

          return {
            id: u.id,
            name: this.userDisplayName,
            mobileNumber: activeInvite.mobile_number || '',
            email: normalizedEmail,
            authMode: 'supabase',
            role: staffRole,
            dataScope: staffDataScope,
            status: 'active',
            cloudLinked: true,
            googleLinked: true,
            workspaceOwnerId: activeInvite.owner_id,
            workspaceOwnerName: activeInvite.owner_name || 'Workspace Owner',
            defaultCurrency: 'BDT',
            defaultTemplate: 'classic',
            invoicePrefix: 'INV-',
            defaultTaxRate: 0,
          };
        }
      }
    }

    // 2. Otherwise check existing Owner workspace profile
    this.workspaceOwnerId = u.id;
    this.userRole = 'owner';
    this.userDataScope = 'all';

    const { data: existing, error: fetchErr } = await supabase
      .from('workspace_users')
      .select('*')
      .eq('id', u.id)
      .maybeSingle();

    if (fetchErr) {
      handleSupabaseError(fetchErr, OperationType.GET, `workspace_users/${u.id}`);
    }

    if (existing) {
      this.userDisplayName = existing.name || metaName || normalizedEmail.split('@')[0] || 'Workspace Owner';
      return {
        id: u.id,
        name: this.userDisplayName,
        mobileNumber: existing.mobile_number || '',
        email: normalizedEmail || existing.email || undefined,
        authMode: 'supabase',
        role: 'owner',
        dataScope: 'all',
        status: 'active',
        cloudLinked: true,
        googleLinked: true,
        workspaceOwnerId: u.id,
        workspaceOwnerName: this.userDisplayName,
        defaultCurrency: (existing.default_currency || 'BDT') as CurrencyCode,
        defaultTemplate: (existing.default_template || 'classic') as TemplateId,
        invoicePrefix: existing.invoice_prefix || 'INV-',
        defaultTaxRate: Number(existing.default_tax_rate || 0),
        whatsappMessageTemplate:
          typeof existing.whatsapp_message_template === 'string'
            ? existing.whatsapp_message_template
            : '',
      };
    }

    // 3. Enforce single-owner lock before provisioning a brand-new Owner row
    if (!opts?.allowCreateOwner) {
      const [{ data: rpcOwnerExists, error: rpcErr }, serverStatus] = await Promise.all([
        supabase.rpc('has_workspace_owner'),
        fetchRegistrationStatus(),
      ]);
      if ((!rpcErr && rpcOwnerExists === true) || serverStatus.ownerExists) {
        this.resetWorkspaceContext();
        const lockErr = new Error(
          'An Admin/Owner account already exists for this system. New public registrations are disabled.'
        ) as Error & { code?: string };
        lockErr.code = 'OWNER_ALREADY_EXISTS';
        throw lockErr;
      }
    }

    const fallbackName =
      clampString(metaName || normalizedEmail.split('@')[0] || 'Workspace Owner', 120) ||
      'Workspace Owner';
    const { error: insertErr } = await supabase.from('workspace_users').insert({
      id: u.id,
      name: fallbackName,
      email: normalizedEmail,
      mobile_number: '',
      default_currency: 'BDT',
      default_template: 'classic',
      invoice_prefix: 'INV-',
      default_tax_rate: 0,
    });

    if (insertErr) {
      if (
        insertErr.code === '42501' ||
        /row-level security policy/i.test(String(insertErr.message || ''))
      ) {
        this.resetWorkspaceContext();
        const lockErr = new Error(
          'An Admin/Owner account already exists for this system. New public registrations are disabled.'
        ) as Error & { code?: string };
        lockErr.code = 'OWNER_ALREADY_EXISTS';
        throw lockErr;
      }
      handleSupabaseError(insertErr, OperationType.CREATE, `workspace_users/${u.id}`);
    }

    this.userDisplayName = fallbackName;
    return {
      id: u.id,
      name: fallbackName,
      mobileNumber: '',
      email: normalizedEmail || undefined,
      authMode: 'supabase',
      role: 'owner',
      dataScope: 'all',
      status: 'active',
      cloudLinked: true,
      googleLinked: true,
      workspaceOwnerId: u.id,
      workspaceOwnerName: fallbackName,
      defaultCurrency: 'BDT',
      defaultTemplate: 'classic',
      invoicePrefix: 'INV-',
      defaultTaxRate: 0,
    };
  }

  async listStaff(): Promise<StaffMember[]> {
    const uid = this.uid;
    if (this.userRole !== 'owner') return [];
    const { data, error } = await supabase
      .from('staff_members')
      .select('*')
      .eq('owner_id', uid)
      .order('created_at', { ascending: false });

    if (error) {
      handleSupabaseError(error, OperationType.LIST, 'staff_members');
    }

    return (data || []).map((v: any) => ({
      id: v.id,
      name: v.name || '',
      email: v.email || '',
      mobileNumber: v.mobile_number || '',
      role: (v.role === 'manager' ? 'manager' : 'staff') as StaffRole,
      dataScope: (v.data_scope === 'own' ? 'own' : 'all') as DataScope,
      status: (v.status === 'disabled' ? 'disabled' : 'active') as StaffStatus,
      staffUid: v.staff_uid || '',
      createdAt: v.created_at || new Date().toISOString(),
      updatedAt: v.updated_at || v.created_at || new Date().toISOString(),
    }));
  }

  async saveStaff(input: StaffInput, ownerName: string, id?: string): Promise<StaffMember> {
    const uid = this.uid;
    const staffId = id || createClientSideId('stf');
    const email = clampString(input.email, 160).toLowerCase();
    if (!email || !email.includes('@')) {
      throw new Error('A valid email address is required for Supabase Cloud Sync staff.');
    }

    const name = clampString(input.name, 120);
    const mobileNumber = clampString(input.mobileNumber, 30);
    const role: StaffRole = input.role === 'manager' ? 'manager' : 'staff';
    const dataScope: DataScope = input.dataScope === 'own' ? 'own' : 'all';
    const status: StaffStatus = input.status === 'disabled' ? 'disabled' : 'active';
    const safeOwnerName = clampString(ownerName || 'Workspace Owner', 120) || 'Workspace Owner';
    const nowIso = new Date().toISOString();

    if (id) {
      const { data: existingData, error: getErr } = await supabase
        .from('staff_members')
        .select('*')
        .eq('id', staffId)
        .maybeSingle();

      if (getErr) {
        handleSupabaseError(getErr, OperationType.GET, `staff_members/${staffId}`);
      }

      const prevEmail = (existingData?.email || '').toLowerCase();
      const prevStaffUid = existingData?.staff_uid || null;
      const emailChanged = prevEmail !== email;

      const { error: updErr } = await supabase
        .from('staff_members')
        .update({
          owner_name: safeOwnerName,
          name,
          email,
          mobile_number: mobileNumber,
          role,
          data_scope: dataScope,
          status,
          staff_uid: emailChanged ? null : prevStaffUid,
          updated_at: nowIso,
        })
        .eq('id', staffId);

      if (updErr) {
        handleSupabaseError(updErr, OperationType.UPDATE, `staff_members/${staffId}`);
      }

      if (prevStaffUid) {
        if (emailChanged) {
          await supabase.from('workspace_access').delete().eq('staff_uid', prevStaffUid);
        } else {
          await supabase
            .from('workspace_access')
            .update({
              role,
              data_scope: dataScope,
              status,
              email,
              updated_at: nowIso,
            })
            .eq('staff_uid', prevStaffUid);
        }
      }
    } else {
      const { error: insErr } = await supabase.from('staff_members').insert({
        id: staffId,
        owner_id: uid,
        owner_name: safeOwnerName,
        name,
        email,
        mobile_number: mobileNumber,
        role,
        data_scope: dataScope,
        status,
        staff_uid: null,
        created_at: nowIso,
        updated_at: nowIso,
      });

      if (insErr) {
        handleSupabaseError(insErr, OperationType.CREATE, `staff_members/${staffId}`);
      }
    }

    return {
      id: staffId,
      name,
      email,
      mobileNumber,
      role,
      dataScope,
      status,
      hasPassword: Boolean(input.password),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  }

  async deleteStaff(id: string) {
    const { data: existing } = await supabase
      .from('staff_members')
      .select('staff_uid')
      .eq('id', id)
      .maybeSingle();

    const { error } = await supabase.from('staff_members').delete().eq('id', id);
    if (error) {
      handleSupabaseError(error, OperationType.DELETE, `staff_members/${id}`);
    }

    if (existing?.staff_uid) {
      await supabase.from('workspace_access').delete().eq('staff_uid', existing.staff_uid);
    }
  }

  async loadAll(): Promise<{
    profiles: BusinessProfile[];
    clients: ClientRecord[];
    items: CatalogItem[];
    invoices: InvoiceRecord[];
    inventoryMovements: InventoryMovementRecord[];
    accountingEntries: AccountingEntryRecord[];
  }> {
    const ownerId = this.targetOwnerId;
    const isOwnScopeStaff = this.userRole !== 'owner' && this.userDataScope === 'own';
    const canManage = this.userRole === 'owner' || this.userRole === 'manager';

    let invoiceQuery = supabase
      .from('invoices')
      .select('*, invoice_line_items(*)')
      .eq('user_id', ownerId)
      .order('issue_date', { ascending: false })
      .order('created_at', { ascending: false });

    if (isOwnScopeStaff && this.currentEmail) {
      invoiceQuery = invoiceQuery.eq('created_by_email', this.currentEmail);
    }

    const [pRes, cRes, iRes, invRes, payRes, movRes, accRes] = await Promise.all([
      supabase.from('profiles').select('*').eq('user_id', ownerId).order('created_at', { ascending: false }),
      supabase.from('clients').select('*').eq('user_id', ownerId).order('created_at', { ascending: false }),
      supabase.from('items').select('*').eq('user_id', ownerId).order('created_at', { ascending: false }),
      invoiceQuery,
      supabase
        .from('invoice_payments')
        .select('*')
        .eq('user_id', ownerId)
        .order('payment_date', { ascending: false })
        .order('created_at', { ascending: false }),
      supabase
        .from('inventory_movements')
        .select('*')
        .eq('user_id', ownerId)
        .order('movement_date', { ascending: false })
        .order('created_at', { ascending: false }),
      canManage
        ? supabase
            .from('accounting_entries')
            .select('*')
            .eq('user_id', ownerId)
            .order('entry_date', { ascending: false })
            .order('created_at', { ascending: false })
        : Promise.resolve({ data: [], error: null }),
    ]);

    if (pRes.error) handleSupabaseError(pRes.error, OperationType.LIST, 'profiles');
    if (cRes.error) handleSupabaseError(cRes.error, OperationType.LIST, 'clients');
    if (iRes.error) handleSupabaseError(iRes.error, OperationType.LIST, 'items');
    if (invRes.error) handleSupabaseError(invRes.error, OperationType.LIST, 'invoices');

    const paymentsByInvoice = new Map<string, InvoicePaymentRecord[]>();
    if (!payRes.error && Array.isArray(payRes.data)) {
      for (const py of payRes.data) {
        const mapped = mapSupabasePaymentRow(py);
        const arr = paymentsByInvoice.get(mapped.invoiceId) || [];
        arr.push(mapped);
        paymentsByInvoice.set(mapped.invoiceId, arr);
      }
    }

    const profiles: BusinessProfile[] = (pRes.data || []).map((v: any) => ({
      id: v.id,
      name: v.name,
      address: v.address || '',
      phoneNumber: v.phone_number || '',
      email: v.email || '',
      taxId: v.tax_id || '',
      paymentNotes: v.payment_notes || '',
      createdAt: v.created_at || new Date().toISOString(),
      updatedAt: v.updated_at || v.created_at || new Date().toISOString(),
    }));

    const clients: ClientRecord[] = (cRes.data || []).map((v: any) => ({
      id: v.id,
      name: v.name,
      address: v.address || '',
      phoneNumber: v.phone_number || '',
      email: v.email || '',
      notes: v.notes || '',
      portalToken: v.portal_token || '',
      createdAt: v.created_at || new Date().toISOString(),
      updatedAt: v.updated_at || v.created_at || new Date().toISOString(),
    }));

    const items: CatalogItem[] = (iRes.data || []).map((v: any) => ({
      id: v.id,
      name: v.name,
      description: v.description || '',
      unitPrice: Number(v.unit_price || 0),
      unitLabel: v.unit_label || 'Unit',
      sku: v.sku || '',
      category: v.category || '',
      costPrice: Number(v.cost_price || 0),
      stockQty: Number(v.stock_qty || 0),
      lowStockAlert: Number(v.low_stock_alert ?? 5),
      trackStock: Boolean(v.track_stock),
      showInInvoice:
        v.show_in_invoice === undefined || v.show_in_invoice === null
          ? true
          : Boolean(v.show_in_invoice),
      createdAt: v.created_at || new Date().toISOString(),
      updatedAt: v.updated_at || v.created_at || new Date().toISOString(),
    }));

    const invoices: InvoiceRecord[] = (invRes.data || []).map((v: any) => {
      const rawLines = Array.isArray(v.invoice_line_items) ? v.invoice_line_items : [];
      const lineItems: InvoiceLineItem[] = rawLines
        .slice()
        .sort((a: any, b: any) => Number(a.sort_order || 0) - Number(b.sort_order || 0))
        .map((lv: any) => ({
          id: lv.id,
          itemId: lv.item_id || '',
          name: lv.name,
          description: lv.description || '',
          quantity: Number(lv.quantity || 1),
          unitPrice: Number(lv.unit_price || 0),
          lineTotal: Number(lv.line_total || 0),
        }));

      const totalAmount = Number(v.total_amount || 0);
      const payments = paymentsByInvoice.get(v.id) || [];
      const rawPaid = Number(v.paid_amount ?? (v.status === 'paid' ? totalAmount : 0));
      const paidAmount =
        v.status === 'paid' && rawPaid === 0 && payments.length === 0
          ? totalAmount
          : Math.min(totalAmount, Math.max(0, roundMoney(rawPaid)));

      return {
        id: v.id,
        invoiceNumber: v.invoice_number,
        docType: v.doc_type as DocumentType,
        clientId: v.client_id,
        clientName: v.client_name,
        profileId: v.profile_id,
        profileName: v.profile_name,
        issueDate: v.issue_date,
        dueDate: v.due_date,
        currency: v.currency as CurrencyCode,
        status: v.status as InvoiceStatus,
        templateId: v.template_id as TemplateId,
        subtotal: Number(v.subtotal || 0),
        taxRate: Number(v.tax_rate || 0),
        taxAmount: Number(v.tax_amount || 0),
        discountAmount: Number(v.discount_amount || 0),
        totalAmount,
        paidAmount,
        payments,
        notes: v.notes || '',
        shareToken: v.share_token || '',
        lineItems,
        createdByUserId: v.created_by_uid || '',
        createdByEmail: v.created_by_email || '',
        createdByName: v.created_by_name || '',
        createdAt: v.created_at || new Date().toISOString(),
        updatedAt: v.updated_at || v.created_at || new Date().toISOString(),
      };
    });

    const inventoryMovements: InventoryMovementRecord[] =
      !movRes.error && Array.isArray(movRes.data)
        ? movRes.data.map(mapSupabaseMovementRow)
        : [];
    const accountingEntries: AccountingEntryRecord[] =
      canManage && !accRes.error && Array.isArray(accRes.data)
        ? accRes.data.map(mapSupabaseAccountingRow)
        : [];

    let finalItems = items;
    let finalMovements = inventoryMovements;

    if (!isOwnScopeStaff && finalMovements.length > 0) {
      const reconciled = await this.reconcileOrphanedInvoiceMovements(
        invoices,
        finalMovements,
        finalItems
      ).catch(() => null);
      if (reconciled) {
        finalItems = reconciled.items;
        finalMovements = reconciled.movements;
      }
    }

    return {
      profiles,
      clients,
      items: finalItems,
      invoices,
      inventoryMovements: finalMovements,
      accountingEntries,
    };
  }

  async saveProfile(
    input: Omit<BusinessProfile, 'id' | 'createdAt'>,
    id?: string
  ): Promise<BusinessProfile> {
    const uid = this.targetOwnerId;
    const docId = id || createClientSideId('prf');
    const nowIso = new Date().toISOString();
    const clean = {
      name: clampString(input.name, 140),
      address: clampString(input.address, 400),
      phoneNumber: clampString(input.phoneNumber, 40),
      email: clampString(input.email, 160),
      taxId: clampString(input.taxId, 80),
      paymentNotes: clampString(input.paymentNotes, 600),
    };
    const dbPayload = {
      name: clean.name,
      address: clean.address,
      phone_number: clean.phoneNumber,
      email: clean.email,
      tax_id: clean.taxId,
      payment_notes: clean.paymentNotes,
      updated_at: nowIso,
    };

    const { error } = id
      ? await supabase.from('profiles').update(dbPayload).eq('id', docId)
      : await supabase.from('profiles').insert({
          id: docId,
          user_id: uid,
          ...dbPayload,
          created_at: nowIso,
        });

    if (error) {
      handleSupabaseError(error, id ? OperationType.UPDATE : OperationType.CREATE, `profiles/${docId}`);
    }
    return { id: docId, ...clean, createdAt: nowIso, updatedAt: nowIso };
  }

  async deleteProfile(id: string) {
    const { error } = await supabase.from('profiles').delete().eq('id', id);
    if (error) handleSupabaseError(error, OperationType.DELETE, `profiles/${id}`);
  }

  async saveClient(input: Omit<ClientRecord, 'id' | 'createdAt'>, id?: string): Promise<ClientRecord> {
    const uid = this.targetOwnerId;
    const docId = id || createClientSideId('cli');
    const nowIso = new Date().toISOString();
    const clean = {
      name: clampString(input.name, 140),
      address: clampString(input.address, 400),
      phoneNumber: clampString(input.phoneNumber, 40),
      email: clampString(input.email, 160),
      notes: clampString(input.notes, 600),
    };
    const dbPayload = {
      name: clean.name,
      address: clean.address,
      phone_number: clean.phoneNumber,
      email: clean.email,
      notes: clean.notes,
      updated_at: nowIso,
    };

    const newPortalToken = id ? undefined : generateClientShareToken();
    const { error } = id
      ? await supabase.from('clients').update(dbPayload).eq('id', docId)
      : await supabase.from('clients').insert({
          id: docId,
          user_id: uid,
          ...dbPayload,
          portal_token: newPortalToken,
          created_at: nowIso,
        });

    if (error) {
      handleSupabaseError(error, id ? OperationType.UPDATE : OperationType.CREATE, `clients/${docId}`);
    }
    return {
      id: docId,
      ...clean,
      ...(newPortalToken ? { portalToken: newPortalToken } : {}),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  }

  async resetClientPortalToken(id: string): Promise<ClientRecord> {
    const uid = this.targetOwnerId;
    const nowIso = new Date().toISOString();
    const nextToken = generateClientShareToken();
    const { data, error } = await supabase
      .from('clients')
      .update({ portal_token: nextToken, updated_at: nowIso })
      .eq('id', id)
      .eq('user_id', uid)
      .select('*')
      .single();
    if (error) handleSupabaseError(error, OperationType.UPDATE, `clients/${id}`);
    return {
      id: data.id,
      name: data.name,
      address: data.address || '',
      phoneNumber: data.phone_number || '',
      email: data.email || '',
      notes: data.notes || '',
      portalToken: data.portal_token || nextToken,
      createdAt: data.created_at || nowIso,
      updatedAt: data.updated_at || nowIso,
    };
  }

  async deleteClient(id: string) {
    const { error } = await supabase.from('clients').delete().eq('id', id);
    if (error) handleSupabaseError(error, OperationType.DELETE, `clients/${id}`);
  }

  async saveItem(
    input: Omit<CatalogItem, 'id' | 'createdAt'>,
    id?: string,
    options?: { skipMovementLog?: boolean }
  ): Promise<CatalogItem> {
    const uid = this.targetOwnerId;
    const actorUid = this.uid;
    const creatorName = clampString(this.userDisplayName || '', 120);
    const docId = id || createClientSideId('itm');
    const nowIso = new Date().toISOString();

    let prevStock = 0;
    let hadExisting = false;
    if (id) {
      const { data: ex } = await supabase
        .from('items')
        .select('stock_qty')
        .eq('id', docId)
        .maybeSingle();
      if (ex) {
        hadExisting = true;
        prevStock = Number(ex.stock_qty || 0);
      }
    }

    const clean = {
      name: clampString(input.name, 160),
      description: clampString(input.description, 500),
      unitPrice: clampNumber(input.unitPrice, 0, 1_000_000_000),
      unitLabel: clampString(input.unitLabel, 40) || 'Unit',
      sku: clampString(input.sku || '', 60),
      category: clampString(input.category || '', 80),
      costPrice: clampNumber(input.costPrice ?? 0, 0, 1_000_000_000),
      stockQty: clampNumber(input.stockQty ?? 0, -1_000_000, 1_000_000_000),
      lowStockAlert: clampNumber(input.lowStockAlert ?? 5, 0, 1_000_000),
      trackStock: Boolean(input.trackStock),
      showInInvoice: input.showInInvoice === false ? false : true,
    };
    const dbPayload = {
      name: clean.name,
      description: clean.description,
      unit_price: clean.unitPrice,
      unit_label: clean.unitLabel,
      sku: clean.sku,
      category: clean.category,
      cost_price: clean.costPrice,
      stock_qty: clean.stockQty,
      low_stock_alert: clean.lowStockAlert,
      track_stock: clean.trackStock,
      show_in_invoice: clean.showInInvoice,
      updated_at: nowIso,
    };

    let { error } = id && hadExisting
      ? await supabase.from('items').update(dbPayload).eq('id', docId)
      : await supabase.from('items').insert({
          id: docId,
          user_id: uid,
          ...dbPayload,
          created_at: nowIso,
        });

    if (error && String(error.message || '').includes('show_in_invoice')) {
      const { show_in_invoice: _omit, ...fallbackPayload } = dbPayload;
      ({ error } =
        id && hadExisting
          ? await supabase.from('items').update(fallbackPayload).eq('id', docId)
          : await supabase.from('items').insert({
              id: docId,
              user_id: uid,
              ...fallbackPayload,
              created_at: nowIso,
            }));
    }

    if (error) {
      handleSupabaseError(error, id ? OperationType.UPDATE : OperationType.CREATE, `items/${docId}`);
    }

    const stockDelta = hadExisting
      ? Math.round((clean.stockQty - prevStock) * 100) / 100
      : Math.round(clean.stockQty * 100) / 100;
    if (!options?.skipMovementLog && clean.trackStock && Math.abs(stockDelta) > 0.0001) {
      await supabase.from('inventory_movements').insert({
        id: createClientSideId('mov'),
        user_id: uid,
        item_id: docId,
        item_name: clean.name,
        movement_type: hadExisting ? 'adjustment' : 'purchase',
        quantity_delta: stockDelta,
        unit_cost: clean.costPrice,
        reference_type: 'manual',
        reference_id: '',
        reference_label: hadExisting ? 'Item Edit' : 'Opening Stock',
        note: hadExisting ? 'Stock updated via item edit' : 'Initial opening stock',
        movement_date: nowIso.slice(0, 10),
        created_by_uid: actorUid,
        created_by_name: creatorName,
        created_at: nowIso,
        updated_at: nowIso,
      });
    }

    return { id: docId, ...clean, createdAt: nowIso, updatedAt: nowIso };
  }

  async deleteItem(
    id: string
  ): Promise<{ ok: boolean; deletedMovementIds: string[]; deletedAccountingIds: string[] }> {
    const ownerId = this.targetOwnerId;

    const { data: movRows } = await supabase
      .from('inventory_movements')
      .select('id, reference_type, reference_id')
      .eq('item_id', id)
      .eq('user_id', ownerId);
    const deletedMovementIds = (movRows || []).map((r: any) => String(r.id));

    const accIdSet = new Set<string>();
    const { data: accByItem } = await supabase
      .from('accounting_entries')
      .select('id')
      .eq('linked_item_id', id)
      .eq('user_id', ownerId);
    for (const row of accByItem || []) accIdSet.add(String((row as any).id));

    for (const row of movRows || []) {
      if ((row as any).reference_type === 'expense' && (row as any).reference_id) {
        accIdSet.add(String((row as any).reference_id));
      }
    }

    if (deletedMovementIds.length > 0) {
      const { data: accByMov } = await supabase
        .from('accounting_entries')
        .select('id')
        .in('linked_movement_id', deletedMovementIds)
        .eq('user_id', ownerId);
      for (const row of accByMov || []) accIdSet.add(String((row as any).id));
    }

    const deletedAccountingIds = Array.from(accIdSet);
    if (deletedAccountingIds.length > 0) {
      await supabase
        .from('accounting_entries')
        .delete()
        .in('id', deletedAccountingIds)
        .eq('user_id', ownerId);
    }

    if (deletedMovementIds.length > 0) {
      await supabase
        .from('inventory_movements')
        .delete()
        .in('id', deletedMovementIds)
        .eq('user_id', ownerId);
    }

    const { error } = await supabase.from('items').delete().eq('id', id).eq('user_id', ownerId);
    if (error) handleSupabaseError(error, OperationType.DELETE, `items/${id}`);
    return { ok: true, deletedMovementIds, deletedAccountingIds };
  }

  async listInventoryMovements(): Promise<InventoryMovementRecord[]> {
    const ownerId = this.targetOwnerId;
    const { data, error } = await supabase
      .from('inventory_movements')
      .select('*')
      .eq('user_id', ownerId)
      .order('movement_date', { ascending: false })
      .order('created_at', { ascending: false });
    if (error) handleSupabaseError(error, OperationType.LIST, 'inventory_movements');
    return (data || []).map(mapSupabaseMovementRow);
  }

  async adjustInventory(input: InventoryAdjustmentInput): Promise<{
    item: CatalogItem;
    movement: InventoryMovementRecord;
    accountingEntry: AccountingEntryRecord | null;
  }> {
    const ownerId = this.targetOwnerId;
    const actorUid = this.uid;
    const creatorName = clampString(this.userDisplayName || '', 120);
    const nowIso = new Date().toISOString();

    const { data: itemRow, error: itemErr } = await supabase
      .from('items')
      .select('*')
      .eq('id', input.itemId)
      .eq('user_id', ownerId)
      .single();
    if (itemErr || !itemRow) {
      handleSupabaseError(itemErr || new Error('Item not found'), OperationType.GET, `items/${input.itemId}`);
    }

    const movementType: InventoryMovementType = VALID_MOVEMENT_TYPES.has(input.movementType)
      ? input.movementType
      : 'adjustment';

    let delta = 0;
    if (typeof input.quantityDelta === 'number' && Number.isFinite(input.quantityDelta)) {
      delta = Math.round(input.quantityDelta * 100) / 100;
    } else {
      const mag = clampNumber(input.quantity ?? 0, 0, 1_000_000_000);
      if (movementType === 'sale') delta = -mag;
      else if (movementType === 'purchase' || movementType === 'return') delta = mag;
      else delta = input.direction === 'out' ? -mag : mag;
    }
    if (Math.abs(delta) < 0.0001) {
      throw new Error('Adjustment quantity must be non-zero.');
    }

    const prevStock = Number(itemRow.stock_qty || 0);
    const prevCost = Number(itemRow.cost_price || 0);
    const nextStock = Math.round((prevStock + delta) * 100) / 100;
    const unitCost = clampNumber(input.unitCost ?? itemRow.cost_price ?? 0, 0, 1_000_000_000);

    const movId = createClientSideId('mov');
    const movementDate = clampString(input.movementDate || nowIso.slice(0, 10), 20);
    const referenceLabel = clampString(input.referenceLabel || '', 120);
    const note = clampString(input.note || '', 500);
    const baseTotalCost = roundMoney(Math.abs(delta) * unitCost);
    const customExpenseAmount =
      input.expenseAmount !== undefined && Number.isFinite(Number(input.expenseAmount))
        ? roundMoney(clampNumber(input.expenseAmount, 0, 1_000_000_000))
        : baseTotalCost;
    const effectiveTotalCost =
      movementType === 'purchase' && customExpenseAmount > 0 ? customExpenseAmount : baseTotalCost;

    const nextCostPrice =
      movementType === 'purchase' && unitCost > 0
        ? prevStock > 0 && prevCost > 0 && nextStock > 0 && effectiveTotalCost > 0
          ? roundMoney((prevStock * prevCost + effectiveTotalCost) / nextStock)
          : unitCost
        : prevCost;

    const { error: updErr } = await supabase
      .from('items')
      .update({
        stock_qty: nextStock,
        track_stock: true,
        cost_price: nextCostPrice,
        updated_at: nowIso,
      })
      .eq('id', itemRow.id);
    if (updErr) handleSupabaseError(updErr, OperationType.UPDATE, `items/${itemRow.id}`);
    const movPayload = {
      id: movId,
      user_id: ownerId,
      item_id: itemRow.id,
      item_name: itemRow.name,
      movement_type: movementType,
      quantity_delta: delta,
      unit_cost: unitCost,
      total_cost: effectiveTotalCost,
      balance_after: nextStock,
      reference_type:
        input.recordExpense && movementType === 'purchase' && effectiveTotalCost > 0
          ? 'expense'
          : 'manual',
      reference_id: '',
      reference_label: referenceLabel,
      note,
      movement_date: movementDate,
      created_by_uid: actorUid,
      created_by_name: creatorName,
      created_at: nowIso,
    };

    const { error: movErr } = await supabase.from('inventory_movements').insert(movPayload);
    if (movErr) handleSupabaseError(movErr, OperationType.CREATE, 'inventory_movements');

    let accountingEntry: AccountingEntryRecord | null = null;
    if (input.recordExpense && movementType === 'purchase' && delta > 0 && effectiveTotalCost > 0) {
      const totalExpense = effectiveTotalCost;
      if (totalExpense > 0) {
        const accId = createClientSideId('acc');
        const currency = (['BDT', 'USD', 'EUR', 'GBP'].includes(input.currency || '')
          ? input.currency
          : 'BDT') as CurrencyCode;
        const paymentMethod = VALID_INVOICE_PAYMENT_METHODS.has(input.paymentMethod as InvoicePaymentMethod)
          ? (input.paymentMethod as InvoicePaymentMethod)
          : 'cash';
        const expenseTitle =
          clampString(input.expenseTitle || '', 180) ||
          `Stock Purchase: ${itemRow.name} (${delta})`;
        const expenseCategory =
          clampString(input.expenseCategory || '', 80) || 'Inventory Purchase';
        const accPayload = {
          id: accId,
          user_id: ownerId,
          entry_type: 'expense',
          category: expenseCategory,
          title: expenseTitle,
          amount: totalExpense,
          currency,
          payment_method: paymentMethod,
          entry_date: movementDate,
          reference: referenceLabel,
          party_name: clampString(input.partyName || '', 140),
          note,
          linked_item_id: itemRow.id,
          linked_movement_id: movId,
          created_by_uid: actorUid,
          created_by_name: creatorName,
          created_at: nowIso,
          updated_at: nowIso,
        };
        const { error: accErr } = await supabase.from('accounting_entries').insert(accPayload);
        if (!accErr) {
          await supabase
            .from('inventory_movements')
            .update({ reference_id: accId })
            .eq('id', movId);
          movPayload.reference_id = accId;
          accountingEntry = mapSupabaseAccountingRow(accPayload);
        }
      }
    }

    const updatedItem: CatalogItem = {
      id: itemRow.id,
      name: itemRow.name,
      description: itemRow.description || '',
      unitPrice: Number(itemRow.unit_price || 0),
      unitLabel: itemRow.unit_label || 'Unit',
      sku: itemRow.sku || '',
      category: itemRow.category || '',
      costPrice: nextCostPrice,
      stockQty: nextStock,
      lowStockAlert: Number(itemRow.low_stock_alert ?? 5),
      trackStock: true,
      showInInvoice:
        itemRow.show_in_invoice === undefined || itemRow.show_in_invoice === null
          ? true
          : Boolean(itemRow.show_in_invoice),
      createdAt: itemRow.created_at || nowIso,
      updatedAt: nowIso,
    };

    return {
      item: updatedItem,
      movement: mapSupabaseMovementRow(movPayload),
      accountingEntry,
    };
  }

  async transferInventory(input: InventoryTransferInput): Promise<{
    sourceItem: CatalogItem;
    targetItem: CatalogItem;
    outMovement: InventoryMovementRecord;
    inMovement: InventoryMovementRecord;
  }> {
    const ownerId = this.targetOwnerId;
    const actorUid = this.uid;
    const creatorName = clampString(this.userDisplayName || '', 120);
    const nowIso = new Date().toISOString();

    if (!input.sourceItemId || !input.targetItemId) {
      throw new Error('Please select both source and destination items.');
    }
    if (input.sourceItemId === input.targetItemId) {
      throw new Error('Source and destination items must be different.');
    }

    const [{ data: sourceRow, error: srcErr }, { data: targetRow, error: dstErr }] = await Promise.all([
      supabase.from('items').select('*').eq('id', input.sourceItemId).eq('user_id', ownerId).single(),
      supabase.from('items').select('*').eq('id', input.targetItemId).eq('user_id', ownerId).single(),
    ]);
    if (srcErr || !sourceRow) {
      handleSupabaseError(srcErr || new Error('Source item not found'), OperationType.GET, `items/${input.sourceItemId}`);
    }
    if (dstErr || !targetRow) {
      handleSupabaseError(dstErr || new Error('Destination item not found'), OperationType.GET, `items/${input.targetItemId}`);
    }

    const transferQuantity = roundMoney(clampNumber(input.transferQuantity, 0, 1_000_000_000));
    if (transferQuantity <= 0) {
      throw new Error('Transfer quantity must be greater than zero.');
    }
    const sourcePrevStock = Number(sourceRow.stock_qty || 0);

    const netReceivedQuantity = roundMoney(
      input.netReceivedQuantity !== undefined
        ? clampNumber(input.netReceivedQuantity, 0, 1_000_000_000)
        : transferQuantity
    );
    if (netReceivedQuantity <= 0) {
      throw new Error('Net received quantity must be greater than zero.');
    }

    const movementDate = clampString(input.movementDate || nowIso.slice(0, 10), 20);
    const referenceLabel = clampString(input.referenceLabel || 'Card → Meta Transfer', 120);
    const note = clampString(input.note || '', 500);

    const sourceNextStock = Math.round((sourcePrevStock - transferQuantity) * 1000) / 1000;
    const requestedSourceCost =
      input.sourceUnitCost !== undefined
        ? roundMoney(clampNumber(input.sourceUnitCost, 0, 1_000_000_000))
        : 0;
    const sourceCostPrice =
      requestedSourceCost > 0
        ? requestedSourceCost
        : roundMoney(Number(sourceRow.cost_price || 0));
    const transferredTotalCost = roundMoney(transferQuantity * sourceCostPrice);

    const targetPrevStock = Number(targetRow.stock_qty || 0);
    const targetNextStock = Math.round((targetPrevStock + netReceivedQuantity) * 1000) / 1000;
    const targetPrevCost = roundMoney(Number(targetRow.cost_price || 0));
    const effectiveIncomingUnitCost =
      transferredTotalCost > 0
        ? roundMoney(transferredTotalCost / netReceivedQuantity)
        : targetPrevCost;
    const targetNextCostPrice =
      transferredTotalCost > 0
        ? targetPrevStock > 0 && targetPrevCost > 0 && targetNextStock > 0
          ? roundMoney((targetPrevStock * targetPrevCost + transferredTotalCost) / targetNextStock)
          : effectiveIncomingUnitCost
        : targetPrevCost;

    const { error: srcUpdErr } = await supabase
      .from('items')
      .update({ stock_qty: sourceNextStock, track_stock: true, updated_at: nowIso })
      .eq('id', sourceRow.id);
    if (srcUpdErr) handleSupabaseError(srcUpdErr, OperationType.UPDATE, `items/${sourceRow.id}`);

    const { error: dstUpdErr } = await supabase
      .from('items')
      .update({
        stock_qty: targetNextStock,
        cost_price: targetNextCostPrice,
        track_stock: true,
        updated_at: nowIso,
      })
      .eq('id', targetRow.id);
    if (dstUpdErr) handleSupabaseError(dstUpdErr, OperationType.UPDATE, `items/${targetRow.id}`);

    const outMovId = createClientSideId('mov');
    const inMovId = createClientSideId('mov');
    const outNote = clampString(
      note
        ? `${sourceRow.name} → ${targetRow.name} (-${transferQuantity} / +${netReceivedQuantity}) · ${note}`
        : `${sourceRow.name} → ${targetRow.name} (Net added: ${netReceivedQuantity} ${targetRow.unit_label || 'USD'})`,
      500
    );
    const inNote = clampString(
      note
        ? `From ${sourceRow.name} (${transferQuantity} → ${netReceivedQuantity}) · ${note}`
        : `Transferred from ${sourceRow.name} (${transferQuantity} ${sourceRow.unit_label || 'USD'} → Net ${netReceivedQuantity} ${targetRow.unit_label || 'USD'})`,
      500
    );

    const outMovPayload = {
      id: outMovId,
      user_id: ownerId,
      item_id: sourceRow.id,
      item_name: sourceRow.name,
      movement_type: 'adjustment',
      quantity_delta: -transferQuantity,
      unit_cost: sourceCostPrice,
      total_cost: transferredTotalCost,
      balance_after: sourceNextStock,
      reference_type: 'manual',
      reference_id: inMovId,
      reference_label: referenceLabel,
      note: outNote,
      movement_date: movementDate,
      created_by_uid: actorUid,
      created_by_name: creatorName,
      created_at: nowIso,
    };

    const inMovPayload = {
      id: inMovId,
      user_id: ownerId,
      item_id: targetRow.id,
      item_name: targetRow.name,
      movement_type: 'adjustment',
      quantity_delta: netReceivedQuantity,
      unit_cost: effectiveIncomingUnitCost,
      total_cost: transferredTotalCost,
      balance_after: targetNextStock,
      reference_type: 'manual',
      reference_id: outMovId,
      reference_label: referenceLabel,
      note: inNote,
      movement_date: movementDate,
      created_by_uid: actorUid,
      created_by_name: creatorName,
      created_at: nowIso,
    };

    const { error: movErr } = await supabase
      .from('inventory_movements')
      .insert([outMovPayload, inMovPayload]);
    if (movErr) handleSupabaseError(movErr, OperationType.CREATE, 'inventory_movements');

    const updatedSource: CatalogItem = {
      id: sourceRow.id,
      name: sourceRow.name,
      description: sourceRow.description || '',
      unitPrice: Number(sourceRow.unit_price || 0),
      unitLabel: sourceRow.unit_label || 'Unit',
      sku: sourceRow.sku || '',
      category: sourceRow.category || '',
      costPrice: sourceCostPrice,
      stockQty: sourceNextStock,
      lowStockAlert: Number(sourceRow.low_stock_alert ?? 5),
      trackStock: true,
      showInInvoice:
        sourceRow.show_in_invoice === undefined || sourceRow.show_in_invoice === null
          ? true
          : Boolean(sourceRow.show_in_invoice),
      createdAt: sourceRow.created_at || nowIso,
      updatedAt: nowIso,
    };
    const updatedTarget: CatalogItem = {
      id: targetRow.id,
      name: targetRow.name,
      description: targetRow.description || '',
      unitPrice: Number(targetRow.unit_price || 0),
      unitLabel: targetRow.unit_label || 'Unit',
      sku: targetRow.sku || '',
      category: targetRow.category || '',
      costPrice: targetNextCostPrice,
      stockQty: targetNextStock,
      lowStockAlert: Number(targetRow.low_stock_alert ?? 5),
      trackStock: true,
      showInInvoice:
        targetRow.show_in_invoice === undefined || targetRow.show_in_invoice === null
          ? true
          : Boolean(targetRow.show_in_invoice),
      createdAt: targetRow.created_at || nowIso,
      updatedAt: nowIso,
    };

    return {
      sourceItem: updatedSource,
      targetItem: updatedTarget,
      outMovement: mapSupabaseMovementRow(outMovPayload),
      inMovement: mapSupabaseMovementRow(inMovPayload),
    };
  }

  async deleteInventoryMovement(
    id: string
  ): Promise<{
    ok: boolean;
    item: CatalogItem | null;
    deletedIds?: string[];
    deletedAccountingIds?: string[];
  }> {
    const ownerId = this.targetOwnerId;
    const nowIso = new Date().toISOString();
    const { data: mov, error: movErr } = await supabase
      .from('inventory_movements')
      .select('*')
      .eq('id', id)
      .eq('user_id', ownerId)
      .single();
    if (movErr || !mov) {
      handleSupabaseError(movErr || new Error('Movement not found'), OperationType.GET, `inventory_movements/${id}`);
    }

    let rowsToDelete: any[] = [mov];
    if (mov.reference_type === 'invoice' && mov.reference_id && mov.item_id) {
      const { data: linkedInv } = await supabase
        .from('invoices')
        .select('id, doc_type, status')
        .eq('id', mov.reference_id)
        .eq('user_id', ownerId)
        .maybeSingle();
      const isNonDeductible =
        !linkedInv || linkedInv.status === 'draft' || linkedInv.doc_type === 'estimate';
      if (isNonDeductible) {
        const { data: pairedRows } = await supabase
          .from('inventory_movements')
          .select('*')
          .eq('user_id', ownerId)
          .eq('reference_type', 'invoice')
          .eq('reference_id', mov.reference_id)
          .eq('item_id', mov.item_id);
        if (pairedRows && pairedRows.length > 0) {
          rowsToDelete = pairedRows;
        }
      }
    }

    const deletedIds = rowsToDelete.map((r: any) => String(r.id));
    const combinedDelta = roundStockQty(
      rowsToDelete.reduce((sum: number, r: any) => sum + Number(r.quantity_delta || 0), 0)
    );

    let updatedItem: CatalogItem | null = null;
    if (mov.item_id && Math.abs(combinedDelta) >= 0.0001) {
      const { data: it } = await supabase
        .from('items')
        .select('*')
        .eq('id', mov.item_id)
        .eq('user_id', ownerId)
        .maybeSingle();
      if (it) {
        const revertedStock = roundStockQty(Number(it.stock_qty || 0) - combinedDelta);
        await supabase
          .from('items')
          .update({ stock_qty: revertedStock, updated_at: nowIso })
          .eq('id', it.id);
        updatedItem = {
          id: it.id,
          name: it.name,
          description: it.description || '',
          unitPrice: Number(it.unit_price || 0),
          unitLabel: it.unit_label || 'Unit',
          sku: it.sku || '',
          category: it.category || '',
          costPrice: Number(it.cost_price || 0),
          stockQty: revertedStock,
          lowStockAlert: Number(it.low_stock_alert ?? 5),
          trackStock: Boolean(it.track_stock),
          showInInvoice:
            it.show_in_invoice === undefined || it.show_in_invoice === null
              ? true
              : Boolean(it.show_in_invoice),
          createdAt: it.created_at || nowIso,
          updatedAt: nowIso,
        };
      }
    }

    const accIdSet = new Set<string>();
    const { data: linkedAccRows } = await supabase
      .from('accounting_entries')
      .select('id')
      .in('linked_movement_id', deletedIds)
      .eq('user_id', ownerId);
    for (const row of linkedAccRows || []) accIdSet.add(String((row as any).id));
    for (const row of rowsToDelete) {
      if (row.reference_type === 'expense' && row.reference_id) {
        accIdSet.add(String(row.reference_id));
      }
    }
    const deletedAccountingIds = Array.from(accIdSet);

    if (deletedAccountingIds.length > 0) {
      await supabase
        .from('accounting_entries')
        .delete()
        .in('id', deletedAccountingIds)
        .eq('user_id', ownerId);
    }
    const { error: delErr } = await supabase
      .from('inventory_movements')
      .delete()
      .in('id', deletedIds)
      .eq('user_id', ownerId);
    if (delErr) handleSupabaseError(delErr, OperationType.DELETE, `inventory_movements/${id}`);

    return { ok: true, item: updatedItem, deletedIds, deletedAccountingIds };
  }

  async listAccountingEntries(): Promise<AccountingEntryRecord[]> {
    const ownerId = this.targetOwnerId;
    if (this.userRole !== 'owner' && this.userRole !== 'manager') return [];
    const { data, error } = await supabase
      .from('accounting_entries')
      .select('*')
      .eq('user_id', ownerId)
      .order('entry_date', { ascending: false })
      .order('created_at', { ascending: false });
    if (error) handleSupabaseError(error, OperationType.LIST, 'accounting_entries');
    return (data || []).map(mapSupabaseAccountingRow);
  }

  async saveAccountingEntry(input: AccountingEntryInput, id?: string): Promise<AccountingEntryRecord> {
    const ownerId = this.targetOwnerId;
    const actorUid = this.uid;
    const creatorName = clampString(this.userDisplayName || '', 120);
    const docId = id || createClientSideId('acc');
    const nowIso = new Date().toISOString();

    const entryType: AccountingEntryType = VALID_ACCOUNTING_ENTRY_TYPES.has(input.entryType)
      ? input.entryType
      : 'expense';
    const paymentMethod: InvoicePaymentMethod = VALID_INVOICE_PAYMENT_METHODS.has(input.paymentMethod)
      ? input.paymentMethod
      : 'cash';
    const currency = (['BDT', 'USD', 'EUR', 'GBP'].includes(input.currency)
      ? input.currency
      : 'BDT') as CurrencyCode;
    const amount = roundMoney(clampNumber(input.amount, 0.01, 10_000_000_000));
    if (amount <= 0) throw new Error('Amount must be greater than zero.');

    const dbPayload = {
      entry_type: entryType,
      category: clampString(input.category, 80) || 'General',
      title: clampString(input.title, 180),
      amount,
      currency,
      payment_method: paymentMethod,
      entry_date: clampString(input.entryDate || nowIso.slice(0, 10), 20),
      reference: clampString(input.reference || '', 120),
      party_name: clampString(input.partyName || '', 140),
      note: clampString(input.note || '', 600),
      linked_item_id: input.linkedItemId ? clampString(input.linkedItemId, 128) : null,
      linked_movement_id: input.linkedMovementId ? clampString(input.linkedMovementId, 128) : null,
      updated_at: nowIso,
    };
    if (!dbPayload.title) throw new Error('Title or description is required.');

    const { error } = id
      ? await supabase.from('accounting_entries').update(dbPayload).eq('id', docId).eq('user_id', ownerId)
      : await supabase.from('accounting_entries').insert({
          id: docId,
          user_id: ownerId,
          ...dbPayload,
          created_by_uid: actorUid,
          created_by_name: creatorName,
          created_at: nowIso,
        });
    if (error) {
      handleSupabaseError(
        error,
        id ? OperationType.UPDATE : OperationType.CREATE,
        `accounting_entries/${docId}`
      );
    }

    return mapSupabaseAccountingRow({
      id: docId,
      ...dbPayload,
      created_by_uid: actorUid,
      created_by_name: creatorName,
      created_at: nowIso,
    });
  }

  async deleteAccountingEntry(id: string) {
    const ownerId = this.targetOwnerId;
    const { error } = await supabase
      .from('accounting_entries')
      .delete()
      .eq('id', id)
      .eq('user_id', ownerId);
    if (error) handleSupabaseError(error, OperationType.DELETE, `accounting_entries/${id}`);
  }

  private async syncInvoiceInventoryStock(
    invoiceId: string,
    nextDoc: {
      docType: DocumentType;
      status: InvoiceStatus;
      invoiceNumber: string;
      issueDate: string;
      lineItems: Array<{ itemId?: string | null; name: string; quantity: number }>;
    } | null,
    reason: InvoiceStockSyncReason = 'edit'
  ) {
    const ownerId = this.targetOwnerId;
    const actorUid = this.uid;
    const creatorName = clampString(this.userDisplayName || '', 120);
    const nowIso = new Date().toISOString();
    const todayYmd = nowIso.slice(0, 10);

    const { data: prevMovs } = await supabase
      .from('inventory_movements')
      .select('id, item_id, item_name, quantity_delta, reference_label')
      .eq('user_id', ownerId)
      .eq('reference_type', 'invoice')
      .eq('reference_id', invoiceId);

    const previouslyDeductedByItem = new Map<string, number>();
    const fallbackRefByItem = new Map<string, string>();
    for (const m of prevMovs || []) {
      if (!m.item_id) continue;
      previouslyDeductedByItem.set(
        m.item_id,
        roundStockQty((previouslyDeductedByItem.get(m.item_id) || 0) - Number(m.quantity_delta || 0))
      );
      if (m.reference_label && !fallbackRefByItem.has(m.item_id)) {
        fallbackRefByItem.set(m.item_id, m.reference_label);
      }
    }

    const shouldDeduct = Boolean(
      nextDoc && nextDoc.docType !== 'estimate' && nextDoc.status !== 'draft'
    );
    const targetByItem = new Map<string, number>();
    if (shouldDeduct && nextDoc) {
      for (const li of nextDoc.lineItems) {
        const iid = typeof li.itemId === 'string' ? li.itemId.trim() : '';
        const qty = Number(li.quantity || 0);
        if (!iid || qty <= 0) continue;
        targetByItem.set(iid, roundStockQty((targetByItem.get(iid) || 0) + qty));
      }
    }

    const allItemIds = Array.from(
      new Set<string>([...previouslyDeductedByItem.keys(), ...targetByItem.keys()])
    );
    if (allItemIds.length === 0) return;

    const { data: catalogRows } = await supabase
      .from('items')
      .select('id, name, cost_price, stock_qty, track_stock')
      .eq('user_id', ownerId)
      .in('id', allItemIds);
    const itemMap = new Map((catalogRows || []).map((it: any) => [it.id, it]));

    const issueYmd = clampString(nextDoc?.issueDate || '', 20) || todayYmd;
    const newMovs: any[] = [];

    for (const itemId of allItemIds) {
      const prevDeducted = roundStockQty(previouslyDeductedByItem.get(itemId) || 0);
      const targetQty = roundStockQty(targetByItem.get(itemId) || 0);
      const diffToDeduct = roundStockQty(targetQty - prevDeducted);
      if (Math.abs(diffToDeduct) < 0.0001) continue;

      const it = itemMap.get(itemId);
      if (!it) continue;
      if (diffToDeduct > 0 && !it.track_stock) continue;

      const quantityDelta = roundStockQty(-diffToDeduct);
      const nextQty = roundStockQty(Number(it.stock_qty || 0) + quantityDelta);
      const unitCost = Number(it.cost_price || 0);
      const totalCost = roundMoney(Math.abs(quantityDelta) * unitCost);
      const movementType: InventoryMovementType = quantityDelta < 0 ? 'sale' : 'return';
      const refLabel =
        (nextDoc?.invoiceNumber || '').trim() || fallbackRefByItem.get(itemId) || '';
      const movDate = quantityDelta < 0 && Math.abs(prevDeducted) < 0.0001 ? issueYmd : todayYmd;

      let note = `Invoice ${refLabel}`.trim();
      if (quantityDelta < 0) {
        note =
          prevDeducted > 0
            ? `Invoice ${refLabel} Qty Increased (+${diffToDeduct})`.trim()
            : `Invoice ${refLabel}`.trim();
      } else if (reason === 'deleted') {
        note = `Invoice ${refLabel} Deleted (Reversal)`.trim();
      } else if (reason === 'draft') {
        note = `Invoice ${refLabel} Reverted to Draft (Reversal)`.trim();
      } else if (reason === 'estimate') {
        note = `Invoice ${refLabel} Converted to Estimate (Reversal)`.trim();
      } else if (targetQty <= 0) {
        note = `Invoice ${refLabel} Item Removed (Reversal)`.trim();
      } else {
        note = `Invoice ${refLabel} Qty Reduced (-${Math.abs(diffToDeduct)})`.trim();
      }

      await supabase
        .from('items')
        .update({ stock_qty: nextQty, updated_at: nowIso })
        .eq('id', itemId);

      newMovs.push({
        id: createClientSideId('mov'),
        user_id: ownerId,
        item_id: itemId,
        item_name: it.name,
        movement_type: movementType,
        quantity_delta: quantityDelta,
        unit_cost: unitCost,
        total_cost: totalCost,
        balance_after: nextQty,
        reference_type: 'invoice',
        reference_id: invoiceId,
        reference_label: refLabel,
        note,
        movement_date: movDate,
        created_by_uid: actorUid,
        created_by_name: creatorName,
        created_at: nowIso,
      });
    }

    if (newMovs.length > 0) {
      await supabase.from('inventory_movements').insert(newMovs);
    }
  }

  private async reconcileOrphanedInvoiceMovements(
    preloadedInvoices?: InvoiceRecord[],
    preloadedMovements?: InventoryMovementRecord[],
    preloadedItems?: CatalogItem[]
  ): Promise<{ items: CatalogItem[]; movements: InventoryMovementRecord[]; reconciled: number } | null> {
    if (this.userRole !== 'owner' && this.userDataScope === 'own') {
      return null;
    }
    if (this.orphanReconcilePromise) {
      return this.orphanReconcilePromise;
    }
    const run = this.runReconcileOrphanedInvoiceMovements(
      preloadedInvoices,
      preloadedMovements,
      preloadedItems
    );
    this.orphanReconcilePromise = run;
    try {
      return await run;
    } finally {
      if (this.orphanReconcilePromise === run) {
        this.orphanReconcilePromise = null;
      }
    }
  }

  private async runReconcileOrphanedInvoiceMovements(
    preloadedInvoices?: InvoiceRecord[],
    preloadedMovements?: InventoryMovementRecord[],
    preloadedItems?: CatalogItem[]
  ): Promise<{ items: CatalogItem[]; movements: InventoryMovementRecord[]; reconciled: number } | null> {
    const ownerId = this.targetOwnerId;
    const actorUid = this.uid;
    const creatorName = clampString(this.userDisplayName || '', 120);

    let invoicesList = preloadedInvoices;
    let movementsList = preloadedMovements;
    let itemsList = preloadedItems;

    if (!invoicesList || !movementsList || !itemsList) {
      const [invRes, movRes, itRes] = await Promise.all([
        supabase.from('invoices').select('id, invoice_number, doc_type, status').eq('user_id', ownerId),
        supabase
          .from('inventory_movements')
          .select('*')
          .eq('user_id', ownerId)
          .eq('reference_type', 'invoice'),
        supabase.from('items').select('*').eq('user_id', ownerId),
      ]);
      if (invRes.error || movRes.error || itRes.error) return null;
      invoicesList = (invRes.data || []).map((v: any) => ({
        id: v.id,
        invoiceNumber: v.invoice_number,
        docType: v.doc_type as DocumentType,
        status: v.status as InvoiceStatus,
      })) as InvoiceRecord[];
      movementsList = (movRes.data || []).map(mapSupabaseMovementRow);
      itemsList = (itRes.data || []).map((v: any) => ({
        id: v.id,
        name: v.name,
        description: v.description || '',
        unitPrice: Number(v.unit_price || 0),
        unitLabel: v.unit_label || 'Unit',
        sku: v.sku || '',
        category: v.category || '',
        costPrice: Number(v.cost_price || 0),
        stockQty: Number(v.stock_qty || 0),
        lowStockAlert: Number(v.low_stock_alert ?? 5),
        trackStock: Boolean(v.track_stock),
        showInInvoice:
          v.show_in_invoice === undefined || v.show_in_invoice === null
            ? true
            : Boolean(v.show_in_invoice),
        createdAt: v.created_at || new Date().toISOString(),
        updatedAt: v.updated_at || v.created_at || new Date().toISOString(),
      }));
    }

    const invById = new Map(invoicesList.map((inv) => [inv.id, inv]));
    const existingMovIds = new Set(movementsList.map((m) => m.id));
    const grouped = new Map<
      string,
      {
        invoiceId: string;
        itemId: string;
        itemName: string;
        refLabel: string;
        netDelta: number;
        inv?: InvoiceRecord;
      }
    >();

    for (const m of movementsList) {
      if (m.referenceType !== 'invoice') continue;
      const refId = (m.referenceId || '').trim();
      const itemId = (m.itemId || '').trim();
      if (!refId || !itemId) continue;
      const key = `${refId}\u0000${itemId}`;
      const inv = invById.get(refId);
      const prev = grouped.get(key) || {
        invoiceId: refId,
        itemId,
        itemName: m.itemName || '',
        refLabel: inv?.invoiceNumber || m.referenceLabel || '',
        netDelta: 0,
        inv,
      };
      prev.netDelta = roundStockQty(prev.netDelta + Number(m.quantityDelta || 0));
      if (!prev.refLabel && m.referenceLabel) prev.refLabel = m.referenceLabel;
      if (!prev.itemName && m.itemName) prev.itemName = m.itemName;
      grouped.set(key, prev);
    }

    const orphans: Array<{
      invoiceId: string;
      itemId: string;
      itemName: string;
      refLabel: string;
      restoreQty: number;
      reasonKind: 'deleted' | 'draft' | 'estimate';
    }> = [];

    for (const g of grouped.values()) {
      const isNonDeductible = !g.inv || g.inv.status === 'draft' || g.inv.docType === 'estimate';
      if (!isNonDeductible || g.netDelta >= -0.0001) continue;
      orphans.push({
        invoiceId: g.invoiceId,
        itemId: g.itemId,
        itemName: g.itemName,
        refLabel: g.refLabel,
        restoreQty: roundStockQty(Math.abs(g.netDelta)),
        reasonKind: !g.inv ? 'deleted' : g.inv.docType === 'estimate' ? 'estimate' : 'draft',
      });
    }

    if (orphans.length === 0) return null;

    const nowIso = new Date().toISOString();
    const todayYmd = nowIso.slice(0, 10);
    const itemsCopy = itemsList.map((it) => ({ ...it }));
    const itemCopyById = new Map(itemsCopy.map((it) => [it.id, it]));
    const addedMovs: InventoryMovementRecord[] = [];

    for (const orph of orphans) {
      const it = itemCopyById.get(orph.itemId);
      if (!it) continue;

      const nextQty = roundStockQty(Number(it.stockQty || 0) + orph.restoreQty);
      const unitCost = Number(it.costPrice || 0);
      const totalCost = roundMoney(orph.restoreQty * unitCost);
      const baseDetId = buildOrphanReversalMovementId(orph.invoiceId, orph.itemId);
      const movId = existingMovIds.has(baseDetId) ? createClientSideId('mov') : baseDetId;
      existingMovIds.add(movId);

      const note =
        orph.reasonKind === 'deleted'
          ? `Invoice ${orph.refLabel} Deleted (Auto Reversal)`.trim()
          : orph.reasonKind === 'estimate'
            ? `Invoice ${orph.refLabel} Estimate (Auto Reversal)`.trim()
            : `Invoice ${orph.refLabel} Draft (Auto Reversal)`.trim();

      const movPayload = {
        id: movId,
        user_id: ownerId,
        item_id: orph.itemId,
        item_name: it.name || orph.itemName || '',
        movement_type: 'return',
        quantity_delta: orph.restoreQty,
        unit_cost: unitCost,
        total_cost: totalCost,
        balance_after: nextQty,
        reference_type: 'invoice',
        reference_id: orph.invoiceId,
        reference_label: orph.refLabel,
        note,
        movement_date: todayYmd,
        created_by_uid: actorUid,
        created_by_name: creatorName,
        created_at: nowIso,
      };

      // Insert first with NO conflict overwrite so concurrent tabs/syncs can never double-credit stock_qty
      const { error: insErr } = await supabase.from('inventory_movements').insert(movPayload);
      if (insErr) continue;

      const { error: updErr } = await supabase
        .from('items')
        .update({ stock_qty: nextQty, updated_at: nowIso })
        .eq('id', orph.itemId)
        .eq('user_id', ownerId);
      if (updErr) continue;

      it.stockQty = nextQty;
      it.updatedAt = nowIso;

      addedMovs.push({
        id: movId,
        itemId: orph.itemId,
        itemName: it.name || orph.itemName || '',
        movementType: 'return',
        quantityDelta: orph.restoreQty,
        unitCost,
        totalCost,
        balanceAfter: nextQty,
        referenceType: 'invoice',
        referenceId: orph.invoiceId,
        referenceLabel: orph.refLabel,
        note,
        movementDate: todayYmd,
        createdByUserId: actorUid,
        createdByName: creatorName,
        createdAt: nowIso,
      });
    }

    if (addedMovs.length === 0) return null;

    return {
      items: itemsCopy,
      movements: [...addedMovs, ...movementsList],
      reconciled: addedMovs.length,
    };
  }

  async saveInvoice(input: InvoiceInput, id?: string): Promise<InvoiceRecord> {
    const uid = this.targetOwnerId;
    const actorUid = this.uid;
    const invoiceId = id || createClientSideId('inv');
    const nowIso = new Date().toISOString();

    const cleanedLines = input.lineItems
      .map((li) => {
        const quantity = clampNumber(li.quantity, 0.01, 1_000_000);
        const unitPrice = clampNumber(li.unitPrice, 0, 1_000_000_000);
        return {
          id: createClientSideId('lin'),
          itemId: li.itemId ? clampString(li.itemId, 128) : undefined,
          name: clampString(li.name, 160),
          description: clampString(li.description, 400),
          quantity,
          unitPrice,
          lineTotal: Math.round(quantity * unitPrice * 100) / 100,
        };
      })
      .filter((li) => li.name.length > 0);

    const subtotal =
      Math.round(cleanedLines.reduce((sum, li) => sum + li.lineTotal, 0) * 100) / 100;
    const taxRate = clampNumber(input.taxRate, 0, 100);
    const taxAmount = Math.round(subtotal * (taxRate / 100) * 100) / 100;
    const discountAmount = clampNumber(input.discountAmount, 0, 10_000_000_000);
    const totalAmount = Math.max(0, Math.round((subtotal + taxAmount - discountAmount) * 100) / 100);
    const creatorName = clampString(this.userDisplayName || '', 120);

    let existingPayments: InvoicePaymentRecord[] = [];
    if (id) {
      const { data: pyRows } = await supabase
        .from('invoice_payments')
        .select('*')
        .eq('invoice_id', invoiceId)
        .order('payment_date', { ascending: false })
        .order('created_at', { ascending: false });
      existingPayments = Array.isArray(pyRows) ? pyRows.map(mapSupabasePaymentRow) : [];
    }

    const recordedSum = roundMoney(existingPayments.reduce((acc, p) => acc + p.amount, 0));
    let paidAmount = Math.min(totalAmount, recordedSum);
    let insertedPayment: InvoicePaymentRecord | null = null;

    if (input.status !== 'draft' && existingPayments.length === 0) {
      if (input.initialPayment && Number(input.initialPayment.amount) > 0) {
        paidAmount = Math.min(totalAmount, roundMoney(clampNumber(input.initialPayment.amount, 0, totalAmount)));
      } else if (typeof input.paidAmount === 'number' && input.paidAmount > 0) {
        paidAmount = Math.min(totalAmount, roundMoney(clampNumber(input.paidAmount, 0, totalAmount)));
      } else if (input.status === 'paid') {
        paidAmount = totalAmount;
      } else if (input.status === 'unpaid') {
        paidAmount = 0;
      }
    }

    const derivedStatus: InvoiceStatus =
      input.status === 'draft'
        ? 'draft'
        : paidAmount >= totalAmount && totalAmount > 0
          ? 'paid'
          : paidAmount > 0
            ? 'partial'
            : input.status === 'paid' && totalAmount === 0
              ? 'paid'
              : 'unpaid';

    const headerReturn = {
      invoiceNumber: clampString(input.invoiceNumber, 60),
      docType: input.docType,
      clientId: input.clientId,
      clientName: clampString(input.clientName, 140),
      profileId: input.profileId,
      profileName: clampString(input.profileName, 140),
      issueDate: clampString(input.issueDate, 20),
      dueDate: clampString(input.dueDate || input.issueDate, 20),
      currency: input.currency,
      status: derivedStatus,
      templateId: input.templateId,
      subtotal,
      taxRate,
      taxAmount,
      discountAmount,
      totalAmount,
      paidAmount,
      notes: clampString(input.notes, 1000),
    };

    const dbHeader = {
      invoice_number: headerReturn.invoiceNumber,
      doc_type: headerReturn.docType,
      client_id: headerReturn.clientId,
      client_name: headerReturn.clientName,
      profile_id: headerReturn.profileId,
      profile_name: headerReturn.profileName,
      issue_date: headerReturn.issueDate,
      due_date: headerReturn.dueDate,
      currency: headerReturn.currency,
      status: headerReturn.status,
      template_id: headerReturn.templateId,
      subtotal,
      tax_rate: taxRate,
      tax_amount: taxAmount,
      discount_amount: discountAmount,
      total_amount: totalAmount,
      paid_amount: paidAmount,
      notes: headerReturn.notes,
      updated_at: nowIso,
    };

    let shareToken = '';
    if (id) {
      const { data: existingInv } = await supabase
        .from('invoices')
        .select('share_token')
        .eq('id', invoiceId)
        .maybeSingle();
      shareToken = existingInv?.share_token || generateClientShareToken();
      const { error: updErr } = await supabase
        .from('invoices')
        .update({ ...dbHeader, share_token: shareToken })
        .eq('id', invoiceId);
      if (updErr) handleSupabaseError(updErr, OperationType.UPDATE, `invoices/${invoiceId}`);
      const { error: delLinesErr } = await supabase
        .from('invoice_line_items')
        .delete()
        .eq('invoice_id', invoiceId);
      if (delLinesErr) handleSupabaseError(delLinesErr, OperationType.DELETE, `invoice_line_items`);
    } else {
      shareToken = generateClientShareToken();
      const { error: insErr } = await supabase.from('invoices').insert({
        id: invoiceId,
        user_id: uid,
        ...dbHeader,
        share_token: shareToken,
        created_by_uid: actorUid,
        created_by_email: this.currentEmail,
        created_by_name: creatorName,
        created_at: nowIso,
      });
      if (insErr) handleSupabaseError(insErr, OperationType.CREATE, `invoices/${invoiceId}`);
    }

    if (cleanedLines.length > 0) {
      const { error: linesErr } = await supabase.from('invoice_line_items').insert(
        cleanedLines.map((li, idx) => ({
          id: li.id,
          user_id: uid,
          invoice_id: invoiceId,
          item_id: li.itemId || null,
          name: li.name,
          description: li.description,
          quantity: li.quantity,
          unit_price: li.unitPrice,
          line_total: li.lineTotal,
          sort_order: idx,
          created_at: nowIso,
          updated_at: nowIso,
        }))
      );
      if (linesErr) handleSupabaseError(linesErr, OperationType.WRITE, 'invoice_line_items');
    }

    await this.syncInvoiceInventoryStock(
      invoiceId,
      {
        docType: headerReturn.docType,
        status: derivedStatus,
        invoiceNumber: headerReturn.invoiceNumber,
        issueDate: headerReturn.issueDate,
        lineItems: cleanedLines,
      },
      derivedStatus === 'draft'
        ? 'draft'
        : headerReturn.docType === 'estimate'
          ? 'estimate'
          : id
            ? 'edit'
            : 'create'
    ).catch(() => {});

    if (paidAmount > 0 && existingPayments.length === 0 && derivedStatus !== 'draft') {
      const payId = createClientSideId('pay');
      const receiptNumber = generateClientReceiptNumber();
      const method = VALID_INVOICE_PAYMENT_METHODS.has(input.initialPayment?.method as InvoicePaymentMethod)
        ? (input.initialPayment!.method as InvoicePaymentMethod)
        : 'cash';
      const paymentDate = clampString(input.initialPayment?.paymentDate || headerReturn.issueDate, 20);
      const reference = clampString(input.initialPayment?.reference || '', 120);
      const note = clampString(input.initialPayment?.note || '', 500);
      const { error: payErr } = await supabase.from('invoice_payments').insert({
        id: payId,
        user_id: uid,
        invoice_id: invoiceId,
        client_id: headerReturn.clientId,
        receipt_number: receiptNumber,
        amount: paidAmount,
        payment_date: paymentDate,
        method,
        reference,
        note,
        created_by_uid: actorUid,
        created_by_name: creatorName,
        created_at: nowIso,
      });
      if (!payErr) {
        insertedPayment = {
          id: payId,
          invoiceId,
          receiptNumber,
          amount: paidAmount,
          paymentDate,
          method,
          reference,
          note,
          createdByUserId: actorUid,
          createdByName: creatorName,
          createdAt: nowIso,
        };
      }
    }

    const finalPayments = insertedPayment ? [insertedPayment, ...existingPayments] : existingPayments;

    return {
      id: invoiceId,
      ...headerReturn,
      payments: finalPayments,
      shareToken,
      lineItems: cleanedLines,
      createdByUserId: actorUid,
      createdByEmail: this.currentEmail,
      createdByName: creatorName,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  }

  private async fetchSingleSupabaseInvoice(invoiceId: string): Promise<InvoiceRecord> {
    const [invRes, payRes] = await Promise.all([
      supabase.from('invoices').select('*, invoice_line_items(*)').eq('id', invoiceId).single(),
      supabase
        .from('invoice_payments')
        .select('*')
        .eq('invoice_id', invoiceId)
        .order('payment_date', { ascending: false })
        .order('created_at', { ascending: false }),
    ]);
    if (invRes.error) handleSupabaseError(invRes.error, OperationType.GET, `invoices/${invoiceId}`);
    const v = invRes.data as any;
    const rawLines = Array.isArray(v.invoice_line_items) ? v.invoice_line_items : [];
    const lineItems: InvoiceLineItem[] = rawLines
      .slice()
      .sort((a: any, b: any) => Number(a.sort_order || 0) - Number(b.sort_order || 0))
      .map((lv: any) => ({
        id: lv.id,
        itemId: lv.item_id || '',
        name: lv.name,
        description: lv.description || '',
        quantity: Number(lv.quantity || 1),
        unitPrice: Number(lv.unit_price || 0),
        lineTotal: Number(lv.line_total || 0),
      }));
    const payments = !payRes.error && Array.isArray(payRes.data) ? payRes.data.map(mapSupabasePaymentRow) : [];
    const totalAmount = Number(v.total_amount || 0);
    const rawPaid = Number(v.paid_amount ?? (v.status === 'paid' ? totalAmount : 0));
    const paidAmount =
      v.status === 'paid' && rawPaid === 0 && payments.length === 0
        ? totalAmount
        : Math.min(totalAmount, Math.max(0, roundMoney(rawPaid)));

    return {
      id: v.id,
      invoiceNumber: v.invoice_number,
      docType: v.doc_type as DocumentType,
      clientId: v.client_id,
      clientName: v.client_name,
      profileId: v.profile_id,
      profileName: v.profile_name,
      issueDate: v.issue_date,
      dueDate: v.due_date,
      currency: v.currency as CurrencyCode,
      status: v.status as InvoiceStatus,
      templateId: v.template_id as TemplateId,
      subtotal: Number(v.subtotal || 0),
      taxRate: Number(v.tax_rate || 0),
      taxAmount: Number(v.tax_amount || 0),
      discountAmount: Number(v.discount_amount || 0),
      totalAmount,
      paidAmount,
      payments,
      notes: v.notes || '',
      shareToken: v.share_token || '',
      lineItems,
      createdByUserId: v.created_by_uid || '',
      createdByEmail: v.created_by_email || '',
      createdByName: v.created_by_name || '',
      createdAt: v.created_at || new Date().toISOString(),
      updatedAt: v.updated_at || v.created_at || new Date().toISOString(),
    };
  }

  async updateInvoiceStatus(
    id: string,
    status: InvoiceStatus
  ): Promise<{ ok: boolean; status: InvoiceStatus; invoice?: InvoiceRecord }> {
    const uid = this.targetOwnerId;
    const actorUid = this.uid;
    const creatorName = clampString(this.userDisplayName || '', 120);
    const nowIso = new Date().toISOString();

    const { data: inv, error: fetchErr } = await supabase
      .from('invoices')
      .select('id, client_id, total_amount, paid_amount, status')
      .eq('id', id)
      .single();
    if (fetchErr) handleSupabaseError(fetchErr, OperationType.GET, `invoices/${id}`);

    const totalAmount = Math.max(0, roundMoney(Number(inv.total_amount || 0)));
    const { data: payRows } = await supabase
      .from('invoice_payments')
      .select('amount')
      .eq('invoice_id', id);
    const recordedSum = roundMoney(
      (payRows || []).reduce((acc: number, p: any) => acc + Number(p.amount || 0), 0)
    );
    const currentPaid =
      (payRows || []).length > 0
        ? recordedSum
        : Math.min(totalAmount, Math.max(0, roundMoney(Number(inv.paid_amount || 0))));

    let nextStatus: InvoiceStatus = status;
    let nextPaid = currentPaid;

    if (status === 'paid') {
      const remaining = Math.max(0, roundMoney(totalAmount - currentPaid));
      if (remaining > 0) {
        await supabase.from('invoice_payments').insert({
          id: createClientSideId('pay'),
          user_id: uid,
          invoice_id: id,
          client_id: inv.client_id || '',
          receipt_number: generateClientReceiptNumber(),
          amount: remaining,
          payment_date: nowIso.slice(0, 10),
          method: 'cash',
          reference: '',
          note: '',
          created_by_uid: actorUid,
          created_by_name: creatorName,
          created_at: nowIso,
        });
      }
      nextPaid = totalAmount;
      nextStatus = 'paid';
    } else if (status === 'unpaid') {
      await supabase.from('invoice_payments').delete().eq('invoice_id', id);
      nextPaid = 0;
      nextStatus = 'unpaid';
    } else if (status === 'partial') {
      nextPaid = Math.min(totalAmount, currentPaid);
      nextStatus =
        nextPaid > 0 && nextPaid < totalAmount
          ? 'partial'
          : nextPaid >= totalAmount && totalAmount > 0
            ? 'paid'
            : 'unpaid';
    } else {
      nextStatus = 'draft';
    }

    const { error } = await supabase
      .from('invoices')
      .update({ status: nextStatus, paid_amount: nextPaid, updated_at: nowIso })
      .eq('id', id);
    if (error) handleSupabaseError(error, OperationType.UPDATE, `invoices/${id}`);

    const updated = await this.fetchSingleSupabaseInvoice(id);
    await this.syncInvoiceInventoryStock(
      id,
      {
        docType: updated.docType,
        status: updated.status,
        invoiceNumber: updated.invoiceNumber,
        issueDate: updated.issueDate,
        lineItems: updated.lineItems,
      },
      nextStatus === 'draft'
        ? 'draft'
        : updated.docType === 'estimate'
          ? 'estimate'
          : 'edit'
    ).catch(() => {});
    return { ok: true, status: nextStatus, invoice: updated };
  }

  async recordInvoicePayment(
    invoiceId: string,
    input: InvoicePaymentInput
  ): Promise<{ invoice: InvoiceRecord; payment: InvoicePaymentRecord }> {
    const uid = this.targetOwnerId;
    const actorUid = this.uid;
    const creatorName = clampString(this.userDisplayName || '', 120);
    const nowIso = new Date().toISOString();

    const { data: inv, error: fetchErr } = await supabase
      .from('invoices')
      .select('id, client_id, total_amount, paid_amount, status')
      .eq('id', invoiceId)
      .single();
    if (fetchErr) handleSupabaseError(fetchErr, OperationType.GET, `invoices/${invoiceId}`);
    if (inv.status === 'draft') {
      throw new Error('Cannot record payment on a draft invoice.');
    }

    const totalAmount = Math.max(0, roundMoney(Number(inv.total_amount || 0)));
    const { data: payRows } = await supabase
      .from('invoice_payments')
      .select('amount')
      .eq('invoice_id', invoiceId);
    const recordedSum = roundMoney(
      (payRows || []).reduce((acc: number, p: any) => acc + Number(p.amount || 0), 0)
    );
    const currentPaid =
      (payRows || []).length > 0
        ? recordedSum
        : Math.min(totalAmount, Math.max(0, roundMoney(Number(inv.paid_amount || 0))));
    const remaining = Math.max(0, roundMoney(totalAmount - currentPaid));
    const amount = roundMoney(clampNumber(input.amount, 0, 10_000_000_000));
    if (amount <= 0) throw new Error('Payment amount must be greater than zero.');
    if (remaining <= 0) throw new Error('This invoice is already fully paid.');
    if (amount > remaining + 0.01) throw new Error('Payment amount exceeds remaining due.');

    const safeAmount = Math.min(remaining, amount);
    const payId = createClientSideId('pay');
    const receiptNumber = generateClientReceiptNumber();
    const method = VALID_INVOICE_PAYMENT_METHODS.has(input.method) ? input.method : 'cash';
    const paymentDate = clampString(input.paymentDate, 20) || nowIso.slice(0, 10);
    const reference = clampString(input.reference || '', 120);
    const note = clampString(input.note || '', 500);

    const { error: insErr } = await supabase.from('invoice_payments').insert({
      id: payId,
      user_id: uid,
      invoice_id: invoiceId,
      client_id: inv.client_id || '',
      receipt_number: receiptNumber,
      amount: safeAmount,
      payment_date: paymentDate,
      method,
      reference,
      note,
      created_by_uid: actorUid,
      created_by_name: creatorName,
      created_at: nowIso,
    });
    if (insErr) handleSupabaseError(insErr, OperationType.CREATE, 'invoice_payments');

    const nextPaid = Math.min(totalAmount, roundMoney(currentPaid + safeAmount));
    const nextStatus: InvoiceStatus = nextPaid >= totalAmount && totalAmount > 0 ? 'paid' : 'partial';

    const { error: updErr } = await supabase
      .from('invoices')
      .update({ paid_amount: nextPaid, status: nextStatus, updated_at: nowIso })
      .eq('id', invoiceId);
    if (updErr) handleSupabaseError(updErr, OperationType.UPDATE, `invoices/${invoiceId}`);

    const invoice = await this.fetchSingleSupabaseInvoice(invoiceId);
    const payment: InvoicePaymentRecord = {
      id: payId,
      invoiceId,
      receiptNumber,
      amount: safeAmount,
      paymentDate,
      method,
      reference,
      note,
      createdByUserId: actorUid,
      createdByName: creatorName,
      createdAt: nowIso,
    };
    return { invoice, payment };
  }

  async recordBulkClientPayment(
    clientId: string,
    input: BulkClientPaymentInput
  ): Promise<BulkClientPaymentResult> {
    const uid = this.targetOwnerId;
    const actorUid = this.uid;
    const creatorName = clampString(this.userDisplayName || '', 120);
    const nowIso = new Date().toISOString();

    const amount = roundMoney(clampNumber(input.amount, 0, 10_000_000_000));
    if (amount <= 0) throw new Error('Payment amount must be greater than zero.');

    const { data: invRows, error: fetchErr } = await supabase
      .from('invoices')
      .select('id, client_id, invoice_number, issue_date, created_at, currency, total_amount, paid_amount, status')
      .eq('user_id', uid)
      .eq('client_id', clientId)
      .neq('status', 'draft');
    if (fetchErr) handleSupabaseError(fetchErr, OperationType.LIST, 'invoices');

    const sortedRows = (invRows || []).slice().sort((a: any, b: any) => {
      const byIssue = String(a.issue_date || '').localeCompare(String(b.issue_date || ''));
      if (byIssue !== 0) return byIssue;
      const byCreated = String(a.created_at || '').localeCompare(String(b.created_at || ''));
      if (byCreated !== 0) return byCreated;
      return String(a.invoice_number || '').localeCompare(String(b.invoice_number || ''));
    });

    if (sortedRows.length === 0) {
      throw new Error('No open due invoices found for this customer.');
    }

    const targetCurrency = (input.currency || sortedRows[0].currency || 'BDT').toUpperCase();
    const currencyMatched = sortedRows.filter(
      (r: any) => String(r.currency || 'BDT').toUpperCase() === targetCurrency
    );
    const matchedIds = currencyMatched.map((r: any) => r.id);
    if (matchedIds.length === 0) {
      throw new Error('No open due invoices found for this customer in this currency.');
    }

    const { data: allPayRows, error: payFetchErr } = await supabase
      .from('invoice_payments')
      .select('invoice_id, amount')
      .in('invoice_id', matchedIds);
    if (payFetchErr) handleSupabaseError(payFetchErr, OperationType.LIST, 'invoice_payments');

    const paySumByInvoice = new Map<string, { sum: number; count: number }>();
    for (const row of allPayRows || []) {
      const prev = paySumByInvoice.get(row.invoice_id) || { sum: 0, count: 0 };
      prev.sum = roundMoney(prev.sum + Number(row.amount || 0));
      prev.count += 1;
      paySumByInvoice.set(row.invoice_id, prev);
    }

    const openCandidates: Array<{
      inv: any;
      totalAmount: number;
      currentPaid: number;
      remaining: number;
    }> = [];

    for (const inv of currencyMatched) {
      const totalAmount = Math.max(0, roundMoney(Number(inv.total_amount || 0)));
      const payStat = paySumByInvoice.get(inv.id);
      const currentPaid =
        payStat && payStat.count > 0
          ? payStat.sum
          : Math.min(totalAmount, Math.max(0, roundMoney(Number(inv.paid_amount || 0))));
      const remaining = Math.max(0, roundMoney(totalAmount - currentPaid));
      if (remaining > 0) {
        openCandidates.push({ inv, totalAmount, currentPaid, remaining });
      }
    }

    const totalRemainingDue = roundMoney(
      openCandidates.reduce((sum, item) => sum + item.remaining, 0)
    );
    if (totalRemainingDue <= 0) {
      throw new Error('All open invoices for this customer are already fully paid.');
    }
    if (amount > totalRemainingDue + 0.01) {
      throw new Error('Payment amount exceeds total remaining due across open invoices.');
    }

    const receiptNumber = generateClientReceiptNumber();
    const method = VALID_INVOICE_PAYMENT_METHODS.has(input.method) ? input.method : 'cash';
    const paymentDate = clampString(input.paymentDate, 20) || nowIso.slice(0, 10);
    const reference = clampString(input.reference || '', 120);
    const note = clampString(input.note || '', 500);

    let leftToAllocate = Math.min(totalRemainingDue, amount);
    const insertRows: any[] = [];
    const invoiceUpdates: Array<{ id: string; paid_amount: number; status: InvoiceStatus }> = [];
    const createdPayments: InvoicePaymentRecord[] = [];
    let totalAllocated = 0;

    for (const item of openCandidates) {
      if (leftToAllocate <= 0.001) break;
      const alloc = roundMoney(Math.min(item.remaining, leftToAllocate));
      if (alloc <= 0) continue;

      const payId = createClientSideId('pay');
      const nextPaid = Math.min(item.totalAmount, roundMoney(item.currentPaid + alloc));
      const nextStatus: InvoiceStatus =
        nextPaid >= item.totalAmount && item.totalAmount > 0 ? 'paid' : 'partial';

      insertRows.push({
        id: payId,
        user_id: uid,
        invoice_id: item.inv.id,
        client_id: item.inv.client_id || clientId,
        receipt_number: receiptNumber,
        amount: alloc,
        payment_date: paymentDate,
        method,
        reference,
        note,
        created_by_uid: actorUid,
        created_by_name: creatorName,
        created_at: nowIso,
      });

      invoiceUpdates.push({ id: item.inv.id, paid_amount: nextPaid, status: nextStatus });
      createdPayments.push({
        id: payId,
        invoiceId: item.inv.id,
        receiptNumber,
        amount: alloc,
        paymentDate,
        method,
        reference,
        note,
        createdByUserId: actorUid,
        createdByName: creatorName,
        createdAt: nowIso,
      });

      totalAllocated = roundMoney(totalAllocated + alloc);
      leftToAllocate = roundMoney(leftToAllocate - alloc);
    }

    const { error: insErr } = await supabase.from('invoice_payments').insert(insertRows);
    if (insErr) handleSupabaseError(insErr, OperationType.CREATE, 'invoice_payments');

    await Promise.all(
      invoiceUpdates.map(async (upd) => {
        const { error: updErr } = await supabase
          .from('invoices')
          .update({ paid_amount: upd.paid_amount, status: upd.status, updated_at: nowIso })
          .eq('id', upd.id);
        if (updErr) handleSupabaseError(updErr, OperationType.UPDATE, `invoices/${upd.id}`);
      })
    );

    const updatedInvoices = await Promise.all(
      invoiceUpdates.map((upd) => this.fetchSingleSupabaseInvoice(upd.id))
    );

    return {
      receiptNumber,
      totalAmount: totalAllocated,
      invoices: updatedInvoices,
      payments: createdPayments,
    };
  }

  async deleteInvoicePayment(
    invoiceId: string,
    paymentId: string
  ): Promise<{ invoice: InvoiceRecord; updatedInvoices: InvoiceRecord[] }> {
    const uid = this.targetOwnerId;
    const nowIso = new Date().toISOString();

    const { data: targetPay } = await supabase
      .from('invoice_payments')
      .select('id, invoice_id, client_id, receipt_number')
      .eq('id', paymentId)
      .eq('invoice_id', invoiceId)
      .maybeSingle();

    const affectedInvoiceIds = new Set<string>([invoiceId]);
    let deleteSharedReceipt = false;

    if (targetPay?.receipt_number && targetPay?.client_id) {
      const { data: siblings } = await supabase
        .from('invoice_payments')
        .select('id, invoice_id')
        .eq('user_id', uid)
        .eq('client_id', targetPay.client_id)
        .eq('receipt_number', targetPay.receipt_number);
      if (siblings && siblings.length > 1) {
        deleteSharedReceipt = true;
        for (const sib of siblings) {
          if (sib.invoice_id) affectedInvoiceIds.add(sib.invoice_id);
        }
      }
    }

    if (deleteSharedReceipt && targetPay?.receipt_number && targetPay?.client_id) {
      const { error: delErr } = await supabase
        .from('invoice_payments')
        .delete()
        .eq('user_id', uid)
        .eq('client_id', targetPay.client_id)
        .eq('receipt_number', targetPay.receipt_number);
      if (delErr) handleSupabaseError(delErr, OperationType.DELETE, `invoice_payments/${paymentId}`);
    } else {
      const { error: delErr } = await supabase
        .from('invoice_payments')
        .delete()
        .eq('id', paymentId)
        .eq('invoice_id', invoiceId);
      if (delErr) handleSupabaseError(delErr, OperationType.DELETE, `invoice_payments/${paymentId}`);
    }

    const updatedInvoices: InvoiceRecord[] = [];
    for (const invId of affectedInvoiceIds) {
      const { data: inv, error: fetchErr } = await supabase
        .from('invoices')
        .select('id, total_amount, status')
        .eq('id', invId)
        .single();
      if (fetchErr) handleSupabaseError(fetchErr, OperationType.GET, `invoices/${invId}`);

      const { data: payRows } = await supabase
        .from('invoice_payments')
        .select('amount')
        .eq('invoice_id', invId);
      const totalAmount = Math.max(0, roundMoney(Number(inv.total_amount || 0)));
      const nextPaid = Math.min(
        totalAmount,
        roundMoney((payRows || []).reduce((acc: number, p: any) => acc + Number(p.amount || 0), 0))
      );
      const nextStatus: InvoiceStatus =
        inv.status === 'draft'
          ? 'draft'
          : nextPaid >= totalAmount && totalAmount > 0
            ? 'paid'
            : nextPaid > 0
              ? 'partial'
              : 'unpaid';

      const { error: updErr } = await supabase
        .from('invoices')
        .update({ paid_amount: nextPaid, status: nextStatus, updated_at: nowIso })
        .eq('id', invId);
      if (updErr) handleSupabaseError(updErr, OperationType.UPDATE, `invoices/${invId}`);

      updatedInvoices.push(await this.fetchSingleSupabaseInvoice(invId));
    }

    const primaryInvoice = updatedInvoices.find((inv) => inv.id === invoiceId) || updatedInvoices[0];
    return { invoice: primaryInvoice, updatedInvoices };
  }

  async updateInvoiceTemplate(id: string, templateId: TemplateId) {
    const { error } = await supabase
      .from('invoices')
      .update({ template_id: templateId, updated_at: new Date().toISOString() })
      .eq('id', id);
    if (error) handleSupabaseError(error, OperationType.UPDATE, `invoices/${id}`);
  }

  async deleteInvoice(id: string) {
    await this.syncInvoiceInventoryStock(id, null, 'deleted').catch(() => {});
    const { error } = await supabase.from('invoices').delete().eq('id', id);
    if (error) handleSupabaseError(error, OperationType.DELETE, `invoices/${id}`);
  }

  async updateSettings(input: {
    name: string;
    mobileNumber?: string;
    defaultCurrency: CurrencyCode;
    defaultTemplate: TemplateId;
    invoicePrefix: string;
    defaultTaxRate: number;
    whatsappMessageTemplate?: string;
  }): Promise<UserAccount> {
    const uid = this.uid;
    const nextName = clampString(input.name, 120);
    const nextMobile = clampString(input.mobileNumber || '', 30);
    const nextPrefix = clampString(input.invoicePrefix, 20) || 'INV-';
    const nextTax = clampNumber(input.defaultTaxRate, 0, 100);
    const nextWaMsg =
      typeof input.whatsappMessageTemplate === 'string'
        ? input.whatsappMessageTemplate.trim().slice(0, 1000)
        : '';

    const { error } = await supabase
      .from('workspace_users')
      .update({
        name: nextName,
        mobile_number: nextMobile,
        default_currency: input.defaultCurrency,
        default_template: input.defaultTemplate,
        invoice_prefix: nextPrefix,
        default_tax_rate: nextTax,
        whatsapp_message_template: nextWaMsg,
        updated_at: new Date().toISOString(),
      })
      .eq('id', uid);

    if (error) handleSupabaseError(error, OperationType.UPDATE, `workspace_users/${uid}`);

    this.userDisplayName = nextName;
    return {
      id: uid,
      name: nextName,
      mobileNumber: nextMobile,
      email: this.currentEmail || undefined,
      authMode: 'supabase',
      role: this.userRole,
      dataScope: this.userDataScope,
      status: 'active',
      cloudLinked: true,
      googleLinked: true,
      workspaceOwnerId: this.targetOwnerId,
      workspaceOwnerName: nextName,
      defaultCurrency: input.defaultCurrency,
      defaultTemplate: input.defaultTemplate,
      invoicePrefix: nextPrefix,
      defaultTaxRate: nextTax,
      whatsappMessageTemplate: nextWaMsg,
    };
  }

  async seedSampleData(defaultCurrency: CurrencyCode) {
    const uid = this.targetOwnerId;
    const actorUid = this.uid;
    const { generateBengaliDemoDataset } = await import('./demoData');
    const dataset = generateBengaliDemoDataset(defaultCurrency, 100);
    const profileIds = new Map<string, string>();
    const clientIds = new Map<string, string>();
    const nowIso = new Date().toISOString();

    const profileRows = dataset.profiles.map((p) => {
      const id = createClientSideId('prf');
      profileIds.set(p.key, id);
      return {
        id,
        user_id: uid,
        name: clampString(p.name, 140),
        address: clampString(p.address, 400),
        phone_number: clampString(p.phoneNumber, 40),
        email: clampString(p.email, 160),
        tax_id: clampString(p.taxId, 80),
        payment_notes: clampString(p.paymentNotes, 600),
        created_at: nowIso,
        updated_at: nowIso,
      };
    });

    const clientRows = dataset.clients.map((c) => {
      const id = createClientSideId('cli');
      clientIds.set(c.key, id);
      return {
        id,
        user_id: uid,
        name: clampString(c.name, 140),
        address: clampString(c.address, 400),
        phone_number: clampString(c.phoneNumber, 40),
        email: clampString(c.email, 160),
        notes: clampString(c.notes, 600),
        created_at: nowIso,
        updated_at: nowIso,
      };
    });

    const itemIds = new Map<string, string>();
    const itemRows = dataset.items.map((it) => {
      const id = createClientSideId('itm');
      itemIds.set(it.key, id);
      return {
        id,
        user_id: uid,
        name: clampString(it.name, 160),
        description: clampString(it.description, 500),
        unit_price: clampNumber(it.unitPrice, 0, 1_000_000_000),
        unit_label: clampString(it.unitLabel, 40) || 'ইউনিট',
        sku: clampString(it.sku || '', 60),
        category: clampString(it.category || '', 80),
        cost_price: clampNumber(it.costPrice ?? 0, 0, 1_000_000_000),
        stock_qty: clampNumber(it.stockQty ?? 0, -1_000_000, 1_000_000_000),
        low_stock_alert: clampNumber(it.lowStockAlert ?? 5, 0, 1_000_000),
        track_stock: Boolean(it.trackStock),
        created_at: nowIso,
        updated_at: nowIso,
      };
    });

    const [pErr, cErr, iErr] = await Promise.all([
      supabase.from('profiles').insert(profileRows).then((r) => r.error),
      supabase.from('clients').insert(clientRows).then((r) => r.error),
      supabase.from('items').insert(itemRows).then((r) => r.error),
    ]);
    if (pErr) handleSupabaseError(pErr, OperationType.WRITE, 'profiles');
    if (cErr) handleSupabaseError(cErr, OperationType.WRITE, 'clients');
    if (iErr) handleSupabaseError(iErr, OperationType.WRITE, 'items');

    const invoiceRows: any[] = [];
    const lineRows: any[] = [];

    for (const inv of dataset.invoices) {
      const invoiceId = createClientSideId('inv');
      invoiceRows.push({
        id: invoiceId,
        user_id: uid,
        invoice_number: clampString(inv.invoiceNumber, 60),
        doc_type: inv.docType,
        client_id: clientIds.get(inv.clientKey)!,
        client_name: clampString(inv.clientName, 140),
        profile_id: profileIds.get(inv.profileKey)!,
        profile_name: clampString(inv.profileName, 140),
        issue_date: clampString(inv.issueDate, 20),
        due_date: clampString(inv.dueDate, 20),
        currency: inv.currency,
        status: inv.status,
        template_id: inv.templateId,
        subtotal: inv.subtotal,
        tax_rate: inv.taxRate,
        tax_amount: inv.taxAmount,
        discount_amount: inv.discountAmount,
        total_amount: inv.totalAmount,
        paid_amount: inv.status === 'paid' ? inv.totalAmount : 0,
        notes: clampString(inv.notes, 1000),
        share_token: generateClientShareToken(),
        created_by_uid: actorUid,
        created_by_email: this.currentEmail,
        created_by_name: '',
        created_at: nowIso,
        updated_at: nowIso,
      });

      inv.lineItems.forEach((li, sortIdx) => {
        lineRows.push({
          id: createClientSideId('lin'),
          user_id: uid,
          invoice_id: invoiceId,
          item_id: itemIds.get(li.itemKey) || null,
          name: clampString(li.name, 160),
          description: clampString(li.description, 400),
          quantity: li.quantity,
          unit_price: li.unitPrice,
          line_total: li.lineTotal,
          sort_order: sortIdx,
          created_at: nowIso,
          updated_at: nowIso,
        });
      });
    }

    for (let i = 0; i < invoiceRows.length; i += 50) {
      const { error } = await supabase.from('invoices').insert(invoiceRows.slice(i, i + 50));
      if (error) handleSupabaseError(error, OperationType.WRITE, 'invoices');
    }
    for (let i = 0; i < lineRows.length; i += 200) {
      const { error } = await supabase.from('invoice_line_items').insert(lineRows.slice(i, i + 200));
      if (error) handleSupabaseError(error, OperationType.WRITE, 'invoice_line_items');
    }

    const movementRows = (dataset.inventoryMovements || [])
      .map((m) => {
        const mappedItemId = itemIds.get(m.itemKey);
        const itemObj = dataset.items.find((it) => it.key === m.itemKey);
        if (!mappedItemId || !itemObj) return null;
        return {
          id: createClientSideId('mov'),
          user_id: uid,
          item_id: mappedItemId,
          item_name: itemObj.name,
          movement_type: m.movementType,
          quantity_delta: m.quantityDelta,
          unit_cost: m.unitCost,
          total_cost: roundMoney(Math.abs(m.quantityDelta) * m.unitCost),
          balance_after: Number(itemObj.stockQty || 0),
          reference_type: 'manual',
          reference_id: '',
          reference_label: m.referenceLabel,
          note: m.note,
          movement_date: m.movementDate,
          created_by_uid: actorUid,
          created_by_name: '',
          created_at: nowIso,
        };
      })
      .filter(Boolean);
    if (movementRows.length > 0) {
      await supabase.from('inventory_movements').insert(movementRows as any[]);
    }

    const accRows = (dataset.accountingEntries || []).map((a) => ({
      id: createClientSideId('acc'),
      user_id: uid,
      entry_type: a.entryType,
      category: a.category,
      title: a.title,
      amount: a.amount,
      currency: a.currency,
      payment_method: a.paymentMethod,
      entry_date: a.entryDate,
      reference: a.reference,
      party_name: a.partyName,
      note: a.note,
      linked_item_id: null,
      linked_movement_id: null,
      created_by_uid: actorUid,
      created_by_name: '',
      created_at: nowIso,
      updated_at: nowIso,
    }));
    if (accRows.length > 0) {
      await supabase.from('accounting_entries').insert(accRows);
    }
  }

  async resetAllData() {
    const uid = this.uid;
    const [invRes, cRes, pRes, iRes] = await Promise.all([
      supabase.from('invoices').delete().eq('user_id', uid),
      supabase.from('clients').delete().eq('user_id', uid),
      supabase.from('profiles').delete().eq('user_id', uid),
      supabase.from('items').delete().eq('user_id', uid),
      supabase.from('inventory_movements').delete().eq('user_id', uid),
      supabase.from('accounting_entries').delete().eq('user_id', uid),
    ]);
    if (invRes.error) handleSupabaseError(invRes.error, OperationType.DELETE, 'invoices');
    if (cRes.error) handleSupabaseError(cRes.error, OperationType.DELETE, 'clients');
    if (pRes.error) handleSupabaseError(pRes.error, OperationType.DELETE, 'profiles');
    if (iRes.error) handleSupabaseError(iRes.error, OperationType.DELETE, 'items');
  }

  async restoreBackup(payload: Partial<WorkspaceBackupPayload>) {
    const uid = this.targetOwnerId;
    const actorUid = this.uid;
    const rawProfiles = Array.isArray(payload.profiles) ? payload.profiles.slice(0, 500) : [];
    const rawClients = Array.isArray(payload.clients) ? payload.clients.slice(0, 2000) : [];
    const rawItems = Array.isArray(payload.items) ? payload.items.slice(0, 2000) : [];
    const rawInvoices = Array.isArray(payload.invoices) ? payload.invoices.slice(0, 2000) : [];

    if (
      rawProfiles.length === 0 &&
      rawClients.length === 0 &&
      rawItems.length === 0 &&
      rawInvoices.length === 0
    ) {
      throw new Error('Backup file does not contain any records.');
    }

    const nowIso = new Date().toISOString();
    const profileMap = new Map<string, { id: string; name: string }>();
    const clientMap = new Map<string, { id: string; name: string }>();
    const profileRows: any[] = [];
    const clientRows: any[] = [];
    const itemRows: any[] = [];

    for (const p of rawProfiles) {
      const name = clampString(p?.name, 140);
      if (!name) continue;
      const newId = createClientSideId('prf');
      if (p?.id) profileMap.set(String(p.id), { id: newId, name });
      profileRows.push({
        id: newId,
        user_id: uid,
        name,
        address: clampString(p?.address, 400),
        phone_number: clampString(p?.phoneNumber, 40),
        email: clampString(p?.email, 160),
        tax_id: clampString(p?.taxId, 80),
        payment_notes: clampString(p?.paymentNotes, 600),
        created_at: nowIso,
        updated_at: nowIso,
      });
    }

    for (const c of rawClients) {
      const name = clampString(c?.name, 140);
      if (!name) continue;
      const newId = createClientSideId('cli');
      if (c?.id) clientMap.set(String(c.id), { id: newId, name });
      clientRows.push({
        id: newId,
        user_id: uid,
        name,
        address: clampString(c?.address, 400),
        phone_number: clampString(c?.phoneNumber, 40),
        email: clampString(c?.email, 160),
        notes: clampString(c?.notes, 600),
        created_at: nowIso,
        updated_at: nowIso,
      });
    }

    const itemMap = new Map<string, string>();
    for (const it of rawItems) {
      const name = clampString(it?.name, 160);
      if (!name) continue;
      const newId = createClientSideId('itm');
      if (it?.id) itemMap.set(String(it.id), newId);
      itemRows.push({
        id: newId,
        user_id: uid,
        name,
        description: clampString(it?.description, 500),
        unit_price: clampNumber(it?.unitPrice, 0, 1_000_000_000),
        unit_label: clampString(it?.unitLabel, 40) || 'Unit',
        sku: clampString(it?.sku || '', 60),
        category: clampString(it?.category || '', 80),
        cost_price: clampNumber(it?.costPrice ?? 0, 0, 1_000_000_000),
        stock_qty: clampNumber(it?.stockQty ?? 0, -1_000_000, 1_000_000_000),
        low_stock_alert: clampNumber(it?.lowStockAlert ?? 5, 0, 1_000_000),
        track_stock: Boolean(it?.trackStock),
        created_at: nowIso,
        updated_at: nowIso,
      });
    }

    const invoiceRows: any[] = [];
    const lineRows: any[] = [];
    const paymentRows: any[] = [];

    for (const inv of rawInvoices) {
      const invoiceNumber = clampString(inv?.invoiceNumber, 60);
      if (!invoiceNumber || !Array.isArray(inv?.lineItems) || inv.lineItems.length === 0) continue;

      let mappedClient = clientMap.get(String(inv.clientId || ''));
      if (!mappedClient) {
        const fallbackName = clampString(inv.clientName, 140) || 'Restored Client';
        const fallbackKey = `fallback_c_${fallbackName}`;
        mappedClient = clientMap.get(fallbackKey);
        if (!mappedClient) {
          const newId = createClientSideId('cli');
          mappedClient = { id: newId, name: fallbackName };
          clientMap.set(fallbackKey, mappedClient);
          clientRows.push({
            id: newId,
            user_id: uid,
            name: fallbackName,
            address: '',
            phone_number: '',
            email: '',
            notes: '',
            created_at: nowIso,
            updated_at: nowIso,
          });
        }
      }

      let mappedProfile = profileMap.get(String(inv.profileId || ''));
      if (!mappedProfile) {
        const fallbackName = clampString(inv.profileName, 140) || 'Restored Business';
        const fallbackKey = `fallback_p_${fallbackName}`;
        mappedProfile = profileMap.get(fallbackKey);
        if (!mappedProfile) {
          const newId = createClientSideId('prf');
          mappedProfile = { id: newId, name: fallbackName };
          profileMap.set(fallbackKey, mappedProfile);
          profileRows.push({
            id: newId,
            user_id: uid,
            name: fallbackName,
            address: '',
            phone_number: '',
            email: '',
            tax_id: '',
            payment_notes: '',
            created_at: nowIso,
            updated_at: nowIso,
          });
        }
      }

      const cleanedLines = inv.lineItems
        .map((li) => {
          const quantity = clampNumber(li.quantity, 0.01, 1_000_000);
          const unitPrice = clampNumber(li.unitPrice, 0, 1_000_000_000);
          const mappedItemId = li.itemId ? itemMap.get(String(li.itemId)) || null : null;
          return {
            itemId: mappedItemId,
            name: clampString(li.name, 160),
            description: clampString(li.description, 400),
            quantity,
            unitPrice,
            lineTotal: Math.round(quantity * unitPrice * 100) / 100,
          };
        })
        .filter((li) => li.name.length > 0);
      if (cleanedLines.length === 0) continue;

      const subtotal =
        Math.round(cleanedLines.reduce((sum, li) => sum + li.lineTotal, 0) * 100) / 100;
      const taxRate = clampNumber(inv.taxRate, 0, 100);
      const taxAmount = Math.round(subtotal * (taxRate / 100) * 100) / 100;
      const discountAmount = clampNumber(inv.discountAmount, 0, 10_000_000_000);
      const totalAmount = Math.max(0, Math.round((subtotal + taxAmount - discountAmount) * 100) / 100);
      const invoiceId = createClientSideId('inv');
      const issueDate = clampString(inv.issueDate, 20) || nowIso.slice(0, 10);
      const dueDate = clampString(inv.dueDate, 20) || issueDate;
      const rawStatus = ['paid', 'partial', 'unpaid', 'draft'].includes(inv.status) ? inv.status : 'unpaid';
      const rawPayments = Array.isArray(inv.payments) ? inv.payments : [];
      const sumPayments = roundMoney(
        rawPayments.reduce((acc, p) => acc + clampNumber(p?.amount, 0, 10_000_000_000), 0)
      );
      const paidAmount =
        rawPayments.length > 0
          ? Math.min(totalAmount, sumPayments)
          : typeof inv.paidAmount === 'number'
            ? Math.min(totalAmount, roundMoney(clampNumber(inv.paidAmount, 0, totalAmount)))
            : rawStatus === 'paid'
              ? totalAmount
              : 0;
      const status: InvoiceStatus =
        rawStatus === 'draft'
          ? 'draft'
          : paidAmount >= totalAmount && totalAmount > 0
            ? 'paid'
            : paidAmount > 0
              ? 'partial'
              : rawStatus === 'paid'
                ? 'paid'
                : 'unpaid';

      invoiceRows.push({
        id: invoiceId,
        user_id: uid,
        invoice_number: invoiceNumber,
        doc_type: inv.docType === 'estimate' ? 'estimate' : 'invoice',
        client_id: mappedClient.id,
        client_name: mappedClient.name,
        profile_id: mappedProfile.id,
        profile_name: mappedProfile.name,
        issue_date: issueDate,
        due_date: dueDate,
        currency: ['BDT', 'USD', 'EUR', 'GBP'].includes(inv.currency) ? inv.currency : 'BDT',
        status,
        template_id: ['classic', 'modern', 'executive'].includes(inv.templateId)
          ? inv.templateId
          : 'classic',
        subtotal,
        tax_rate: taxRate,
        tax_amount: taxAmount,
        discount_amount: discountAmount,
        total_amount: totalAmount,
        paid_amount: paidAmount,
        notes: clampString(inv.notes, 1000),
        share_token:
          inv.shareToken && /^[a-zA-Z0-9_-]{12,64}$/.test(String(inv.shareToken))
            ? String(inv.shareToken)
            : generateClientShareToken(),
        created_by_uid: actorUid,
        created_by_email: this.currentEmail,
        created_by_name: clampString(inv.createdByName, 120),
        created_at: nowIso,
        updated_at: nowIso,
      });

      cleanedLines.forEach((li, sortIdx) => {
        lineRows.push({
          id: createClientSideId('lin'),
          user_id: uid,
          invoice_id: invoiceId,
          item_id: li.itemId,
          name: li.name,
          description: li.description,
          quantity: li.quantity,
          unit_price: li.unitPrice,
          line_total: li.lineTotal,
          sort_order: sortIdx,
          created_at: nowIso,
          updated_at: nowIso,
        });
      });

      for (const py of rawPayments) {
        const amt = roundMoney(clampNumber(py?.amount, 0, 10_000_000_000));
        if (amt <= 0) continue;
        paymentRows.push({
          id: createClientSideId('pay'),
          user_id: uid,
          invoice_id: invoiceId,
          client_id: mappedClient.id,
          receipt_number: clampString(py?.receiptNumber, 60) || generateClientReceiptNumber(),
          amount: amt,
          payment_date: clampString(py?.paymentDate, 20) || issueDate,
          method: VALID_INVOICE_PAYMENT_METHODS.has(py?.method) ? py.method : 'cash',
          reference: clampString(py?.reference, 120),
          note: clampString(py?.note, 500),
          created_by_uid: actorUid,
          created_by_name: clampString(py?.createdByName, 120),
          created_at: py?.createdAt || nowIso,
        });
      }
    }

    if (profileRows.length > 0) {
      const { error } = await supabase.from('profiles').insert(profileRows);
      if (error) handleSupabaseError(error, OperationType.WRITE, 'profiles');
    }
    if (clientRows.length > 0) {
      const { error } = await supabase.from('clients').insert(clientRows);
      if (error) handleSupabaseError(error, OperationType.WRITE, 'clients');
    }
    if (itemRows.length > 0) {
      const { error } = await supabase.from('items').insert(itemRows);
      if (error) handleSupabaseError(error, OperationType.WRITE, 'items');
    }
    for (let i = 0; i < invoiceRows.length; i += 50) {
      const { error } = await supabase.from('invoices').insert(invoiceRows.slice(i, i + 50));
      if (error) handleSupabaseError(error, OperationType.WRITE, 'invoices');
    }
    for (let i = 0; i < lineRows.length; i += 200) {
      const { error } = await supabase.from('invoice_line_items').insert(lineRows.slice(i, i + 200));
      if (error) handleSupabaseError(error, OperationType.WRITE, 'invoice_line_items');
    }
    for (let i = 0; i < paymentRows.length; i += 200) {
      await supabase.from('invoice_payments').insert(paymentRows.slice(i, i + 200));
    }

    const rawMovements = Array.isArray(payload.inventoryMovements)
      ? payload.inventoryMovements.slice(0, 5000)
      : [];
    const movementMap = new Map<string, string>();
    const restoredMovements = rawMovements
      .map((m) => {
        const mappedItemId = m?.itemId ? itemMap.get(String(m.itemId)) || null : null;
        if (!mappedItemId) return null;
        const newId = createClientSideId('mov');
        if (m?.id) movementMap.set(String(m.id), newId);
        return {
          id: newId,
          user_id: uid,
          item_id: mappedItemId,
          item_name: clampString(m?.itemName, 160),
          movement_type: VALID_MOVEMENT_TYPES.has(m?.movementType as InventoryMovementType)
            ? m.movementType
            : 'adjustment',
          quantity_delta: Number(m?.quantityDelta || 0),
          unit_cost: clampNumber(m?.unitCost ?? 0, 0, 1_000_000_000),
          total_cost: clampNumber(
            m?.totalCost ?? Math.abs(Number(m?.quantityDelta || 0)) * Number(m?.unitCost || 0),
            0,
            1_000_000_000
          ),
          balance_after: Number(m?.balanceAfter || 0),
          reference_type: VALID_REFERENCE_TYPES.has(m?.referenceType as InventoryReferenceType)
            ? m.referenceType
            : 'manual',
          reference_id: '',
          reference_label: clampString(m?.referenceLabel || '', 120),
          note: clampString(m?.note || '', 500),
          movement_date: clampString(m?.movementDate || nowIso.slice(0, 10), 20),
          created_by_uid: actorUid,
          created_by_name: clampString(m?.createdByName || '', 120),
          created_at: m?.createdAt || nowIso,
        };
      })
      .filter(Boolean);
    for (let i = 0; i < restoredMovements.length; i += 200) {
      await supabase.from('inventory_movements').insert(restoredMovements.slice(i, i + 200) as any[]);
    }

    const rawAcc = Array.isArray(payload.accountingEntries)
      ? payload.accountingEntries.slice(0, 5000)
      : [];
    const restoredAcc = rawAcc
      .map((a) => {
        const title = clampString(a?.title, 180);
        if (!title) return null;
        return {
          id: createClientSideId('acc'),
          user_id: uid,
          entry_type: VALID_ACCOUNTING_ENTRY_TYPES.has(a?.entryType as AccountingEntryType)
            ? a.entryType
            : 'expense',
          category: clampString(a?.category, 80) || 'General',
          title,
          amount: roundMoney(clampNumber(a?.amount, 0.01, 10_000_000_000)),
          currency: (['BDT', 'USD', 'EUR', 'GBP'].includes(a?.currency as any)
            ? a.currency
            : 'BDT') as CurrencyCode,
          payment_method: VALID_INVOICE_PAYMENT_METHODS.has(a?.paymentMethod as InvoicePaymentMethod)
            ? a.paymentMethod
            : 'cash',
          entry_date: clampString(a?.entryDate || nowIso.slice(0, 10), 20),
          reference: clampString(a?.reference || '', 120),
          party_name: clampString(a?.partyName || '', 140),
          note: clampString(a?.note || '', 600),
          linked_item_id: a?.linkedItemId ? itemMap.get(String(a.linkedItemId)) || null : null,
          linked_movement_id: a?.linkedMovementId ? movementMap.get(String(a.linkedMovementId)) || null : null,
          created_by_uid: actorUid,
          created_by_name: clampString(a?.createdByName || '', 120),
          created_at: a?.createdAt || nowIso,
          updated_at: nowIso,
        };
      })
      .filter(Boolean);
    for (let i = 0; i < restoredAcc.length; i += 200) {
      await supabase.from('accounting_entries').insert(restoredAcc.slice(i, i + 200) as any[]);
    }

    return {
      ok: true,
      counts: {
        profiles: profileRows.length,
        clients: clientRows.length,
        items: itemRows.length,
        invoices: invoiceRows.length,
      },
    };
  }

  async applyMergedFromServer(
    serverData: SyncWorkspaceResponse,
    currentCloud: {
      profiles: BusinessProfile[];
      clients: ClientRecord[];
      items: CatalogItem[];
      invoices: InvoiceRecord[];
      staff: StaffMember[];
      inventoryMovements?: InventoryMovementRecord[];
      accountingEntries?: AccountingEntryRecord[];
    },
    ownerName: string
  ): Promise<{ pulledToCloud: number; deletedFromCloud: number }> {
    const uid = this.targetOwnerId;
    const myUid = this.uid;
    const isOwner = this.userRole === 'owner';
    const canManage = this.userRole === 'owner' || this.userRole === 'manager';
    const myEmail = this.currentEmail;
    const safeOwnerName = clampString(ownerName || 'Workspace Owner', 120) || 'Workspace Owner';

    const cloudProfiles = new Map(currentCloud.profiles.map((p) => [p.id, p]));
    const cloudClients = new Map(currentCloud.clients.map((c) => [c.id, c]));
    const cloudItems = new Map(currentCloud.items.map((it) => [it.id, it]));
    const cloudInvoices = new Map(currentCloud.invoices.map((inv) => [inv.id, inv]));
    const cloudStaff = new Map(currentCloud.staff.map((st) => [st.id, st]));
    const cloudMovements = new Map((currentCloud.inventoryMovements || []).map((m) => [m.id, m]));
    const cloudAccounting = new Map((currentCloud.accountingEntries || []).map((a) => [a.id, a]));

    let pulledToCloud = 0;
    let deletedFromCloud = 0;
    const CLOCK_SKEW_MS = 2000;
    const nowIso = new Date().toISOString();

    if (canManage) {
      for (const p of serverData.profiles) {
        const existing = cloudProfiles.get(p.id);
        const srvMs = parseIsoMs(p.updatedAt || p.createdAt);
        const cldMs = existing ? parseIsoMs(existing.updatedAt || existing.createdAt) : 0;
        const row = {
          id: p.id,
          user_id: uid,
          name: clampString(p.name, 140),
          address: clampString(p.address, 400),
          phone_number: clampString(p.phoneNumber, 40),
          email: clampString(p.email, 160),
          tax_id: clampString(p.taxId, 80),
          payment_notes: clampString(p.paymentNotes, 600),
          updated_at: nowIso,
        };
        if (!row.name) continue;
        if (!existing || srvMs > cldMs + CLOCK_SKEW_MS) {
          const { error } = await supabase
            .from('profiles')
            .upsert({ ...row, created_at: existing?.createdAt || p.createdAt || nowIso });
          if (!error) {
            cloudProfiles.set(p.id, p);
            pulledToCloud += 1;
          }
        }
      }
    }

    for (const c of serverData.clients) {
      const existing = cloudClients.get(c.id);
      const srvMs = parseIsoMs(c.updatedAt || c.createdAt);
      const cldMs = existing ? parseIsoMs(existing.updatedAt || existing.createdAt) : 0;
      const row = {
        id: c.id,
        user_id: uid,
        name: clampString(c.name, 140),
        address: clampString(c.address, 400),
        phone_number: clampString(c.phoneNumber, 40),
        email: clampString(c.email, 160),
        notes: clampString(c.notes, 600),
        portal_token: clampString(
          c.portalToken || existing?.portalToken || generateClientShareToken(),
          64
        ),
        updated_at: nowIso,
      };
      if (!row.name) continue;
      if (!existing || srvMs > cldMs + CLOCK_SKEW_MS) {
        const { error } = await supabase
          .from('clients')
          .upsert({ ...row, created_at: existing?.createdAt || c.createdAt || nowIso });
        if (!error) {
          cloudClients.set(c.id, c);
          pulledToCloud += 1;
        }
      }
    }

    for (const it of serverData.items) {
      const existing = cloudItems.get(it.id);
      const srvMs = parseIsoMs(it.updatedAt || it.createdAt);
      const cldMs = existing ? parseIsoMs(existing.updatedAt || existing.createdAt) : 0;
      const row = {
        id: it.id,
        user_id: uid,
        name: clampString(it.name, 160),
        description: clampString(it.description, 500),
        unit_price: clampNumber(it.unitPrice, 0, 1_000_000_000),
        unit_label: clampString(it.unitLabel, 40) || 'Unit',
        sku: clampString(it.sku || '', 60),
        category: clampString(it.category || '', 80),
        cost_price: clampNumber(it.costPrice ?? 0, 0, 1_000_000_000),
        stock_qty: clampNumber(it.stockQty ?? 0, -1_000_000, 1_000_000_000),
        low_stock_alert: clampNumber(it.lowStockAlert ?? 5, 0, 1_000_000),
        track_stock: Boolean(it.trackStock),
        updated_at: nowIso,
      };
      if (!row.name) continue;
      if (!existing || srvMs > cldMs + CLOCK_SKEW_MS) {
        const { error } = await supabase
          .from('items')
          .upsert({ ...row, created_at: existing?.createdAt || it.createdAt || nowIso });
        if (!error) {
          cloudItems.set(it.id, it);
          pulledToCloud += 1;
        }
      }
    }

    for (const inv of serverData.invoices) {
      if (!cloudClients.has(inv.clientId) || !cloudProfiles.has(inv.profileId)) continue;
      if (!Array.isArray(inv.lineItems) || inv.lineItems.length === 0) continue;

      const existing = cloudInvoices.get(inv.id);
      const srvMs = parseIsoMs(inv.updatedAt || inv.createdAt);
      const cldMs = existing ? parseIsoMs(existing.updatedAt || existing.createdAt) : 0;

      if (!existing && !isOwner && inv.createdByEmail && inv.createdByEmail.toLowerCase() !== myEmail) {
        continue;
      }
      if (existing && srvMs <= cldMs + CLOCK_SKEW_MS) continue;

      const cleanedLines = inv.lineItems
        .map((li) => {
          const quantity = clampNumber(li.quantity, 0.01, 1_000_000);
          const unitPrice = clampNumber(li.unitPrice, 0, 1_000_000_000);
          return {
            id: li.id && /^[a-zA-Z0-9_-]{1,128}$/.test(li.id) ? li.id : createClientSideId('lin'),
            itemId: li.itemId && cloudItems.has(li.itemId) ? li.itemId : null,
            name: clampString(li.name, 160),
            description: clampString(li.description, 400),
            quantity,
            unitPrice,
            lineTotal: Math.round(quantity * unitPrice * 100) / 100,
          };
        })
        .filter((li) => li.name.length > 0);
      if (cleanedLines.length === 0) continue;

      const subtotal =
        Math.round(cleanedLines.reduce((sum, li) => sum + li.lineTotal, 0) * 100) / 100;
      const taxRate = clampNumber(inv.taxRate, 0, 100);
      const taxAmount = Math.round(subtotal * (taxRate / 100) * 100) / 100;
      const discountAmount = clampNumber(inv.discountAmount, 0, 10_000_000_000);
      const totalAmount = Math.max(0, Math.round((subtotal + taxAmount - discountAmount) * 100) / 100);

      const rawPaid =
        typeof inv.paidAmount === 'number'
          ? Math.min(totalAmount, Math.max(0, roundMoney(inv.paidAmount)))
          : inv.status === 'paid'
            ? totalAmount
            : 0;
      const resolvedStatus: InvoiceStatus =
        inv.status === 'draft'
          ? 'draft'
          : rawPaid >= totalAmount && totalAmount > 0
            ? 'paid'
            : rawPaid > 0
              ? 'partial'
              : inv.status === 'paid'
                ? 'paid'
                : 'unpaid';

      const invPayload = {
        id: inv.id,
        user_id: uid,
        invoice_number: clampString(inv.invoiceNumber, 60),
        doc_type: inv.docType === 'estimate' ? 'estimate' : 'invoice',
        client_id: inv.clientId,
        client_name: clampString(inv.clientName, 140),
        profile_id: inv.profileId,
        profile_name: clampString(inv.profileName, 140),
        issue_date: clampString(inv.issueDate, 20) || nowIso.slice(0, 10),
        due_date: clampString(inv.dueDate || inv.issueDate, 20) || nowIso.slice(0, 10),
        currency: ['BDT', 'USD', 'EUR', 'GBP'].includes(inv.currency) ? inv.currency : 'BDT',
        status: resolvedStatus,
        template_id: ['classic', 'modern', 'executive'].includes(inv.templateId)
          ? inv.templateId
          : 'classic',
        subtotal,
        tax_rate: taxRate,
        tax_amount: taxAmount,
        discount_amount: discountAmount,
        total_amount: totalAmount,
        paid_amount: rawPaid,
        notes: clampString(inv.notes, 1000),
        created_by_uid: existing?.createdByUserId || (isOwner ? null : myUid),
        created_by_email: existing?.createdByEmail || (isOwner ? (inv.createdByEmail || '').toLowerCase() : myEmail),
        created_by_name:
          existing?.createdByName ||
          clampString(inv.createdByName || (isOwner ? '' : this.userDisplayName), 120),
        created_at: existing?.createdAt || inv.createdAt || nowIso,
        updated_at: nowIso,
      };

      const { error: invErr } = await supabase.from('invoices').upsert(invPayload);
      if (invErr) continue;

      await supabase.from('invoice_line_items').delete().eq('invoice_id', inv.id);
      await supabase.from('invoice_line_items').insert(
        cleanedLines.map((li, sortIdx) => ({
          id: li.id,
          user_id: uid,
          invoice_id: inv.id,
          item_id: li.itemId || null,
          name: li.name,
          description: li.description,
          quantity: li.quantity,
          unit_price: li.unitPrice,
          line_total: li.lineTotal,
          sort_order: sortIdx,
          created_at: nowIso,
          updated_at: nowIso,
        }))
      );

      if (Array.isArray(inv.payments) && inv.payments.length > 0) {
        const payUpserts = inv.payments
          .filter((py) => Number(py.amount) > 0)
          .map((py) => ({
            id: py.id || createClientSideId('pay'),
            user_id: uid,
            invoice_id: inv.id,
            client_id: inv.clientId,
            receipt_number: py.receiptNumber || generateClientReceiptNumber(),
            amount: roundMoney(py.amount),
            payment_date: py.paymentDate || invPayload.issue_date,
            method: VALID_INVOICE_PAYMENT_METHODS.has(py.method) ? py.method : 'cash',
            reference: py.reference || '',
            note: py.note || '',
            created_by_uid: existing?.createdByUserId || null,
            created_by_name: py.createdByName || '',
            created_at: py.createdAt || nowIso,
          }));
        if (payUpserts.length > 0) {
          await supabase.from('invoice_payments').upsert(payUpserts);
        }
      }
      pulledToCloud += 1;
    }

    if (isOwner) {
      for (const st of serverData.staff) {
        const email = clampString(st.email, 160).toLowerCase();
        const name = clampString(st.name, 120);
        if (!email || !email.includes('@') || !name) continue;

        const existing = cloudStaff.get(st.id);
        const srvMs = parseIsoMs(st.updatedAt || st.createdAt);
        const cldMs = existing ? parseIsoMs(existing.updatedAt || existing.createdAt) : 0;
        if (existing && srvMs <= cldMs + CLOCK_SKEW_MS) continue;

        const role: StaffRole = st.role === 'manager' ? 'manager' : 'staff';
        const dataScope: DataScope = st.dataScope === 'own' ? 'own' : 'all';
        const status: StaffStatus = st.status === 'disabled' ? 'disabled' : 'active';
        const mobileNumber = clampString(st.mobileNumber, 30);
        const emailChanged = existing ? existing.email.toLowerCase() !== email : false;
        const prevStaffUid = existing?.staffUid || null;

        const { error: stErr } = await supabase.from('staff_members').upsert({
          id: st.id,
          owner_id: uid,
          owner_name: safeOwnerName,
          name,
          email,
          mobile_number: mobileNumber,
          role,
          data_scope: dataScope,
          status,
          staff_uid: emailChanged ? null : prevStaffUid,
          created_at: existing?.createdAt || st.createdAt || nowIso,
          updated_at: nowIso,
        });

        if (!stErr && prevStaffUid) {
          if (emailChanged) {
            await supabase.from('workspace_access').delete().eq('staff_uid', prevStaffUid);
          } else {
            await supabase
              .from('workspace_access')
              .update({ role, data_scope: dataScope, status, email, updated_at: nowIso })
              .eq('staff_uid', prevStaffUid);
          }
        }
        if (!stErr) pulledToCloud += 1;
      }
    }

    const delInvoices = serverData.serverDeleted.filter((d) => d.entityType === 'invoice');
    const delMovements = serverData.serverDeleted.filter((d) => d.entityType === 'inventory_movement');
    const delOthers = serverData.serverDeleted.filter(
      (d) => d.entityType !== 'invoice' && d.entityType !== 'inventory_movement'
    );

    if (canManage) {
      for (const m of serverData.inventoryMovements || []) {
        const existing = cloudMovements.get(m.id);
        const srvMs = parseIsoMs(m.createdAt);
        const cldMs = existing ? parseIsoMs(existing.createdAt) : 0;
        if (!existing || srvMs > cldMs + CLOCK_SKEW_MS) {
          const { error } = await supabase.from('inventory_movements').upsert({
            id: m.id,
            user_id: uid,
            item_id: m.itemId && cloudItems.has(m.itemId) ? m.itemId : null,
            item_name: clampString(m.itemName, 160),
            movement_type: VALID_MOVEMENT_TYPES.has(m.movementType) ? m.movementType : 'adjustment',
            quantity_delta: Number(m.quantityDelta || 0),
            unit_cost: clampNumber(m.unitCost ?? 0, 0, 1_000_000_000),
            total_cost: clampNumber(
              m.totalCost ?? Math.abs(Number(m.quantityDelta || 0)) * Number(m.unitCost ?? 0),
              0,
              1_000_000_000
            ),
            balance_after: Number(m.balanceAfter || 0),
            reference_type: VALID_REFERENCE_TYPES.has(m.referenceType) ? m.referenceType : 'manual',
            reference_id: clampString(m.referenceId || '', 128),
            reference_label: clampString(m.referenceLabel || '', 120),
            note: clampString(m.note || '', 500),
            movement_date: clampString(m.movementDate || nowIso.slice(0, 10), 20),
            created_by_uid: existing?.createdByUserId || null,
            created_by_name: clampString(m.createdByName || '', 120),
            created_at: existing?.createdAt || m.createdAt || nowIso,
          });
          if (!error) {
            cloudMovements.set(m.id, m);
            pulledToCloud += 1;
          }
        }
      }

      for (const del of delMovements) {
        const existing = cloudMovements.get(del.entityId);
        const delMs = parseIsoMs(del.deletedAt);
        if (existing && delMs >= parseIsoMs(existing.createdAt) - CLOCK_SKEW_MS) {
          await supabase.from('inventory_movements').delete().eq('id', del.entityId);
          cloudMovements.delete(del.entityId);
          deletedFromCloud += 1;
        }
      }

      for (const del of delInvoices) {
        const existing = cloudInvoices.get(del.entityId);
        if (!existing) continue;
        if (parseIsoMs(del.deletedAt) > parseIsoMs(existing.updatedAt || existing.createdAt) + CLOCK_SKEW_MS) {
          await this.deleteInvoice(del.entityId).catch(() => {});
          deletedFromCloud += 1;
        }
      }

      await this.reconcileOrphanedInvoiceMovements().catch(() => null);

      for (const a of serverData.accountingEntries || []) {
        const existing = cloudAccounting.get(a.id);
        const srvMs = parseIsoMs(a.updatedAt || a.createdAt);
        const cldMs = existing ? parseIsoMs(existing.updatedAt || existing.createdAt) : 0;
        if (!existing || srvMs > cldMs + CLOCK_SKEW_MS) {
          const { error } = await supabase.from('accounting_entries').upsert({
            id: a.id,
            user_id: uid,
            entry_type: VALID_ACCOUNTING_ENTRY_TYPES.has(a.entryType) ? a.entryType : 'expense',
            category: clampString(a.category, 80) || 'General',
            title: clampString(a.title, 180),
            amount: roundMoney(clampNumber(a.amount, 0.01, 10_000_000_000)),
            currency: ['BDT', 'USD', 'EUR', 'GBP'].includes(a.currency) ? a.currency : 'BDT',
            payment_method: VALID_INVOICE_PAYMENT_METHODS.has(a.paymentMethod) ? a.paymentMethod : 'cash',
            entry_date: clampString(a.entryDate || nowIso.slice(0, 10), 20),
            reference: clampString(a.reference || '', 120),
            party_name: clampString(a.partyName || '', 140),
            note: clampString(a.note || '', 600),
            linked_item_id: a.linkedItemId && cloudItems.has(a.linkedItemId) ? a.linkedItemId : null,
            linked_movement_id: a.linkedMovementId && cloudMovements.has(a.linkedMovementId) ? a.linkedMovementId : null,
            created_by_uid: existing?.createdByUserId || null,
            created_by_name: clampString(a.createdByName || '', 120),
            created_at: existing?.createdAt || a.createdAt || nowIso,
            updated_at: nowIso,
          });
          if (!error) {
            cloudAccounting.set(a.id, a);
            pulledToCloud += 1;
          }
        }
      }
    }

    for (const del of delOthers) {
      const delMs = parseIsoMs(del.deletedAt);
      if (del.entityType === 'item' && canManage) {
        const existing = cloudItems.get(del.entityId);
        if (existing && delMs > parseIsoMs(existing.updatedAt || existing.createdAt) + CLOCK_SKEW_MS) {
          await this.deleteItem(del.entityId).catch(() => {});
          deletedFromCloud += 1;
        }
      } else if (del.entityType === 'client' && canManage) {
        const existing = cloudClients.get(del.entityId);
        if (existing && delMs > parseIsoMs(existing.updatedAt || existing.createdAt) + CLOCK_SKEW_MS) {
          await this.deleteClient(del.entityId).catch(() => {});
          deletedFromCloud += 1;
        }
      } else if (del.entityType === 'profile' && canManage) {
        const existing = cloudProfiles.get(del.entityId);
        if (existing && delMs > parseIsoMs(existing.updatedAt || existing.createdAt) + CLOCK_SKEW_MS) {
          await this.deleteProfile(del.entityId).catch(() => {});
          deletedFromCloud += 1;
        }
      } else if (del.entityType === 'staff' && isOwner) {
        const existing = cloudStaff.get(del.entityId);
        if (existing && delMs > parseIsoMs(existing.updatedAt || existing.createdAt) + CLOCK_SKEW_MS) {
          await this.deleteStaff(del.entityId).catch(() => {});
          deletedFromCloud += 1;
        }
      } else if (del.entityType === 'accounting_entry' && canManage) {
        const existing = cloudAccounting.get(del.entityId);
        if (existing && delMs > parseIsoMs(existing.updatedAt || existing.createdAt) + CLOCK_SKEW_MS) {
          await supabase.from('accounting_entries').delete().eq('id', del.entityId);
          deletedFromCloud += 1;
        }
      }
    }

    return { pulledToCloud, deletedFromCloud };
  }
}

export async function runTwoWayWorkspaceSync(
  accessToken: string,
  supabaseClient: SupabaseClient,
  user: UserAccount,
  pendingDeletes: SyncDeletedEntry[] = []
): Promise<TwoWaySyncOutcome> {
  const token = accessToken || (await getSupabaseAccessToken());
  if (!token) {
    return {
      ok: false,
      linked: false,
      pushedToServer: 0,
      pulledToCloud: 0,
      deletedFromCloud: 0,
      error: 'Supabase session token missing.',
    };
  }

  try {
    const cloudBase = await supabaseClient.loadAll();
    const cloudStaff = user.role === 'owner' ? await supabaseClient.listStaff().catch(() => []) : [];

    const serverRes = await syncWorkspaceWithServer(token, {
      roleHint: user.role,
      ownerPrefs:
        user.role === 'owner'
          ? {
              name: user.name,
              defaultCurrency: user.defaultCurrency,
              defaultTemplate: user.defaultTemplate,
              invoicePrefix: user.invoicePrefix,
              defaultTaxRate: user.defaultTaxRate,
            }
          : undefined,
      profiles: cloudBase.profiles,
      clients: cloudBase.clients,
      items: cloudBase.items,
      invoices: cloudBase.invoices,
      staff: cloudStaff,
      inventoryMovements: cloudBase.inventoryMovements,
      accountingEntries: cloudBase.accountingEntries,
      deleted: pendingDeletes,
    });

    if (!serverRes.ok) {
      return {
        ok: false,
        linked: false,
        pushedToServer: 0,
        pulledToCloud: 0,
        deletedFromCloud: 0,
        error: serverRes.error,
      };
    }

    if (!serverRes.linked) {
      return {
        ok: true,
        linked: false,
        pushedToServer: 0,
        pulledToCloud: 0,
        deletedFromCloud: 0,
      };
    }

    const { pulledToCloud, deletedFromCloud } = await supabaseClient.applyMergedFromServer(
      serverRes,
      { ...cloudBase, staff: cloudStaff },
      user.name
    );

    return {
      ok: true,
      linked: true,
      pushedToServer: serverRes.pushedToServer,
      pulledToCloud,
      deletedFromCloud,
    };
  } catch (err: any) {
    return {
      ok: false,
      linked: false,
      pushedToServer: 0,
      pulledToCloud: 0,
      deletedFromCloud: 0,
      error: err?.message || 'Two-way sync failed.',
    };
  }
}

async function resolveServerAuthHeaders(mobileToken: string | null): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
  };
  if (mobileToken) {
    headers.Authorization = `Bearer ${mobileToken}`;
    return headers;
  }
  const sbToken = await getSupabaseAccessToken().catch(() => '');
  if (sbToken) {
    headers.Authorization = `Bearer ${sbToken}`;
  }
  return headers;
}

async function serverJsonFetch<T>(
  url: string,
  mobileToken: string | null,
  options: RequestInit = {}
): Promise<T> {
  const headers = await resolveServerAuthHeaders(mobileToken);
  const res = await fetch(url, {
    ...options,
    credentials: 'include',
    headers: {
      ...headers,
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`) as Error & {
      code?: string;
    };
    if (data?.code) err.code = data.code;
    throw err;
  }
  return data as T;
}

export async function fetchDriveBackupOverview(
  mobileToken: string | null
): Promise<DriveBackupOverview> {
  return serverJsonFetch<DriveBackupOverview>('/api/backups', mobileToken, {
    method: 'GET',
  });
}

export async function saveDriveBackupSettings(
  mobileToken: string | null,
  patch: Partial<Pick<DriveBackupConfig, 'enabled' | 'folderId' | 'folderName' | 'accountEmail'>>
): Promise<DriveBackupConfig> {
  const res = await serverJsonFetch<{ config: DriveBackupConfig }>(
    '/api/settings/drive-backup',
    mobileToken,
    {
      method: 'PUT',
      body: JSON.stringify(patch),
    }
  );
  return res.config;
}

export async function createServerDailySnapshot(
  mobileToken: string | null,
  opts?: { backupDate?: string; payload?: Partial<WorkspaceBackupPayload> }
): Promise<{ snapshot: DailyBackupSnapshotMeta; payload: WorkspaceBackupPayload }> {
  return serverJsonFetch<{ snapshot: DailyBackupSnapshotMeta; payload: WorkspaceBackupPayload }>(
    '/api/backups/snapshot',
    mobileToken,
    {
      method: 'POST',
      body: JSON.stringify(opts || {}),
    }
  );
}

export async function downloadServerDailySnapshot(
  mobileToken: string | null,
  snapshotId: string
): Promise<{ snapshot: DailyBackupSnapshotMeta; payload: WorkspaceBackupPayload }> {
  return serverJsonFetch<{ snapshot: DailyBackupSnapshotMeta; payload: WorkspaceBackupPayload }>(
    `/api/backups/${encodeURIComponent(snapshotId)}/download`,
    mobileToken,
    { method: 'GET' }
  );
}

export async function markServerSnapshotDriveSynced(
  mobileToken: string | null,
  snapshotId: string
): Promise<{ ok: boolean; config: DriveBackupConfig; snapshot: DailyBackupSnapshotMeta }> {
  return serverJsonFetch<{ ok: boolean; config: DriveBackupConfig; snapshot: DailyBackupSnapshotMeta }>(
    `/api/backups/${encodeURIComponent(snapshotId)}/mark-synced`,
    mobileToken,
    { method: 'POST' }
  );
}


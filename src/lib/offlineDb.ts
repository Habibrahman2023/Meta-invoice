import {
  AccountingEntryRecord,
  BusinessProfile,
  CatalogItem,
  ClientRecord,
  InventoryMovementRecord,
  InvoiceRecord,
  InvoiceStatus,
  StaffMember,
  TemplateId,
  UserAccount,
} from '../types/invoice';
import type { ApiClient, InvoiceInput, SupabaseClient } from './dataService';

const DB_NAME = 'invoice_maker_offline_v1';
const DB_VERSION = 1;
const STORE_CACHE = 'workspace_cache';
const STORE_SESSION = 'session_snapshot';
const STORE_OUTBOX = 'offline_outbox';

export interface CachedWorkspacePayload {
  key: string;
  profiles: BusinessProfile[];
  clients: ClientRecord[];
  items: CatalogItem[];
  invoices: InvoiceRecord[];
  staff: StaffMember[];
  inventoryMovements?: InventoryMovementRecord[];
  accountingEntries?: AccountingEntryRecord[];
  serverSyncedAt?: string;
  hasOlderRecords?: boolean;
  updatedAt: number;
}

export interface OfflineSessionSnapshot {
  id: 'active';
  user: UserAccount;
  updatedAt: number;
}

export type OutboxOpKind =
  | 'save_profile'
  | 'delete_profile'
  | 'save_client'
  | 'delete_client'
  | 'save_item'
  | 'delete_item'
  | 'save_invoice'
  | 'update_invoice_status'
  | 'update_invoice_template'
  | 'delete_invoice'
  | 'record_payment'
  | 'record_bulk_payment'
  | 'delete_payment'
  | 'adjust_inventory'
  | 'transfer_inventory'
  | 'delete_inventory_movement'
  | 'save_accounting_entry'
  | 'delete_accounting_entry';

export interface OfflineOutboxEntry {
  id: string;
  workspaceKey: string;
  authMode: 'mobile' | 'supabase';
  kind: OutboxOpKind;
  targetId?: string;
  tempId?: string;
  payload?: any;
  createdAt: number;
}

export function getWorkspaceCacheKey(user: Pick<UserAccount, 'id' | 'workspaceOwnerId'>): string {
  return `${user.id}:${user.workspaceOwnerId || 'self'}`;
}

export function makeOfflineTempId(
  prefix: 'prf' | 'cli' | 'itm' | 'inv' | 'pay' | 'mov' | 'acc'
): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return `${prefix}_off_${rand}`;
}

export function isOfflineNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return true;
  }
  const anyErr = err as { status?: number; message?: string; name?: string } | null;
  if (typeof anyErr?.status === 'number' && anyErr.status >= 502) {
    return true;
  }
  if (err instanceof TypeError) {
    return true;
  }
  const msg = String(anyErr?.message || '').toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('unreachable')
  );
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openOfflineDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB unavailable'));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_CACHE)) {
        db.createObjectStore(STORE_CACHE, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_SESSION)) {
        db.createObjectStore(STORE_SESSION, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
        const outbox = db.createObjectStore(STORE_OUTBOX, { keyPath: 'id' });
        outbox.createIndex('by_workspace', 'workspaceKey', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error || new Error('Failed to open IndexedDB'));
    };
  });

  return dbPromise;
}

function idbReq<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB request failed'));
  });
}

export async function getCachedWorkspace(key: string): Promise<CachedWorkspacePayload | null> {
  try {
    const db = await openOfflineDb();
    const tx = db.transaction(STORE_CACHE, 'readonly');
    const row = await idbReq<CachedWorkspacePayload | undefined>(
      tx.objectStore(STORE_CACHE).get(key)
    );
    return row || null;
  } catch {
    return null;
  }
}

export async function setCachedWorkspace(
  payload: Omit<CachedWorkspacePayload, 'updatedAt'>
): Promise<void> {
  try {
    const db = await openOfflineDb();
    const tx = db.transaction(STORE_CACHE, 'readwrite');
    tx.objectStore(STORE_CACHE).put({
      ...payload,
      updatedAt: Date.now(),
    });
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export async function getOfflineSessionSnapshot(): Promise<UserAccount | null> {
  try {
    const db = await openOfflineDb();
    const tx = db.transaction(STORE_SESSION, 'readonly');
    const row = await idbReq<OfflineSessionSnapshot | undefined>(
      tx.objectStore(STORE_SESSION).get('active')
    );
    return row?.user || null;
  } catch {
    return null;
  }
}

export async function setOfflineSessionSnapshot(user: UserAccount): Promise<void> {
  try {
    const db = await openOfflineDb();
    const tx = db.transaction(STORE_SESSION, 'readwrite');
    tx.objectStore(STORE_SESSION).put({
      id: 'active',
      user,
      updatedAt: Date.now(),
    });
  } catch {
    // Ignore storage errors
  }
}

export async function clearOfflineSessionSnapshot(): Promise<void> {
  try {
    const db = await openOfflineDb();
    const tx = db.transaction(STORE_SESSION, 'readwrite');
    tx.objectStore(STORE_SESSION).delete('active');
  } catch {
    // Ignore
  }
}

export async function clearAllOfflineData(): Promise<void> {
  try {
    const db = await openOfflineDb();
    const tx = db.transaction([STORE_CACHE, STORE_SESSION, STORE_OUTBOX], 'readwrite');
    tx.objectStore(STORE_CACHE).clear();
    tx.objectStore(STORE_SESSION).clear();
    tx.objectStore(STORE_OUTBOX).clear();
  } catch {
    // Ignore
  }
}

export async function enqueueOfflineOp(
  entry: Omit<OfflineOutboxEntry, 'id' | 'createdAt'>
): Promise<OfflineOutboxEntry> {
  const full: OfflineOutboxEntry = {
    ...entry,
    id: `op_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    createdAt: Date.now(),
  };
  const db = await openOfflineDb();
  const tx = db.transaction(STORE_OUTBOX, 'readwrite');
  await idbReq(tx.objectStore(STORE_OUTBOX).put(full));
  return full;
}

export async function listOfflineOutbox(workspaceKey: string): Promise<OfflineOutboxEntry[]> {
  try {
    const db = await openOfflineDb();
    const tx = db.transaction(STORE_OUTBOX, 'readonly');
    const all = await idbReq<OfflineOutboxEntry[]>(tx.objectStore(STORE_OUTBOX).getAll());
    return all
      .filter((item) => item.workspaceKey === workspaceKey)
      .sort((a, b) => a.createdAt - b.createdAt);
  } catch {
    return [];
  }
}

async function removeOfflineOutboxEntry(id: string): Promise<void> {
  try {
    const db = await openOfflineDb();
    const tx = db.transaction(STORE_OUTBOX, 'readwrite');
    await idbReq(tx.objectStore(STORE_OUTBOX).delete(id));
  } catch {
    // Ignore
  }
}

async function updateOfflineOutboxTempRefs(
  workspaceKey: string,
  tempId: string,
  realId: string
): Promise<void> {
  try {
    const pending = await listOfflineOutbox(workspaceKey);
    const db = await openOfflineDb();
    const tx = db.transaction(STORE_OUTBOX, 'readwrite');
    const store = tx.objectStore(STORE_OUTBOX);
    for (const op of pending) {
      let changed = false;
      const next: OfflineOutboxEntry = { ...op };
      if (next.targetId === tempId) {
        next.targetId = realId;
        changed = true;
      }
      if (next.kind === 'save_invoice' && next.payload) {
        const p = { ...next.payload };
        if (p.clientId === tempId) {
          p.clientId = realId;
          changed = true;
        }
        if (p.profileId === tempId) {
          p.profileId = realId;
          changed = true;
        }
        if (Array.isArray(p.lineItems)) {
          p.lineItems = p.lineItems.map((li: any) =>
            li.itemId === tempId ? { ...li, itemId: realId } : li
          );
          changed = true;
        }
        next.payload = p;
      }
      if (next.kind === 'adjust_inventory' && next.payload) {
        const p = { ...next.payload };
        if (p.itemId === tempId) {
          p.itemId = realId;
          changed = true;
        }
        next.payload = p;
      }
      if (next.kind === 'transfer_inventory' && next.payload) {
        const p = { ...next.payload };
        if (p.sourceItemId === tempId) {
          p.sourceItemId = realId;
          changed = true;
        }
        if (p.targetItemId === tempId) {
          p.targetItemId = realId;
          changed = true;
        }
        next.payload = p;
      }
      if (next.kind === 'save_accounting_entry' && next.payload) {
        const p = { ...next.payload };
        if (p.linkedItemId === tempId) {
          p.linkedItemId = realId;
          changed = true;
        }
        if (p.linkedMovementId === tempId) {
          p.linkedMovementId = realId;
          changed = true;
        }
        next.payload = p;
      }
      if (changed) {
        store.put(next);
      }
    }
  } catch {
    // Ignore
  }
}

export async function flushOfflineOutbox(opts: {
  workspaceKey: string;
  authMode: 'mobile' | 'supabase';
  apiClient: ApiClient;
  supabaseClient: SupabaseClient;
}): Promise<{ synced: number; failedMessage?: string; remaining: number }> {
  const { workspaceKey, authMode, apiClient, supabaseClient } = opts;
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const rem = await listOfflineOutbox(workspaceKey);
    return { synced: 0, remaining: rem.length };
  }

  const queue = await listOfflineOutbox(workspaceKey);
  if (queue.length === 0) {
    return { synced: 0, remaining: 0 };
  }

  const idMap = new Map<string, string>();
  const resolveId = (id?: string) => (id ? idMap.get(id) || id : undefined);
  let synced = 0;
  let failedMessage: string | undefined;

  for (const op of queue) {
    if (op.authMode !== authMode) continue;
    const resolvedTarget = resolveId(op.targetId);

    try {
      switch (op.kind) {
        case 'save_profile': {
          const saved =
            authMode === 'mobile'
              ? await apiClient.saveProfile(op.payload, resolvedTarget)
              : await supabaseClient.saveProfile(op.payload, resolvedTarget);
          if (op.tempId && saved?.id) {
            idMap.set(op.tempId, saved.id);
            await updateOfflineOutboxTempRefs(workspaceKey, op.tempId, saved.id);
          }
          break;
        }
        case 'delete_profile': {
          if (resolvedTarget && !resolvedTarget.includes('_off_')) {
            if (authMode === 'mobile') await apiClient.deleteProfile(resolvedTarget);
            else await supabaseClient.deleteProfile(resolvedTarget);
          }
          break;
        }
        case 'save_client': {
          const saved =
            authMode === 'mobile'
              ? await apiClient.saveClient(op.payload, resolvedTarget)
              : await supabaseClient.saveClient(op.payload, resolvedTarget);
          if (op.tempId && saved?.id) {
            idMap.set(op.tempId, saved.id);
            await updateOfflineOutboxTempRefs(workspaceKey, op.tempId, saved.id);
          }
          break;
        }
        case 'delete_client': {
          if (resolvedTarget && !resolvedTarget.includes('_off_')) {
            if (authMode === 'mobile') await apiClient.deleteClient(resolvedTarget);
            else await supabaseClient.deleteClient(resolvedTarget);
          }
          break;
        }
        case 'save_item': {
          const saved =
            authMode === 'mobile'
              ? await apiClient.saveItem(op.payload, resolvedTarget)
              : await supabaseClient.saveItem(op.payload, resolvedTarget);
          if (op.tempId && saved?.id) {
            idMap.set(op.tempId, saved.id);
            await updateOfflineOutboxTempRefs(workspaceKey, op.tempId, saved.id);
          }
          break;
        }
        case 'delete_item': {
          if (resolvedTarget && !resolvedTarget.includes('_off_')) {
            if (authMode === 'mobile') await apiClient.deleteItem(resolvedTarget);
            else await supabaseClient.deleteItem(resolvedTarget);
          }
          break;
        }
        case 'save_invoice': {
          const invPayload: InvoiceInput = {
            ...op.payload,
            clientId: resolveId(op.payload?.clientId) || op.payload?.clientId,
            profileId: resolveId(op.payload?.profileId) || op.payload?.profileId,
            lineItems: Array.isArray(op.payload?.lineItems)
              ? op.payload.lineItems.map((li: any) => ({
                  ...li,
                  itemId: li.itemId ? resolveId(li.itemId) || li.itemId : undefined,
                }))
              : [],
          };
          const saved =
            authMode === 'mobile'
              ? await apiClient.saveInvoice(invPayload, resolvedTarget)
              : await supabaseClient.saveInvoice(invPayload, resolvedTarget);
          if (op.tempId && saved?.id) {
            idMap.set(op.tempId, saved.id);
            await updateOfflineOutboxTempRefs(workspaceKey, op.tempId, saved.id);
          }
          break;
        }
        case 'update_invoice_status': {
          if (resolvedTarget && !resolvedTarget.includes('_off_')) {
            const nextStatus = op.payload?.status as InvoiceStatus;
            if (authMode === 'mobile') await apiClient.updateInvoiceStatus(resolvedTarget, nextStatus);
            else await supabaseClient.updateInvoiceStatus(resolvedTarget, nextStatus);
          }
          break;
        }
        case 'update_invoice_template': {
          if (resolvedTarget && !resolvedTarget.includes('_off_')) {
            const nextTpl = op.payload?.templateId as TemplateId;
            if (authMode === 'mobile') await apiClient.updateInvoiceTemplate(resolvedTarget, nextTpl);
            else await supabaseClient.updateInvoiceTemplate(resolvedTarget, nextTpl);
          }
          break;
        }
        case 'delete_invoice': {
          if (resolvedTarget && !resolvedTarget.includes('_off_')) {
            if (authMode === 'mobile') await apiClient.deleteInvoice(resolvedTarget);
            else await supabaseClient.deleteInvoice(resolvedTarget);
          }
          break;
        }
        case 'record_payment': {
          if (resolvedTarget && !resolvedTarget.includes('_off_') && op.payload) {
            if (authMode === 'mobile') await apiClient.recordInvoicePayment(resolvedTarget, op.payload);
            else await supabaseClient.recordInvoicePayment(resolvedTarget, op.payload);
          }
          break;
        }
        case 'record_bulk_payment': {
          if (resolvedTarget && !resolvedTarget.includes('_off_') && op.payload) {
            if (authMode === 'mobile') await apiClient.recordBulkClientPayment(resolvedTarget, op.payload);
            else await supabaseClient.recordBulkClientPayment(resolvedTarget, op.payload);
          }
          break;
        }
        case 'delete_payment': {
          const paymentId = op.payload?.paymentId as string | undefined;
          if (resolvedTarget && !resolvedTarget.includes('_off_') && paymentId && !paymentId.includes('_off_')) {
            if (authMode === 'mobile') await apiClient.deleteInvoicePayment(resolvedTarget, paymentId);
            else await supabaseClient.deleteInvoicePayment(resolvedTarget, paymentId);
          }
          break;
        }
        case 'adjust_inventory': {
          const resolvedItemId = resolveId(op.payload?.itemId) || op.payload?.itemId;
          if (resolvedItemId && !resolvedItemId.includes('_off_') && op.payload) {
            const adjPayload = { ...op.payload, itemId: resolvedItemId };
            const res =
              authMode === 'mobile'
                ? await apiClient.adjustInventory(adjPayload)
                : await supabaseClient.adjustInventory(adjPayload);
            if (op.tempId && res?.movement?.id) {
              idMap.set(op.tempId, res.movement.id);
              await updateOfflineOutboxTempRefs(workspaceKey, op.tempId, res.movement.id);
            }
          }
          break;
        }
        case 'transfer_inventory': {
          const srcId = resolveId(op.payload?.sourceItemId) || op.payload?.sourceItemId;
          const dstId = resolveId(op.payload?.targetItemId) || op.payload?.targetItemId;
          if (
            srcId &&
            dstId &&
            !srcId.includes('_off_') &&
            !dstId.includes('_off_') &&
            op.payload
          ) {
            const txPayload = { ...op.payload, sourceItemId: srcId, targetItemId: dstId };
            if (authMode === 'mobile') await apiClient.transferInventory(txPayload);
            else await supabaseClient.transferInventory(txPayload);
          }
          break;
        }
        case 'delete_inventory_movement': {
          if (resolvedTarget && !resolvedTarget.includes('_off_')) {
            if (authMode === 'mobile') await apiClient.deleteInventoryMovement(resolvedTarget);
            else await supabaseClient.deleteInventoryMovement(resolvedTarget);
          }
          break;
        }
        case 'save_accounting_entry': {
          if (op.payload) {
            const accPayload = {
              ...op.payload,
              linkedItemId: op.payload.linkedItemId
                ? resolveId(op.payload.linkedItemId) || op.payload.linkedItemId
                : undefined,
              linkedMovementId: op.payload.linkedMovementId
                ? resolveId(op.payload.linkedMovementId) || op.payload.linkedMovementId
                : undefined,
            };
            const saved =
              authMode === 'mobile'
                ? await apiClient.saveAccountingEntry(accPayload, resolvedTarget)
                : await supabaseClient.saveAccountingEntry(accPayload, resolvedTarget);
            if (op.tempId && saved?.id) {
              idMap.set(op.tempId, saved.id);
              await updateOfflineOutboxTempRefs(workspaceKey, op.tempId, saved.id);
            }
          }
          break;
        }
        case 'delete_accounting_entry': {
          if (resolvedTarget && !resolvedTarget.includes('_off_')) {
            if (authMode === 'mobile') await apiClient.deleteAccountingEntry(resolvedTarget);
            else await supabaseClient.deleteAccountingEntry(resolvedTarget);
          }
          break;
        }
      }

      await removeOfflineOutboxEntry(op.id);
      synced += 1;
    } catch (err: any) {
      if (isOfflineNetworkError(err)) {
        // Still offline: stop and preserve remaining queue for next reconnect
        break;
      }
      // Permanent server rejection (e.g. validation/quota/404): drop broken op and surface once
      await removeOfflineOutboxEntry(op.id);
      failedMessage = err?.message || 'Some offline changes could not be synced.';
    }
  }

  const remaining = (await listOfflineOutbox(workspaceKey)).length;
  return { synced, failedMessage, remaining };
}

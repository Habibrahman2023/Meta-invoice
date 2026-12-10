import 'dotenv/config';
import compression from 'compression';
import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import {
  createSessionToken,
  db,
  type DbClient,
  findPublicSupabaseInvoiceByToken,
  findSupabasePgClientByPortalToken,
  findSupabasePgClientPortalMatches,
  generateId,
  generateShareToken,
  getDatabaseStatus,
  hashPassword,
  hashToken,
  initDatabase,
  loadPublicSupabaseWorkspaceForOwner,
  loadSupabasePgClientPortalStatement,
  normalizeClientPhoneForMatch,
  normalizeEmail,
  normalizeMobileNumber,
  type RawClientPortalMatch,
  verifyPassword,
} from './server/db.ts';
import {
  getSupabaseAdminClient,
  getSupabaseEnvStatus,
  syncUserToSupabaseAuth,
  verifySupabaseAdminConnection,
} from './server/supabaseAdmin.ts';
import { verifySupabaseAccessToken } from './server/supabaseToken.ts';

type UserRole = 'owner' | 'manager' | 'staff';
type UserStatus = 'active' | 'disabled';
type DataScope = 'all' | 'own';

interface AuthedUser {
  id: string;
  name: string;
  mobileNumber: string;
  email: string;
  role: UserRole;
  dataScope: DataScope;
  status: UserStatus;
  cloudLinked: boolean;
  googleLinked: boolean;
  workspaceOwnerId: string;
  workspaceOwnerName: string;
  defaultCurrency: string;
  defaultTemplate: string;
  invoicePrefix: string;
  defaultTaxRate: number;
  whatsappMessageTemplate: string;
}

interface AuthedRequest extends Request {
  user?: AuthedUser;
  rawToken?: string;
}

const VALID_CURRENCIES = new Set(['BDT', 'USD', 'EUR', 'GBP']);
const VALID_TEMPLATES = new Set(['classic', 'modern', 'executive']);
const VALID_STATUSES = new Set(['paid', 'partial', 'unpaid', 'draft']);
const VALID_INVOICE_PAYMENT_METHODS = new Set(['cash', 'bkash', 'nagad', 'bank', 'card', 'other']);
const VALID_DOC_TYPES = new Set(['invoice', 'estimate']);
const VALID_STAFF_ROLES = new Set(['manager', 'staff']);
const VALID_DATA_SCOPES = new Set(['all', 'own']);
const VALID_ACCOUNT_STATUSES = new Set(['active', 'disabled']);
const VALID_MOVEMENT_TYPES = new Set(['purchase', 'sale', 'adjustment', 'return']);
const VALID_REFERENCE_TYPES = new Set(['manual', 'invoice', 'expense']);
const VALID_ACCOUNTING_ENTRY_TYPES = new Set(['expense', 'income', 'capital', 'drawing']);
const VALID_SYNC_ENTITY_TYPES = new Set([
  'profile',
  'client',
  'item',
  'invoice',
  'staff',
  'inventory_movement',
  'accounting_entry',
]);
const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function generateReceiptNumber(): string {
  const d = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `REC-${d}-${rand}`;
}

function roundMoney(value: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

async function hasRegisteredOwner(client: DbClient = db): Promise<boolean> {
  const row = (await client.get(
    `SELECT COUNT(*) AS cnt FROM users WHERE role = 'owner'`
  )) as { cnt?: number | string } | undefined;
  return Number(row?.cnt || 0) > 0;
}

function exposeMobileNumber(raw: string | null | undefined): string {
  if (!raw || raw.startsWith('__nomobile_')) return '';
  return raw;
}

function makeMobilePlaceholder(userId: string): string {
  return `__nomobile_${userId}`;
}

function normalizeRole(raw: unknown): UserRole {
  if (raw === 'manager' || raw === 'staff') return raw;
  return 'owner';
}

function normalizeDataScope(raw: unknown): DataScope {
  return raw === 'own' ? 'own' : 'all';
}

function normalizeStatus(raw: unknown): UserStatus {
  return raw === 'disabled' ? 'disabled' : 'active';
}

function parseTimestampMs(raw: unknown): number {
  if (typeof raw !== 'string' || !raw.trim()) return 0;
  const trimmed = raw.trim();
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(trimmed)
    ? trimmed.replace(' ', 'T') + 'Z'
    : trimmed;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : 0;
}

function toIsoTimestamp(raw: unknown): string {
  const ms = parseTimestampMs(raw);
  return ms > 0 ? new Date(ms).toISOString() : new Date().toISOString();
}

async function recordTombstone(
  ownerId: string,
  entityType: string,
  entityId: string,
  deletedAt?: string,
  client: DbClient = db
) {
  if (!ownerId || !entityId || !VALID_SYNC_ENTITY_TYPES.has(entityType)) return;
  const ts = deletedAt ? toIsoTimestamp(deletedAt) : new Date().toISOString();
  await client.run(
    `INSERT INTO sync_tombstones (owner_id, entity_type, entity_id, deleted_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(owner_id, entity_type, entity_id)
       DO UPDATE SET deleted_at = excluded.deleted_at`,
    ownerId,
    entityType,
    entityId,
    ts
  );
}

async function clearTombstone(
  ownerId: string,
  entityType: string,
  entityId: string,
  client: DbClient = db
) {
  await client.run(
    'DELETE FROM sync_tombstones WHERE owner_id = ? AND entity_type = ? AND entity_id = ?',
    ownerId,
    entityType,
    entityId
  );
}

function canUserAccessInvoiceRow(user: AuthedUser, row: any): boolean {
  if (user.role === 'owner' || user.dataScope !== 'own') return true;
  if (row.created_by_user_id && row.created_by_user_id === user.id) return true;
  if (
    row.created_by_email &&
    user.email &&
    String(row.created_by_email).toLowerCase() === user.email.toLowerCase()
  ) {
    return true;
  }
  return false;
}

function mapUserAccountRow(row: any): AuthedUser {
  const role = normalizeRole(row.role);
  const workspaceOwnerId =
    typeof row.workspace_owner_id === 'string' && row.workspace_owner_id.trim()
      ? row.workspace_owner_id
      : row.id;
  return {
    id: row.id,
    name: row.name,
    mobileNumber: exposeMobileNumber(row.mobile_number),
    email: typeof row.email === 'string' ? row.email : '',
    role,
    dataScope: role === 'owner' ? 'all' : normalizeDataScope(row.data_scope),
    status: normalizeStatus(row.status),
    cloudLinked: Boolean(typeof row.firebase_uid === 'string' && row.firebase_uid.trim().length > 0),
    googleLinked: Boolean(typeof row.firebase_uid === 'string' && row.firebase_uid.trim().length > 0),
    workspaceOwnerId,
    workspaceOwnerName: row.owner_name || row.name,
    defaultCurrency: row.owner_default_currency || row.default_currency || 'BDT',
    defaultTemplate: row.owner_default_template || row.default_template || 'classic',
    invoicePrefix: row.owner_invoice_prefix || row.invoice_prefix || 'INV-',
    defaultTaxRate: Number(
      row.owner_default_tax_rate !== undefined && row.owner_default_tax_rate !== null
        ? row.owner_default_tax_rate
        : row.default_tax_rate || 0
    ),
    whatsappMessageTemplate:
      typeof row.owner_whatsapp_message_template === 'string' &&
      row.owner_whatsapp_message_template.length > 0
        ? row.owner_whatsapp_message_template
        : typeof row.whatsapp_message_template === 'string'
          ? row.whatsapp_message_template
          : '',
  };
}

function mapStaffRow(row: any) {
  return {
    id: row.id,
    name: row.name,
    email: row.email || '',
    mobileNumber: exposeMobileNumber(row.mobile_number),
    role: row.role === 'manager' ? 'manager' : 'staff',
    dataScope: normalizeDataScope(row.data_scope),
    status: row.status === 'disabled' ? 'disabled' : 'active',
    hasPassword: typeof row.password_hash === 'string' && row.password_hash.includes(':'),
    createdAt: toIsoTimestamp(row.created_at),
    updatedAt: toIsoTimestamp(row.updated_at || row.created_at),
  };
}

function cleanStr(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function cleanNum(val: unknown, min = 0, max = 10_000_000_000): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return min;
  return Math.min(max, Math.max(min, num));
}

const SESSION_COOKIE_NAME = 'im_session';
const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

function parseCookie(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key === name) {
      try {
        return decodeURIComponent(part.slice(eqIdx + 1).trim());
      } catch {
        return part.slice(eqIdx + 1).trim();
      }
    }
  }
  return null;
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const forwardedProto = req.headers['x-forwarded-proto'];
  if (typeof forwardedProto === 'string') {
    return forwardedProto.split(',')[0].trim().toLowerCase() === 'https';
  }
  return false;
}

function setSessionCookie(req: Request, res: Response, token: string) {
  const secure = isHttpsRequest(req);
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${SESSION_MAX_AGE_SECONDS}`,
  ];
  if (secure) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(req: Request, res: Response) {
  const secure = isHttpsRequest(req);
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
  ];
  if (secure) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function isValidCsrfForCookieMutation(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true;
  }
  const xrw = req.headers['x-requested-with'];
  if (typeof xrw === 'string' && xrw.toLowerCase() === 'xmlhttprequest') {
    return true;
  }
  const origin = req.headers.origin;
  const hostHeader =
    (typeof req.headers['x-forwarded-host'] === 'string'
      ? req.headers['x-forwarded-host'].split(',')[0].trim()
      : '') || req.headers.host || '';
  if (typeof origin === 'string' && hostHeader) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === hostHeader) {
        return true;
      }
    } catch {
      return false;
    }
  }
  return false;
}

async function resolveActiveUserBySessionToken(rawToken: string): Promise<
  | {
      status: 'ok';
      user: AuthedUser;
    }
  | { status: 'expired' }
  | { status: 'disabled' }
> {
  const tokenHash = hashToken(rawToken);
  const row = (await db.get(`SELECT u.id, u.name, u.mobile_number, u.email, u.role, u.data_scope, u.status, u.firebase_uid, u.workspace_owner_id,
              u.default_currency, u.default_template, u.invoice_prefix, u.default_tax_rate, u.whatsapp_message_template,
              o.name AS owner_name,
              o.default_currency AS owner_default_currency,
              o.default_template AS owner_default_template,
              o.invoice_prefix AS owner_invoice_prefix,
              o.default_tax_rate AS owner_default_tax_rate,
              o.whatsapp_message_template AS owner_whatsapp_message_template,
              s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN users o ON o.id = COALESCE(NULLIF(u.workspace_owner_id, ''), u.id)
       WHERE s.token_hash = ?`, tokenHash)) as any;

  if (!row || new Date(row.expires_at).getTime() < Date.now()) {
    return { status: 'expired' };
  }

  if (normalizeStatus(row.status) !== 'active') {
    await db.run('DELETE FROM sessions WHERE token_hash = ?', tokenHash);
    return { status: 'disabled' };
  }

  return { status: 'ok', user: mapUserAccountRow(row) };
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  try {
    const header = req.headers.authorization;
    let rawToken = '';
    let authenticatedViaCookie = false;

    if (header && header.startsWith('Bearer ')) {
      rawToken = header.slice(7).trim();
    } else {
      const cookieToken = parseCookie(req.headers.cookie, SESSION_COOKIE_NAME);
      if (cookieToken) {
        rawToken = cookieToken.trim();
        authenticatedViaCookie = true;
      }
    }

    if (!rawToken) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    if (authenticatedViaCookie && !isValidCsrfForCookieMutation(req)) {
      return res.status(403).json({ error: 'Forbidden cross-site request.' });
    }

    // Support Supabase JWT tokens seamlessly for the single Owner and their Staff
    if (!authenticatedViaCookie && rawToken.split('.').length === 3) {
      try {
        const verified = await verifySupabaseAccessToken(rawToken);
        if (!verified) {
          return res.status(401).json({ error: 'Invalid or expired Supabase session token.' });
        }
        const email = normalizeEmail(verified.email);
        let userRow = (await db.get(`SELECT u.*, o.name AS owner_name,
                    o.default_currency AS owner_default_currency,
                    o.default_template AS owner_default_template,
                    o.invoice_prefix AS owner_invoice_prefix,
                    o.default_tax_rate AS owner_default_tax_rate,
                    o.whatsapp_message_template AS owner_whatsapp_message_template
             FROM users u
             LEFT JOIN users o ON o.id = COALESCE(NULLIF(u.workspace_owner_id, ''), u.id)
             WHERE (u.firebase_uid = ? AND u.firebase_uid != '')
                OR (LOWER(u.email) = ? AND u.email != '')
             ORDER BY CASE WHEN u.status = 'active' THEN 0 ELSE 1 END,
                      CASE WHEN u.role != 'owner' THEN 0 ELSE 1 END
             LIMIT 1`, verified.uid, email)) as any;

        if (!userRow) {
          const ownerClaimed = await db.transaction(async (tx) => {
            if (await hasRegisteredOwner(tx)) {
              return { locked: true as const };
            }
            const newOwnerId = generateId('usr');
            const ownerName = cleanStr(verified.name, 120) || 'Workspace Owner';
            await tx.run(`INSERT INTO users (
                  id, name, mobile_number, email, password_hash, role, data_scope, workspace_owner_id, status, firebase_uid,
                  default_currency, default_template, invoice_prefix, default_tax_rate
                ) VALUES (?, ?, ?, ?, '', 'owner', 'all', ?, 'active', ?, 'BDT', 'classic', 'INV-', 0)`,
                newOwnerId,
                ownerName,
                makeMobilePlaceholder(newOwnerId),
                email,
                newOwnerId,
                verified.uid);
            const created = await tx.get('SELECT * FROM users WHERE id = ?', newOwnerId);
            return { locked: false as const, row: created };
          });
          if (ownerClaimed.locked) {
            return res.status(403).json({
              error: 'An Admin / Owner account already exists. Public registration is disabled.',
              code: 'OWNER_ALREADY_EXISTS',
            });
          }
          userRow = ownerClaimed.row;
        }

        if (normalizeStatus(userRow.status) !== 'active') {
          return res.status(403).json({
            error: 'Your staff account is currently disabled. Please contact the workspace owner.',
          });
        }

        const mapped = mapUserAccountRow(userRow);
        req.user = mapped;
        req.rawToken = rawToken;
        return next();
      } catch {
        return res.status(401).json({ error: 'Invalid or expired Supabase session token.' });
      }
    }

    const resolved = await resolveActiveUserBySessionToken(rawToken);
    if (resolved.status === 'expired') {
      if (authenticatedViaCookie) {
        clearSessionCookie(req, res);
      }
      return res.status(401).json({ error: 'Session expired. Please log in again.' });
    }

    if (resolved.status === 'disabled') {
      if (authenticatedViaCookie) {
        clearSessionCookie(req, res);
      }
      return res
        .status(403)
        .json({ error: 'Your staff account is currently disabled. Please contact the workspace owner.' });
    }

    req.user = resolved.user;
    req.rawToken = rawToken;
    next();
  } catch (err) {
    next(err);
  }
}

function requireOwner(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.user || req.user.role !== 'owner') {
    return res.status(403).json({ error: 'Only the workspace owner can perform this action.' });
  }
  next();
}

function requireManagerOrOwner(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.user || (req.user.role !== 'owner' && req.user.role !== 'manager')) {
    return res
      .status(403)
      .json({ error: 'Only the workspace owner or a manager can perform this action.' });
  }
  next();
}

function mapProfileRow(row: any) {
  return {
    id: row.id,
    name: row.name,
    address: row.address,
    phoneNumber: row.phone_number,
    email: row.email,
    taxId: row.tax_id,
    paymentNotes: row.payment_notes,
    createdAt: toIsoTimestamp(row.created_at),
    updatedAt: toIsoTimestamp(row.updated_at || row.created_at),
  };
}

function mapClientRow(row: any) {
  return {
    id: row.id,
    name: row.name,
    address: row.address,
    phoneNumber: row.phone_number,
    email: row.email,
    notes: row.notes,
    portalToken: row.portal_token || '',
    createdAt: toIsoTimestamp(row.created_at),
    updatedAt: toIsoTimestamp(row.updated_at || row.created_at),
  };
}

function mapItemRow(row: any) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    unitPrice: Number(row.unit_price),
    unitLabel: row.unit_label,
    sku: typeof row.sku === 'string' ? row.sku : '',
    category: typeof row.category === 'string' ? row.category : '',
    costPrice: Number(row.cost_price || 0),
    stockQty: Number(row.stock_qty || 0),
    lowStockAlert: Number(row.low_stock_alert ?? 5),
    trackStock: Boolean(Number(row.track_stock || 0)),
    showInInvoice:
      row.show_in_invoice === undefined || row.show_in_invoice === null
        ? true
        : Boolean(Number(row.show_in_invoice)),
    createdAt: toIsoTimestamp(row.created_at),
    updatedAt: toIsoTimestamp(row.updated_at || row.created_at),
  };
}

function mapInventoryMovementRow(row: any) {
  return {
    id: row.id,
    itemId: row.item_id,
    itemName: row.item_name || '',
    movementType: VALID_MOVEMENT_TYPES.has(row.movement_type) ? row.movement_type : 'adjustment',
    quantityDelta: Number(row.quantity_delta || 0),
    unitCost: Number(row.unit_cost || 0),
    totalCost: Number(row.total_cost || 0),
    balanceAfter: Number(row.balance_after || 0),
    referenceType: VALID_REFERENCE_TYPES.has(row.reference_type) ? row.reference_type : 'manual',
    referenceId: row.reference_id || '',
    referenceLabel: row.reference_label || '',
    note: row.note || '',
    movementDate: row.movement_date || '',
    createdByUserId: row.created_by_user_id || row.created_by_uid || '',
    createdByName: row.created_by_name || '',
    createdAt: toIsoTimestamp(row.created_at),
  };
}

function mapAccountingEntryRow(row: any) {
  return {
    id: row.id,
    entryType: VALID_ACCOUNTING_ENTRY_TYPES.has(row.entry_type) ? row.entry_type : 'expense',
    category: row.category || 'General',
    title: row.title || '',
    amount: Number(row.amount || 0),
    currency: VALID_CURRENCIES.has(row.currency) ? row.currency : 'BDT',
    paymentMethod: VALID_INVOICE_PAYMENT_METHODS.has(row.payment_method) ? row.payment_method : 'cash',
    entryDate: row.entry_date || '',
    reference: row.reference || '',
    partyName: row.party_name || '',
    note: row.note || '',
    linkedItemId: row.linked_item_id || '',
    linkedMovementId: row.linked_movement_id || '',
    createdByUserId: row.created_by_user_id || row.created_by_uid || '',
    createdByName: row.created_by_name || '',
    createdAt: toIsoTimestamp(row.created_at),
    updatedAt: toIsoTimestamp(row.updated_at || row.created_at),
  };
}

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

async function syncInvoiceInventoryStock(
  tx: DbClient,
  ownerId: string,
  invoiceId: string,
  invoiceNumber: string,
  issueDate: string,
  shouldDeductStock: boolean,
  lineItems: Array<{ itemId?: string | null; quantity: number }>,
  actorUserId: string,
  actorName: string,
  reason: InvoiceStockSyncReason = 'edit'
) {
  const existingMovs = (await tx.all(
    `SELECT id, item_id, item_name, quantity_delta, reference_label FROM inventory_movements WHERE user_id = ? AND reference_type = 'invoice' AND reference_id = ?`,
    ownerId,
    invoiceId
  )) as Array<{
    id: string;
    item_id: string | null;
    item_name: string | null;
    quantity_delta: number;
    reference_label: string | null;
  }>;

  const previouslyDeductedByItem = new Map<string, number>();
  const fallbackRefByItem = new Map<string, string>();
  for (const mov of existingMovs) {
    if (!mov.item_id) continue;
    previouslyDeductedByItem.set(
      mov.item_id,
      roundStockQty((previouslyDeductedByItem.get(mov.item_id) || 0) - Number(mov.quantity_delta || 0))
    );
    if (mov.reference_label && !fallbackRefByItem.has(mov.item_id)) {
      fallbackRefByItem.set(mov.item_id, mov.reference_label);
    }
  }

  const targetByItem = new Map<string, number>();
  if (shouldDeductStock) {
    for (const li of lineItems) {
      const iid = typeof li.itemId === 'string' ? li.itemId.trim() : '';
      const qty = Number(li.quantity || 0);
      if (!iid || qty <= 0) continue;
      targetByItem.set(iid, roundStockQty((targetByItem.get(iid) || 0) + qty));
    }
  }

  const allItemIds = new Set<string>([
    ...previouslyDeductedByItem.keys(),
    ...targetByItem.keys(),
  ]);
  if (allItemIds.size === 0) return;

  const todayYmd = new Date().toISOString().slice(0, 10);
  const issueYmd = cleanStr(issueDate, 20) || todayYmd;

  for (const itemId of allItemIds) {
    const prevDeducted = roundStockQty(previouslyDeductedByItem.get(itemId) || 0);
    const targetQty = roundStockQty(targetByItem.get(itemId) || 0);
    const diffToDeduct = roundStockQty(targetQty - prevDeducted);
    if (Math.abs(diffToDeduct) < 0.0001) continue;

    const itemRow = (await tx.get(
      `SELECT * FROM catalog_items WHERE id = ? AND user_id = ?`,
      itemId,
      ownerId
    )) as any;
    if (!itemRow) continue;
    if (diffToDeduct > 0 && !Number(itemRow.track_stock || 0)) continue;

    const quantityDelta = roundStockQty(-diffToDeduct);
    const currentStock = Number(itemRow.stock_qty || 0);
    const nextBalance = roundStockQty(currentStock + quantityDelta);
    const unitCost = Number(itemRow.cost_price || 0);
    const totalCost = roundMoney(Math.abs(quantityDelta) * unitCost);
    const movementType = quantityDelta < 0 ? 'sale' : 'return';
    const refLabel = invoiceNumber || fallbackRefByItem.get(itemId) || '';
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

    await tx.run(
      `UPDATE catalog_items SET stock_qty = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?`,
      nextBalance,
      itemId,
      ownerId
    );
    await tx.run(
      `INSERT INTO inventory_movements (
        id, user_id, item_id, item_name, movement_type, quantity_delta, unit_cost, total_cost,
        balance_after, reference_type, reference_id, reference_label, note, movement_date,
        created_by_user_id, created_by_name
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'invoice', ?, ?, ?, ?, ?, ?)`,
      generateId('mov'),
      ownerId,
      itemId,
      itemRow.name || '',
      movementType,
      quantityDelta,
      unitCost,
      totalCost,
      nextBalance,
      invoiceId,
      refLabel,
      note,
      movDate,
      actorUserId,
      actorName
    );
  }
}

async function findOrphanedInvoiceMovements(client: DbClient, ownerId: string) {
  const [invRows, movRows] = await Promise.all([
    client.all('SELECT id, invoice_number, doc_type, status FROM invoices WHERE user_id = ?', ownerId) as Promise<
      Array<{ id: string; invoice_number: string | null; doc_type: string | null; status: string | null }>
    >,
    client.all(
      `SELECT id, item_id, item_name, quantity_delta, reference_id, reference_label
       FROM inventory_movements
       WHERE user_id = ? AND reference_type = 'invoice'`,
      ownerId
    ) as Promise<
      Array<{
        id: string;
        item_id: string | null;
        item_name: string | null;
        quantity_delta: number;
        reference_id: string | null;
        reference_label: string | null;
      }>
    >,
  ]);

  const invById = new Map(invRows.map((r) => [r.id, r]));
  const existingMovIds = new Set(movRows.map((m) => m.id));
  const grouped = new Map<
    string,
    {
      invoiceId: string;
      itemId: string;
      itemName: string;
      refLabel: string;
      netDelta: number;
      inv?: { id: string; invoice_number: string | null; doc_type: string | null; status: string | null };
    }
  >();

  for (const m of movRows) {
    const refId = typeof m.reference_id === 'string' ? m.reference_id.trim() : '';
    const itemId = typeof m.item_id === 'string' ? m.item_id.trim() : '';
    if (!refId || !itemId) continue;
    const key = `${refId}\u0000${itemId}`;
    const inv = invById.get(refId);
    const prev = grouped.get(key) || {
      invoiceId: refId,
      itemId,
      itemName: m.item_name || '',
      refLabel: inv?.invoice_number || m.reference_label || '',
      netDelta: 0,
      inv,
    };
    prev.netDelta = roundStockQty(prev.netDelta + Number(m.quantity_delta || 0));
    if (!prev.refLabel && m.reference_label) prev.refLabel = m.reference_label;
    if (!prev.itemName && m.item_name) prev.itemName = m.item_name;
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
    const isOrphanOrNonDeductible =
      !g.inv || g.inv.status === 'draft' || g.inv.doc_type === 'estimate';
    if (!isOrphanOrNonDeductible || g.netDelta >= -0.0001) continue;
    orphans.push({
      invoiceId: g.invoiceId,
      itemId: g.itemId,
      itemName: g.itemName,
      refLabel: g.refLabel,
      restoreQty: roundStockQty(Math.abs(g.netDelta)),
      reasonKind: !g.inv ? 'deleted' : g.inv.doc_type === 'estimate' ? 'estimate' : 'draft',
    });
  }

  return { orphans, existingMovIds };
}

async function reconcileOrphanedInvoiceMovements(
  tx: DbClient,
  ownerId: string,
  actorUserId: string,
  actorName: string
): Promise<number> {
  const { orphans, existingMovIds } = await findOrphanedInvoiceMovements(tx, ownerId);
  if (orphans.length === 0) return 0;

  const todayYmd = new Date().toISOString().slice(0, 10);
  let reconciled = 0;

  for (const orph of orphans) {
    const itemRow = (await tx.get(
      `SELECT id, name, stock_qty, cost_price FROM catalog_items WHERE id = ? AND user_id = ?`,
      orph.itemId,
      ownerId
    )) as any;
    if (!itemRow) continue;

    const nextBalance = roundStockQty(Number(itemRow.stock_qty || 0) + orph.restoreQty);
    const unitCost = Number(itemRow.cost_price || 0);
    const totalCost = roundMoney(orph.restoreQty * unitCost);
    const baseDetId = buildOrphanReversalMovementId(orph.invoiceId, orph.itemId);
    const movId = existingMovIds.has(baseDetId) ? generateId('mov') : baseDetId;
    existingMovIds.add(movId);

    const note =
      orph.reasonKind === 'deleted'
        ? `Invoice ${orph.refLabel} Deleted (Auto Reversal)`.trim()
        : orph.reasonKind === 'estimate'
          ? `Invoice ${orph.refLabel} Estimate (Auto Reversal)`.trim()
          : `Invoice ${orph.refLabel} Draft (Auto Reversal)`.trim();

    const insRes = await tx.run(
      `INSERT INTO inventory_movements (
        id, user_id, item_id, item_name, movement_type, quantity_delta, unit_cost, total_cost,
        balance_after, reference_type, reference_id, reference_label, note, movement_date,
        created_by_user_id, created_by_name
      ) VALUES (?, ?, ?, ?, 'return', ?, ?, ?, ?, 'invoice', ?, ?, ?, ?, ?, ?)
      ON CONFLICT DO NOTHING`,
      movId,
      ownerId,
      orph.itemId,
      itemRow.name || orph.itemName || '',
      orph.restoreQty,
      unitCost,
      totalCost,
      nextBalance,
      orph.invoiceId,
      orph.refLabel,
      note,
      todayYmd,
      actorUserId,
      actorName
    );
    if (insRes.changes > 0) {
      await tx.run(
        `UPDATE catalog_items SET stock_qty = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?`,
        nextBalance,
        orph.itemId,
        ownerId
      );
      reconciled += 1;
    }
  }

  return reconciled;
}

function mapInvoicePaymentRow(row: any) {
  return {
    id: row.id,
    invoiceId: row.invoice_id,
    receiptNumber: row.receipt_number || '',
    amount: Number(row.amount || 0),
    paymentDate: row.payment_date || '',
    method: VALID_INVOICE_PAYMENT_METHODS.has(row.method) ? row.method : 'cash',
    reference: row.reference || '',
    note: row.note || '',
    createdByUserId: row.created_by_user_id || row.created_by_uid || '',
    createdByName: row.created_by_name || '',
    createdAt: toIsoTimestamp(row.created_at),
  };
}

function mapInvoiceRow(row: any, lineItems: any[], payments: any[] = []) {
  const totalAmount = Number(row.total_amount || 0);
  const mappedPayments = payments.map(mapInvoicePaymentRow);
  const rawPaid = Number(row.paid_amount ?? (row.status === 'paid' ? totalAmount : 0));
  const paidAmount =
    row.status === 'paid' && rawPaid === 0 && mappedPayments.length === 0
      ? totalAmount
      : Math.min(totalAmount, Math.max(0, roundMoney(rawPaid)));

  return {
    id: row.id,
    invoiceNumber: row.invoice_number,
    docType: row.doc_type,
    clientId: row.client_id,
    clientName: row.client_name,
    profileId: row.profile_id,
    profileName: row.profile_name,
    issueDate: row.issue_date,
    dueDate: row.due_date,
    currency: row.currency,
    status: row.status,
    templateId: row.template_id,
    subtotal: Number(row.subtotal),
    taxRate: Number(row.tax_rate),
    taxAmount: Number(row.tax_amount),
    discountAmount: Number(row.discount_amount),
    totalAmount,
    paidAmount,
    payments: mappedPayments,
    notes: row.notes,
    shareToken: row.share_token || '',
    createdByUserId: row.created_by_user_id || '',
    createdByEmail: row.created_by_email || '',
    createdByName: row.created_by_name || '',
    lineItems: lineItems.map((li) => ({
      id: li.id,
      itemId: li.item_id ?? null,
      name: li.name,
      description: li.description,
      quantity: Number(li.quantity),
      unitPrice: Number(li.unit_price),
      lineTotal: Number(li.line_total),
    })),
    createdAt: toIsoTimestamp(row.created_at),
    updatedAt: toIsoTimestamp(row.updated_at || row.created_at),
  };
}

interface PresenceConnection {
  ws: WebSocket;
  workspaceOwnerId: string;
  userId: string;
  name: string;
  role: UserRole;
  sessionTokenHash: string;
  lastPongAt: number;
}

const ROLE_ORDER: Record<UserRole, number> = {
  owner: 0,
  manager: 1,
  staff: 2,
};

const workspacePresenceRooms = new Map<string, Set<PresenceConnection>>();

function getOnlineMembersForWorkspace(workspaceOwnerId: string) {
  const room = workspacePresenceRooms.get(workspaceOwnerId);
  if (!room || room.size === 0) return [];
  const deduped = new Map<string, { userId: string; name: string; role: UserRole }>();
  for (const conn of room) {
    if (conn.ws.readyState !== WebSocket.OPEN) continue;
    if (!deduped.has(conn.userId)) {
      deduped.set(conn.userId, {
        userId: conn.userId,
        name: conn.name,
        role: conn.role,
      });
    }
  }
  return Array.from(deduped.values()).sort(
    (a, b) =>
      ROLE_ORDER[a.role] - ROLE_ORDER[b.role] ||
      a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
  );
}

function broadcastWorkspacePresence(workspaceOwnerId: string) {
  const room = workspacePresenceRooms.get(workspaceOwnerId);
  if (!room || room.size === 0) return;
  const payload = JSON.stringify({
    type: 'presence:update',
    workspaceOwnerId,
    members: getOnlineMembersForWorkspace(workspaceOwnerId),
  });
  for (const conn of room) {
    if (conn.ws.readyState === WebSocket.OPEN) {
      conn.ws.send(payload);
    }
  }
}

function broadcastWorkspaceDeltaHint(workspaceOwnerId: string, actorUserId?: string) {
  if (!workspaceOwnerId) return;
  const room = workspacePresenceRooms.get(workspaceOwnerId);
  if (!room || room.size === 0) return;
  const payload = JSON.stringify({
    type: 'workspace:delta_hint',
    workspaceOwnerId,
    actorUserId: actorUserId || '',
    ts: new Date().toISOString(),
  });
  for (const conn of room) {
    if (conn.ws.readyState === WebSocket.OPEN && (!actorUserId || conn.userId !== actorUserId)) {
      conn.ws.send(payload);
    }
  }
}

function detachPresenceConnection(conn: PresenceConnection) {
  const room = workspacePresenceRooms.get(conn.workspaceOwnerId);
  if (!room) return;
  const removed = room.delete(conn);
  if (room.size === 0) {
    workspacePresenceRooms.delete(conn.workspaceOwnerId);
  } else if (removed) {
    broadcastWorkspacePresence(conn.workspaceOwnerId);
  }
}

function attachPresenceConnection(conn: PresenceConnection) {
  let room = workspacePresenceRooms.get(conn.workspaceOwnerId);
  if (!room) {
    room = new Set<PresenceConnection>();
    workspacePresenceRooms.set(conn.workspaceOwnerId, room);
  }
  room.add(conn);
  broadcastWorkspacePresence(conn.workspaceOwnerId);
}

function disconnectUserPresence(userId: string, sessionTokenHash?: string) {
  for (const [ownerId, room] of workspacePresenceRooms.entries()) {
    let changed = false;
    for (const conn of Array.from(room)) {
      const matchUser = conn.userId === userId;
      const matchToken = sessionTokenHash ? conn.sessionTokenHash === sessionTokenHash : true;
      if (matchUser && matchToken) {
        room.delete(conn);
        changed = true;
        try {
          conn.ws.close(4001, 'Session closed');
        } catch {
          // ignore
        }
      }
    }
    if (room.size === 0) {
      workspacePresenceRooms.delete(ownerId);
    } else if (changed) {
      broadcastWorkspacePresence(ownerId);
    }
  }
}

function updatePresenceMemberMetadata(userId: string, name: string, role?: UserRole) {
  for (const [ownerId, room] of workspacePresenceRooms.entries()) {
    let changed = false;
    for (const conn of room) {
      if (conn.userId === userId) {
        conn.name = name;
        if (role) conn.role = role;
        changed = true;
      }
    }
    if (changed) {
      broadcastWorkspacePresence(ownerId);
    }
  }
}

async function startServer() {
  await initDatabase();

  const app = express();
  const httpServer = http.createServer(app);
  const PORT = Number(process.env.PORT) || 3000;

  // Express 4 async route safety wrapper so rejected promises forward to global error handler
  const wrapHandler = (fn: any) => {
    if (typeof fn !== 'function' || fn.length === 4) return fn;
    return function wrappedAsyncHandler(req: Request, res: Response, next: NextFunction) {
      try {
        const result = fn(req, res, next);
        if (result && typeof result.catch === 'function') {
          result.catch(next);
        }
      } catch (err) {
        next(err);
      }
    };
  };
  for (const method of ['get', 'post', 'put', 'patch', 'delete'] as const) {
    const orig = (app as any)[method].bind(app);
    (app as any)[method] = (...args: any[]) => {
      if (method === 'get' && args.length === 1) {
        return orig(args[0]);
      }
      const wrappedArgs = args.map((arg, idx) => (idx === 0 ? arg : wrapHandler(arg)));
      return orig(...wrappedArgs);
    };
  }

  app.set('trust proxy', 1);
  app.use(compression({ threshold: 1024 }));
  app.use(express.json({ limit: '5mb' }));

  const WORKSPACE_MUTATION_PATH_RE =
    /^\/api\/(profiles|clients|items|inventory|accounting|invoices|staff|sample-data|reset-data|backup\/restore)/;
  app.use((req: Request, res: Response, next: express.NextFunction) => {
    if (
      (req.method === 'POST' ||
        req.method === 'PUT' ||
        req.method === 'PATCH' ||
        req.method === 'DELETE') &&
      WORKSPACE_MUTATION_PATH_RE.test(req.path)
    ) {
      res.on('finish', () => {
        if (res.statusCode >= 200 && res.statusCode < 400) {
          const authed = (req as AuthedRequest).user;
          if (authed?.workspaceOwnerId) {
            broadcastWorkspaceDeltaHint(authed.workspaceOwnerId, authed.id);
          }
        }
      });
    }
    next();
  });

  app.get('/api/health', async (_req: Request, res: Response) => {
    return res.json({ ok: true, db: db.driver });
  });

  // Safe, read-only server configuration status endpoint (booleans & driver info only; never returns secrets)
  app.get('/api/setup-status', async (req: Request, res: Response) => {
    const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
    if (refresh) {
      const currentDb = getDatabaseStatus();
      if (currentDb.databaseUrlConfigured && !currentDb.postgresConnected) {
        await initDatabase();
      }
    }

    const dbStatus = getDatabaseStatus();
    const envStatus = getSupabaseEnvStatus();
    const adminCheck = await verifySupabaseAdminConnection(refresh);

    const ready = Boolean(
      dbStatus.postgresConnected &&
        envStatus.supabaseUrlConfigured &&
        envStatus.supabasePublicKeyConfigured &&
        adminCheck.verified
    );

    return res.json({
      ready,
      dbDriver: dbStatus.driver,
      checks: {
        supabaseUrl: envStatus.supabaseUrlConfigured,
        supabasePublicKey: envStatus.supabasePublicKeyConfigured,
        databaseUrl: dbStatus.databaseUrlConfigured,
        databaseConnected: dbStatus.postgresConnected,
        serviceRoleKey: envStatus.supabaseServiceRoleKeyConfigured,
        serviceRoleVerified: adminCheck.verified,
        publicTablesReady: dbStatus.publicTablesReady,
      },
      usingEnvUrl: envStatus.usingEnvUrl,
      usingEnvPublicKey: envStatus.usingEnvPublicKey,
      databaseError: dbStatus.error,
      authAdminError: adminCheck.error,
    });
  });

  // --- Auth Routes ---
  const resetPrepareBuckets = new Map<string, { count: number; resetAt: number }>();

  app.get('/api/auth/registration-status', async (_req: Request, res: Response) => {
    const ownerExists = await hasRegisteredOwner();
    return res.json({ ownerExists });
  });

  app.post('/api/auth/register', async (req: Request, res: Response) => {
    const name = cleanStr(req.body?.name, 120);
    const mobileRaw = cleanStr(req.body?.mobileNumber, 30);
    const emailRaw = cleanStr(req.body?.email, 160);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (name.length < 2) {
      return res.status(400).json({ error: 'Please enter your full name (at least 2 characters).' });
    }
    const mobileNumber = mobileRaw ? normalizeMobileNumber(mobileRaw) : '';
    if (mobileNumber && !/^\+?[0-9]{7,16}$/.test(mobileNumber)) {
      return res.status(400).json({ error: 'Please enter a valid mobile number (e.g., 01712345678).' });
    }
    const email = emailRaw ? normalizeEmail(emailRaw) : '';
    if (email && !EMAIL_REGEX.test(email)) {
      return res.status(400).json({ error: 'Please enter a valid Gmail / email address.' });
    }
    if (!email && !mobileNumber) {
      return res
        .status(400)
        .json({ error: 'Please enter a valid email address or mobile number.' });
    }
    if (password.length < 6 || password.length > 128) {
      return res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
    }

    const userId = generateId('usr');
    const storedMobile = mobileNumber || makeMobilePlaceholder(userId);
    const passwordHash = hashPassword(password);

    const claimOutcome = await db.transaction(async (tx) => {
      if (await hasRegisteredOwner(tx)) {
        return { ok: false as const, status: 403, code: 'OWNER_ALREADY_EXISTS', error: 'An Admin / Owner account already exists on this server. Public registration is disabled. Please log in or ask the Admin for a staff account.' };
      }
      if (mobileNumber) {
        const existingMobile = await tx.get('SELECT id FROM users WHERE mobile_number = ?', mobileNumber);
        if (existingMobile) {
          return { ok: false as const, status: 409, code: 'MOBILE_EXISTS', error: 'An account with this mobile number already exists. Please log in.' };
        }
      }
      if (email) {
        const existingEmail = await tx.get('SELECT id FROM users WHERE LOWER(email) = ?', email);
        if (existingEmail) {
          return { ok: false as const, status: 409, code: 'EMAIL_EXISTS', error: 'An account with this email address already exists. Please log in.' };
        }
      }

      await tx.run(`INSERT INTO users (
            id, name, mobile_number, email, password_hash, role, data_scope, workspace_owner_id, status,
            default_currency, default_template, invoice_prefix, default_tax_rate
          ) VALUES (?, ?, ?, ?, ?, 'owner', 'all', ?, 'active', 'BDT', 'classic', 'INV-', 0)`, userId, name, storedMobile, email, passwordHash, userId);

      return { ok: true as const };
    });

    if (!claimOutcome.ok) {
      return res.status(claimOutcome.status).json({ error: claimOutcome.error, code: claimOutcome.code });
    }

    // Automatically create/sync user in Supabase Auth when SUPABASE_SERVICE_ROLE_KEY is configured
    const authSync = await syncUserToSupabaseAuth({
      email,
      mobileNumber,
      password,
      name,
      appUserId: userId,
      role: 'owner',
      defaultCurrency: 'BDT',
      defaultTemplate: 'classic',
      invoicePrefix: 'INV-',
      defaultTaxRate: 0,
    });
    if (authSync.authUid) {
      await db.run(
        `UPDATE users SET firebase_uid = ?, updated_at = datetime('now') WHERE id = ?`,
        authSync.authUid,
        userId
      );
    }

    const createdRow = (await db.get('SELECT * FROM users WHERE id = ?', userId)) as any;
    const mappedUser = mapUserAccountRow(createdRow);

    const token = await createSessionToken(userId);
    setSessionCookie(req, res, token);
    return res.status(201).json({
      token,
      user: {
        ...mappedUser,
        authMode: 'mobile',
      },
    });
  });

  // Ensures legacy DB-only email accounts exist in Supabase Auth before sending a password reset link.
  // Always returns { ok: true } for valid emails to avoid revealing account existence.
  app.post('/api/auth/prepare-email-reset', async (req: Request, res: Response) => {
    const email = normalizeEmail(cleanStr(req.body?.email, 160));
    if (!email || !EMAIL_REGEX.test(email)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }

    const ipKey = String(req.ip || req.socket?.remoteAddress || 'unknown');
    const now = Date.now();
    const bucket = resetPrepareBuckets.get(ipKey);
    if (bucket && bucket.resetAt > now) {
      if (bucket.count >= 12) {
        return res.status(429).json({ error: 'Too many reset requests. Please try again shortly.' });
      }
      bucket.count += 1;
    } else {
      resetPrepareBuckets.set(ipKey, { count: 1, resetAt: now + 15 * 60 * 1000 });
    }

    try {
      const existing = (await db.get(
        `SELECT id, name, mobile_number, email, role, firebase_uid, default_currency, default_template, invoice_prefix, default_tax_rate
         FROM users WHERE LOWER(email) = ? LIMIT 1`,
        email
      )) as any;

      if (existing && (!existing.firebase_uid || !String(existing.firebase_uid).trim())) {
        const tempPassword = crypto.randomBytes(24).toString('hex');
        const syncRes = await syncUserToSupabaseAuth({
          email,
          mobileNumber: exposeMobileNumber(existing.mobile_number),
          password: tempPassword,
          name: existing.name || 'Workspace User',
          appUserId: existing.id,
          role: normalizeRole(existing.role),
          defaultCurrency: existing.default_currency || 'BDT',
          defaultTemplate: existing.default_template || 'classic',
          invoicePrefix: existing.invoice_prefix || 'INV-',
          defaultTaxRate: Number(existing.default_tax_rate || 0),
          updatePasswordIfExisting: false,
        });
        if (syncRes.authUid) {
          await db.run(
            `UPDATE users SET firebase_uid = ?, updated_at = datetime('now') WHERE id = ?`,
            syncRes.authUid,
            existing.id
          );
        }
      }
    } catch (err) {
      console.warn('[PasswordReset] prepare-email-reset warning:', (err as any)?.message || err);
    }

    return res.json({ ok: true });
  });

  // Syncs a Supabase password reset back into the local/Postgres users table so mobile/legacy login uses the new password too.
  app.post('/api/auth/sync-password-reset', async (req: Request, res: Response) => {
    const authHeader = req.headers.authorization || '';
    const accessToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const newPassword = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!accessToken) {
      return res.status(401).json({ error: 'Verified reset session is required.' });
    }
    if (newPassword.length < 6 || newPassword.length > 128) {
      return res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
    }

    let verified: { uid: string; email: string } | null = null;
    try {
      verified = await verifySupabaseAccessToken(accessToken);
    } catch {
      return res.status(401).json({ error: 'Invalid or expired reset session token.' });
    }
    if (!verified?.email) {
      return res.status(401).json({ error: 'Invalid or expired reset session token.' });
    }

    const email = normalizeEmail(verified.email);
    const passwordHash = hashPassword(newPassword);
    const matchedRows = (await db.all(
      'SELECT id FROM users WHERE LOWER(email) = ?',
      email
    )) as Array<{ id: string }>;

    for (const row of matchedRows) {
      await db.run(
        `UPDATE users SET password_hash = ?, firebase_uid = COALESCE(NULLIF(firebase_uid, ''), ?), updated_at = datetime('now') WHERE id = ?`,
        passwordHash,
        verified.uid,
        row.id
      );
      await db.run('DELETE FROM sessions WHERE user_id = ?', row.id);
    }

    return res.json({ ok: true, updated: matchedRows.length });
  });

  app.post('/api/auth/login', async (req: Request, res: Response) => {
    const identifierRaw = cleanStr(req.body?.identifier ?? req.body?.mobileNumber, 160);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!identifierRaw || !password || identifierRaw.startsWith('__nomobile_')) {
      return res
        .status(400)
        .json({ error: 'Mobile number or Gmail address and password are required.' });
    }

    const isEmailLogin = identifierRaw.includes('@');
    let userRow: any;

    if (isEmailLogin) {
      const normalizedEmail = normalizeEmail(identifierRaw);
      userRow = await db.get(`SELECT u.*, o.name AS owner_name,
                  o.default_currency AS owner_default_currency,
                  o.default_template AS owner_default_template,
                  o.invoice_prefix AS owner_invoice_prefix,
                  o.default_tax_rate AS owner_default_tax_rate,
                  o.whatsapp_message_template AS owner_whatsapp_message_template
           FROM users u
           LEFT JOIN users o ON o.id = COALESCE(NULLIF(u.workspace_owner_id, ''), u.id)
           WHERE LOWER(u.email) = ?
           ORDER BY CASE WHEN u.status = 'active' THEN 0 ELSE 1 END,
                    CASE WHEN u.role = 'owner' THEN 0 ELSE 1 END
           LIMIT 1`, normalizedEmail);
    } else {
      const mobileNumber = normalizeMobileNumber(identifierRaw);
      if (!mobileNumber || mobileNumber.startsWith('__nomobile_')) {
        return res.status(400).json({ error: 'Please enter a valid mobile number or Gmail.' });
      }
      userRow = await db.get(`SELECT u.*, o.name AS owner_name,
                  o.default_currency AS owner_default_currency,
                  o.default_template AS owner_default_template,
                  o.invoice_prefix AS owner_invoice_prefix,
                  o.default_tax_rate AS owner_default_tax_rate,
                  o.whatsapp_message_template AS owner_whatsapp_message_template
           FROM users u
           LEFT JOIN users o ON o.id = COALESCE(NULLIF(u.workspace_owner_id, ''), u.id)
           WHERE u.mobile_number = ?`, mobileNumber);
    }

    if (!userRow || !userRow.password_hash || !verifyPassword(password, userRow.password_hash)) {
      return res.status(401).json({ error: 'Invalid mobile number / Gmail or password.' });
    }

    if (normalizeStatus(userRow.status) !== 'active') {
      return res
        .status(403)
        .json({ error: 'Your staff account is currently disabled. Please contact the workspace owner.' });
    }

    const token = await createSessionToken(userRow.id);
    setSessionCookie(req, res, token);
    const mapped = mapUserAccountRow(userRow);
    return res.json({
      token,
      user: {
        ...mapped,
        authMode: 'mobile',
      },
    });
  });

  const handleCloudSession = async (req: Request, res: Response) => {
    const rawToken =
      typeof req.body?.accessToken === 'string'
        ? req.body.accessToken.trim()
        : typeof req.body?.idToken === 'string'
          ? req.body.idToken.trim()
          : '';
    if (!rawToken) {
      return res.status(400).json({ error: 'Supabase access token is required.' });
    }

    let verified;
    try {
      verified = await verifySupabaseAccessToken(rawToken);
    } catch {
      return res.status(401).json({ error: 'Invalid or expired Supabase session token.' });
    }
    if (!verified) {
      return res.status(401).json({ error: 'Invalid or expired Supabase session token.' });
    }

    const email = normalizeEmail(verified.email);
    const userRow = (await db.get(`SELECT u.*, o.name AS owner_name,
                o.default_currency AS owner_default_currency,
                o.default_template AS owner_default_template,
                o.invoice_prefix AS owner_invoice_prefix,
                o.default_tax_rate AS owner_default_tax_rate,
                o.whatsapp_message_template AS owner_whatsapp_message_template
         FROM users u
         LEFT JOIN users o ON o.id = COALESCE(NULLIF(u.workspace_owner_id, ''), u.id)
         WHERE (u.firebase_uid = ? AND u.firebase_uid != '')
            OR (LOWER(u.email) = ? AND u.email != '')
         ORDER BY CASE WHEN u.status = 'active' THEN 0 ELSE 1 END,
                  CASE WHEN u.role != 'owner' THEN 0 ELSE 1 END
         LIMIT 1`, verified.uid, email)) as any;

    if (!userRow) {
      return res.json({ matched: false });
    }

    if (normalizeStatus(userRow.status) !== 'active') {
      return res.status(403).json({
        error: 'Your staff account is currently disabled. Please contact the workspace owner.',
      });
    }

    if (!userRow.firebase_uid) {
      await db.run(`UPDATE users SET firebase_uid = ?, updated_at = datetime('now') WHERE id = ?`, verified.uid, userRow.id);
    }

    const token = await createSessionToken(userRow.id);
    setSessionCookie(req, res, token);
    const mapped = mapUserAccountRow(userRow);
    return res.json({
      matched: true,
      token,
      user: {
        ...mapped,
        authMode: 'mobile',
      },
    });
  };

  app.post('/api/auth/cloud-session', handleCloudSession);
  app.post('/api/auth/google-session', handleCloudSession);

  // Syncs backup Mobile/Email + Password credentials for a verified Supabase Owner and their Staff
  app.post('/api/auth/cloud-sync-credentials', async (req: Request, res: Response) => {
    const rawToken =
      typeof req.body?.accessToken === 'string'
        ? req.body.accessToken.trim()
        : typeof req.body?.idToken === 'string'
          ? req.body.idToken.trim()
          : '';
    const action = cleanStr(req.body?.action, 40);
    if (!rawToken) {
      return res.status(400).json({ error: 'Supabase access token is required.' });
    }

    let verified;
    try {
      verified = await verifySupabaseAccessToken(rawToken);
    } catch {
      return res.status(401).json({ error: 'Invalid or expired Supabase session token.' });
    }
    if (!verified) {
      return res.status(401).json({ error: 'Invalid or expired Supabase session token.' });
    }

    const ownerEmail = normalizeEmail(verified.email);

    let ownerRow = (await db.get(`SELECT * FROM users WHERE firebase_uid = ? AND role = 'owner' LIMIT 1`, verified.uid)) as any;

    if (!ownerRow) {
      ownerRow = (await db.get(`SELECT * FROM users WHERE LOWER(email) = ? AND role = 'owner' LIMIT 1`, ownerEmail)) as any;
    }

    if (!ownerRow) {
      const claimOwner = await db.transaction(async (tx) => {
        if (await hasRegisteredOwner(tx)) {
          return { locked: true as const };
        }
        const newOwnerId = generateId('usr');
        const ownerName = cleanStr(req.body?.ownerName || verified.name, 120) || 'Workspace Owner';
        await tx.run(`INSERT INTO users (
              id, name, mobile_number, email, password_hash, role, workspace_owner_id, status, firebase_uid,
              default_currency, default_template, invoice_prefix, default_tax_rate
            ) VALUES (?, ?, ?, ?, '', 'owner', ?, 'active', ?, 'BDT', 'classic', 'INV-', 0)`, newOwnerId, ownerName, makeMobilePlaceholder(newOwnerId), ownerEmail, newOwnerId, verified.uid);
        const created = await tx.get('SELECT * FROM users WHERE id = ?', newOwnerId);
        return { locked: false as const, row: created };
      });
      if (claimOwner.locked) {
        return res.status(403).json({
          error: 'An Admin / Owner account already exists. Public registration is disabled.',
          code: 'OWNER_ALREADY_EXISTS',
        });
      }
      ownerRow = claimOwner.row;
    } else if (!ownerRow.firebase_uid) {
      await db.run(`UPDATE users SET firebase_uid = ?, email = ?, updated_at = datetime('now') WHERE id = ?`, verified.uid, ownerEmail, ownerRow.id);
    }

    if (action === 'owner_credentials') {
      const mobileRaw = cleanStr(req.body?.mobileNumber, 30);
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const mobileNumber = mobileRaw ? normalizeMobileNumber(mobileRaw) : '';

      if (mobileNumber && !/^\+?[0-9]{7,16}$/.test(mobileNumber)) {
        return res.status(400).json({ error: 'Please enter a valid mobile number (e.g., 01712345678).' });
      }
      if (password && (password.length < 6 || password.length > 128)) {
        return res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
      }
      if (!mobileNumber && !password) {
        return res.status(400).json({ error: 'Enter a mobile number or a password to save.' });
      }
      if (mobileNumber) {
        const conflict = await db.get('SELECT id FROM users WHERE mobile_number = ? AND id != ?', mobileNumber, ownerRow.id);
        if (conflict) {
          return res.status(409).json({ error: 'This mobile number is already used by another account.' });
        }
      }

      const nextMobile = mobileNumber || ownerRow.mobile_number;
      const nextHash = password ? hashPassword(password) : ownerRow.password_hash;
      await db.run(`UPDATE users
           SET mobile_number = ?, email = ?, password_hash = ?, updated_at = datetime('now')
           WHERE id = ?`, nextMobile, ownerEmail, nextHash, ownerRow.id);

      return res.json({
        ok: true,
        mobileNumber: exposeMobileNumber(nextMobile),
        email: ownerEmail,
        hasPassword: Boolean(nextHash && nextHash.includes(':')),
      });
    }

    if (action === 'upsert_staff') {
      const staffBody = req.body?.staff || {};
      const staffId = cleanStr(staffBody.id, 128) || generateId('stf');
      const name = cleanStr(staffBody.name, 120);
      const email = staffBody.email ? normalizeEmail(cleanStr(staffBody.email, 160)) : '';
      const mobileRaw = cleanStr(staffBody.mobileNumber, 30);
      const mobileNumber = mobileRaw ? normalizeMobileNumber(mobileRaw) : '';
      const password = typeof staffBody.password === 'string' ? staffBody.password : '';
      const role = VALID_STAFF_ROLES.has(staffBody.role) ? staffBody.role : 'staff';
      const dataScope = VALID_DATA_SCOPES.has(staffBody.dataScope) ? staffBody.dataScope : 'all';
      const status = VALID_ACCOUNT_STATUSES.has(staffBody.status) ? staffBody.status : 'active';

      if (name.length < 2) {
        return res.status(400).json({ error: 'Staff name is required.' });
      }
      if (email && !EMAIL_REGEX.test(email)) {
        return res.status(400).json({ error: 'Please enter a valid Gmail address for this staff member.' });
      }
      if (mobileNumber && !/^\+?[0-9]{7,16}$/.test(mobileNumber)) {
        return res.status(400).json({ error: 'Please enter a valid mobile number for this staff member.' });
      }
      if (password && (password.length < 6 || password.length > 128)) {
        return res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
      }

      const existing = (await db.get(`SELECT * FROM users
           WHERE id = ? AND workspace_owner_id = ? AND role != 'owner'`, staffId, ownerRow.id)) as any;

      if (mobileNumber) {
        const conflict = await db.get('SELECT id FROM users WHERE mobile_number = ? AND id != ?', mobileNumber, existing ? existing.id : '');
        if (conflict) {
          return res.status(409).json({ error: 'This mobile number is already assigned to another account.' });
        }
      }
      if (email) {
        const conflictEmail = await db.get('SELECT id FROM users WHERE LOWER(email) = ? AND id != ?', email, existing ? existing.id : '');
        if (conflictEmail) {
          return res.status(409).json({ error: 'This Gmail address is already assigned to another account.' });
        }
      }

      if (existing) {
        const nextMobile = mobileNumber || existing.mobile_number || makeMobilePlaceholder(existing.id);
        const nextHash = password ? hashPassword(password) : existing.password_hash;
        await db.run(`UPDATE users
             SET name = ?, email = ?, mobile_number = ?, password_hash = ?, role = ?, data_scope = ?, status = ?, updated_at = datetime('now')
             WHERE id = ? AND workspace_owner_id = ?`, name, email, nextMobile, nextHash, role, dataScope, status, existing.id, ownerRow.id);
        if (status !== 'active') {
          await db.run('DELETE FROM sessions WHERE user_id = ?', existing.id);
          disconnectUserPresence(existing.id);
        } else {
          updatePresenceMemberMetadata(existing.id, name, role as UserRole);
        }
      } else {
        const storedMobile = mobileNumber || makeMobilePlaceholder(staffId);
        const storedHash = password ? hashPassword(password) : '';
        await db.run(`INSERT INTO users (
              id, name, mobile_number, email, password_hash, role, data_scope, workspace_owner_id, status,
              default_currency, default_template, invoice_prefix, default_tax_rate
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'BDT', 'classic', 'INV-', 0)`, staffId, name, storedMobile, email, storedHash, role, dataScope, ownerRow.id, status);
      }
      await clearTombstone(ownerRow.id, 'staff', staffId);

      return res.json({ ok: true });
    }

    if (action === 'delete_staff') {
      const staffId = cleanStr(req.body?.staffId, 128);
      if (staffId) {
        await db.run('DELETE FROM sessions WHERE user_id = ?', staffId);
        await db.run(`DELETE FROM users WHERE id = ? AND workspace_owner_id = ? AND role != 'owner'`, staffId, ownerRow.id);
        await recordTombstone(ownerRow.id, 'staff', staffId);
        disconnectUserPresence(staffId);
      }
      return res.json({ ok: true });
    }

    return res.status(400).json({ error: 'Unsupported sync action.' });
  });

  // One-click Link Cloud Account (Supabase) for Mobile-authenticated Owners
  const handleLinkCloudAccount = async (req: AuthedRequest, res: Response) => {
    const rawToken =
      typeof req.body?.accessToken === 'string'
        ? req.body.accessToken.trim()
        : typeof req.body?.idToken === 'string'
          ? req.body.idToken.trim()
          : '';
    if (!rawToken) {
      return res.status(400).json({ error: 'Supabase access token is required.' });
    }

    let verified;
    try {
      verified = await verifySupabaseAccessToken(rawToken);
    } catch {
      return res.status(401).json({ error: 'Invalid or expired Supabase session token.' });
    }
    if (!verified) {
      return res.status(401).json({ error: 'Invalid or expired Supabase session token.' });
    }

    const ownerId = req.user!.id;
    const verifiedEmail = normalizeEmail(verified.email);

    const conflicting = (await db.all(`SELECT * FROM users
         WHERE id != ?
           AND ((firebase_uid = ? AND firebase_uid != '') OR (LOWER(email) = ? AND email != ''))`, ownerId, verified.uid, verifiedEmail)) as any[];

    for (const row of conflicting) {
      const isStubCloudOwner =
        row.role === 'owner' &&
        (String(row.mobile_number || '').startsWith('__nomobile_') ||
          row.mobile_number === req.user!.mobileNumber);
      if (!isStubCloudOwner) {
        return res.status(409).json({
          error: 'This cloud account is already linked to a different user account.',
        });
      }
    }

    await db.transaction(async (tx) => {
      for (const stub of conflicting) {
        await tx.run('UPDATE business_profiles SET user_id = ? WHERE user_id = ?', ownerId, stub.id);
        await tx.run('UPDATE clients SET user_id = ? WHERE user_id = ?', ownerId, stub.id);
        await tx.run('UPDATE catalog_items SET user_id = ? WHERE user_id = ?', ownerId, stub.id);
        await tx.run('UPDATE invoices SET user_id = ? WHERE user_id = ?', ownerId, stub.id);
        await tx.run(`UPDATE users SET workspace_owner_id = ? WHERE workspace_owner_id = ? AND id != ?`, ownerId, stub.id, stub.id);
        await tx.run('INSERT INTO sync_tombstones (owner_id, entity_type, entity_id, deleted_at) SELECT ?, entity_type, entity_id, deleted_at FROM sync_tombstones WHERE owner_id = ? ON CONFLICT DO NOTHING', ownerId, stub.id);
        await tx.run('DELETE FROM sessions WHERE user_id = ?', stub.id);
        await tx.run('DELETE FROM users WHERE id = ?', stub.id);
      }

      await tx.run(`UPDATE users
           SET firebase_uid = ?, email = ?, updated_at = datetime('now')
           WHERE id = ?`, verified.uid, verifiedEmail, ownerId);
    });

    const updated = await db.get('SELECT * FROM users WHERE id = ?', ownerId);
    return res.json({
      ok: true,
      user: {
        ...mapUserAccountRow(updated),
        authMode: 'mobile',
      },
    });
  };

  app.post('/api/auth/link-cloud', requireAuth, requireOwner, handleLinkCloudAccount);
  app.post('/api/auth/link-google', requireAuth, requireOwner, handleLinkCloudAccount);

  // Two-Way Deterministic Workspace Merge & Sync (Supabase PostgreSQL <-> Server SQLite)
  app.post('/api/sync/workspace', async (req: Request, res: Response) => {
    const rawToken =
      typeof req.body?.accessToken === 'string'
        ? req.body.accessToken.trim()
        : typeof req.body?.idToken === 'string'
          ? req.body.idToken.trim()
          : '';
    if (!rawToken) {
      return res.status(400).json({ error: 'Supabase access token is required for sync.' });
    }

    let verified;
    try {
      verified = await verifySupabaseAccessToken(rawToken);
    } catch {
      return res.status(401).json({ error: 'Invalid or expired Supabase session token.' });
    }
    if (!verified) {
      return res.status(401).json({ error: 'Invalid or expired Supabase session token.' });
    }

    const verifiedEmail = normalizeEmail(verified.email);
    const isStaffHint = req.body?.roleHint === 'staff' || req.body?.roleHint === 'manager';

    let actingRow = (await db.get(`SELECT u.*, o.name AS owner_name,
                o.default_currency AS owner_default_currency,
                o.default_template AS owner_default_template,
                o.invoice_prefix AS owner_invoice_prefix,
                o.default_tax_rate AS owner_default_tax_rate,
                o.whatsapp_message_template AS owner_whatsapp_message_template
         FROM users u
         LEFT JOIN users o ON o.id = COALESCE(NULLIF(u.workspace_owner_id, ''), u.id)
         WHERE (u.firebase_uid = ? AND u.firebase_uid != '')
            OR (LOWER(u.email) = ? AND u.email != '')
         ORDER BY CASE WHEN u.status = 'active' THEN 0 ELSE 1 END,
                  CASE WHEN u.role != 'owner' THEN 0 ELSE 1 END
         LIMIT 1`, verified.uid, verifiedEmail)) as any;

    if (!actingRow) {
      if (isStaffHint) {
        return res.json({ linked: false });
      }
      const claimRes = await db.transaction(async (tx) => {
        if (await hasRegisteredOwner(tx)) {
          return { locked: true as const };
        }
        const newOwnerId = generateId('usr');
        const ownerPrefs = req.body?.ownerPrefs || {};
        const ownerName = cleanStr(ownerPrefs.name || verified.name, 120) || 'Workspace Owner';
        const defaultCurrency = VALID_CURRENCIES.has(ownerPrefs.defaultCurrency)
          ? ownerPrefs.defaultCurrency
          : 'BDT';
        const defaultTemplate = VALID_TEMPLATES.has(ownerPrefs.defaultTemplate)
          ? ownerPrefs.defaultTemplate
          : 'classic';
        const invoicePrefix = cleanStr(ownerPrefs.invoicePrefix, 20) || 'INV-';
        const defaultTaxRate = cleanNum(ownerPrefs.defaultTaxRate, 0, 100);

        await tx.run(`INSERT INTO users (
              id, name, mobile_number, email, password_hash, role, data_scope, workspace_owner_id, status, firebase_uid,
              default_currency, default_template, invoice_prefix, default_tax_rate
            ) VALUES (?, ?, ?, ?, '', 'owner', 'all', ?, 'active', ?, ?, ?, ?, ?)`, newOwnerId,
            ownerName,
            makeMobilePlaceholder(newOwnerId),
            verifiedEmail,
            newOwnerId,
            verified.uid,
            defaultCurrency,
            defaultTemplate,
            invoicePrefix,
            defaultTaxRate);
        const created = await tx.get('SELECT * FROM users WHERE id = ?', newOwnerId);
        return { locked: false as const, row: created };
      });
      if (claimRes.locked) {
        return res.status(403).json({
          error: 'An Admin / Owner account already exists on this server. Only the registered Admin or invited staff can access this workspace.',
          code: 'OWNER_ALREADY_EXISTS',
        });
      }
      actingRow = claimRes.row;
    } else if (!actingRow.firebase_uid) {
      await db.run(`UPDATE users SET firebase_uid = ?, updated_at = datetime('now') WHERE id = ?`, verified.uid, actingRow.id);
      actingRow.firebase_uid = verified.uid;
    }

    if (normalizeStatus(actingRow.status) !== 'active') {
      return res.status(403).json({
        error: 'Your staff account is currently disabled. Please contact the workspace owner.',
      });
    }

    const actingUser = mapUserAccountRow(actingRow);
    const ownerId = actingUser.workspaceOwnerId;
    const canManage = actingUser.role === 'owner' || actingUser.role === 'manager';

    const inProfiles = Array.isArray(req.body?.profiles) ? req.body.profiles.slice(0, 500) : [];
    const inClients = Array.isArray(req.body?.clients) ? req.body.clients.slice(0, 2000) : [];
    const inItems = Array.isArray(req.body?.items) ? req.body.items.slice(0, 2000) : [];
    const inInvoices = Array.isArray(req.body?.invoices) ? req.body.invoices.slice(0, 2000) : [];
    const inMovements = Array.isArray(req.body?.inventoryMovements) ? req.body.inventoryMovements.slice(0, 3000) : [];
    const inAccounting =
      canManage && Array.isArray(req.body?.accountingEntries)
        ? req.body.accountingEntries.slice(0, 3000)
        : [];
    const inStaff =
      actingUser.role === 'owner' && Array.isArray(req.body?.staff)
        ? req.body.staff.slice(0, 200)
        : [];
    const inDeleted = Array.isArray(req.body?.deleted) ? req.body.deleted.slice(0, 500) : [];

    let pushedToServer = 0;

    await db.transaction(async (tx) => {
      const deferredInvoiceDeletes: Array<{ entityId: string; delTs: string }> = [];

      // 1. Apply incoming deletion tombstones (strictly respecting RBAC)
      for (const del of inDeleted) {
        const entityType = cleanStr(del?.entityType, 24);
        const entityId = cleanStr(del?.entityId, 128);
        if (!VALID_SYNC_ENTITY_TYPES.has(entityType) || !SAFE_ID_REGEX.test(entityId)) continue;
        const delTs = toIsoTimestamp(del?.deletedAt);
        if (entityType === 'staff') {
          if (actingUser.role !== 'owner') continue;
          await tx.run('DELETE FROM sessions WHERE user_id = ?', entityId);
          await tx.run(`DELETE FROM users WHERE id = ? AND workspace_owner_id = ? AND id != ?`, entityId, ownerId, ownerId);
          await recordTombstone(ownerId, 'staff', entityId, delTs, tx);
          disconnectUserPresence(entityId);
        } else if (entityType === 'invoice') {
          if (!canManage) continue;
          const existingInv = await tx.get('SELECT * FROM invoices WHERE id = ? AND user_id = ?', entityId, ownerId);
          if (existingInv && canUserAccessInvoiceRow(actingUser, existingInv)) {
            await recordTombstone(ownerId, 'invoice', entityId, delTs, tx);
            deferredInvoiceDeletes.push({ entityId, delTs });
          }
        } else if (entityType === 'item' && canManage) {
          await tx.run('DELETE FROM catalog_items WHERE id = ? AND user_id = ?', entityId, ownerId);
          await recordTombstone(ownerId, 'item', entityId, delTs, tx);
        } else if (entityType === 'client' && canManage) {
          const used = (await tx.get('SELECT COUNT(*) as cnt FROM invoices WHERE client_id = ? AND user_id = ?', entityId, ownerId)) as { cnt: number };
          if (used.cnt === 0) {
            await tx.run('DELETE FROM clients WHERE id = ? AND user_id = ?', entityId, ownerId);
            await recordTombstone(ownerId, 'client', entityId, delTs, tx);
          }
        } else if (entityType === 'profile' && canManage) {
          const used = (await tx.get('SELECT COUNT(*) as cnt FROM invoices WHERE profile_id = ? AND user_id = ?', entityId, ownerId)) as { cnt: number };
          if (used.cnt === 0) {
            await tx.run('DELETE FROM business_profiles WHERE id = ? AND user_id = ?', entityId, ownerId);
            await recordTombstone(ownerId, 'profile', entityId, delTs, tx);
          }
        } else if (entityType === 'inventory_movement' && canManage) {
          await tx.run(
            `DELETE FROM inventory_movements WHERE id = ? AND user_id = ?`,
            entityId,
            ownerId
          );
          await recordTombstone(ownerId, 'inventory_movement', entityId, delTs, tx);
        } else if (entityType === 'accounting_entry' && canManage) {
          await tx.run('DELETE FROM accounting_entries WHERE id = ? AND user_id = ?', entityId, ownerId);
          await recordTombstone(ownerId, 'accounting_entry', entityId, delTs, tx);
        }
      }

      // 2. Load server tombstones to prevent resurrecting deleted records
      const tombRows = (await tx.all('SELECT entity_type, entity_id, deleted_at FROM sync_tombstones WHERE owner_id = ?', ownerId)) as Array<{ entity_type: string; entity_id: string; deleted_at: string }>;
      const tombMap = new Map<string, number>();
      for (const tr of tombRows) {
        tombMap.set(`${tr.entity_type}:${tr.entity_id}`, parseTimestampMs(tr.deleted_at));
      }

      const isTombstoned = (type: string, id: string, incomingUpdatedAt: string): boolean => {
        const deletedMs = tombMap.get(`${type}:${id}`);
        if (!deletedMs) return false;
        return deletedMs >= parseTimestampMs(incomingUpdatedAt);
      };

      // 3. Merge Profiles
      for (const p of inProfiles) {
        const id = cleanStr(p?.id, 128);
        const name = cleanStr(p?.name, 140);
        if (!SAFE_ID_REGEX.test(id) || !name) continue;
        const incUpdated = toIsoTimestamp(p?.updatedAt || p?.createdAt);
        const incCreated = toIsoTimestamp(p?.createdAt);
        if (isTombstoned('profile', id, incUpdated)) continue;

        const existing = (await tx.get('SELECT id, updated_at, created_at FROM business_profiles WHERE id = ? AND user_id = ?', id, ownerId)) as any;

        if (!existing) {
          if (!canManage) continue;
          await tx.run(`INSERT INTO business_profiles (id, user_id, name, address, phone_number, email, tax_id, payment_notes, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`, id,
              ownerId,
              name,
              cleanStr(p?.address, 400),
              cleanStr(p?.phoneNumber, 40),
              cleanStr(p?.email, 160),
              cleanStr(p?.taxId, 80),
              cleanStr(p?.paymentNotes, 600),
              incCreated,
              incUpdated);
          pushedToServer += 1;
        } else if (canManage && parseTimestampMs(incUpdated) > parseTimestampMs(existing.updated_at || existing.created_at)) {
          await tx.run(`UPDATE business_profiles
               SET name = ?, address = ?, phone_number = ?, email = ?, tax_id = ?, payment_notes = ?, updated_at = ?
               WHERE id = ? AND user_id = ?`, name,
              cleanStr(p?.address, 400),
              cleanStr(p?.phoneNumber, 40),
              cleanStr(p?.email, 160),
              cleanStr(p?.taxId, 80),
              cleanStr(p?.paymentNotes, 600),
              incUpdated,
              id,
              ownerId);
          pushedToServer += 1;
        }
      }

      // 4. Merge Clients
      for (const c of inClients) {
        const id = cleanStr(c?.id, 128);
        const name = cleanStr(c?.name, 140);
        if (!SAFE_ID_REGEX.test(id) || !name) continue;
        const incUpdated = toIsoTimestamp(c?.updatedAt || c?.createdAt);
        const incCreated = toIsoTimestamp(c?.createdAt);
        if (isTombstoned('client', id, incUpdated)) continue;

        const existing = (await tx.get('SELECT id, updated_at, created_at, portal_token FROM clients WHERE id = ? AND user_id = ?', id, ownerId)) as any;
        const incomingPortalToken = cleanStr(c?.portalToken, 64);
        const safeIncomingToken =
          incomingPortalToken && /^[a-zA-Z0-9_-]{12,64}$/.test(incomingPortalToken)
            ? incomingPortalToken
            : '';

        if (!existing) {
          const portalToken = safeIncomingToken || generateShareToken();
          await tx.run(`INSERT INTO clients (id, user_id, name, address, phone_number, email, notes, portal_token, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`, id,
              ownerId,
              name,
              cleanStr(c?.address, 400),
              cleanStr(c?.phoneNumber, 40),
              cleanStr(c?.email, 160),
              cleanStr(c?.notes, 600),
              portalToken,
              incCreated,
              incUpdated);
          pushedToServer += 1;
        } else if (parseTimestampMs(incUpdated) > parseTimestampMs(existing.updated_at || existing.created_at)) {
          const nextToken = safeIncomingToken || existing.portal_token || generateShareToken();
          await tx.run(`UPDATE clients
               SET name = ?, address = ?, phone_number = ?, email = ?, notes = ?, portal_token = ?, updated_at = ?
               WHERE id = ? AND user_id = ?`, name,
              cleanStr(c?.address, 400),
              cleanStr(c?.phoneNumber, 40),
              cleanStr(c?.email, 160),
              cleanStr(c?.notes, 600),
              nextToken,
              incUpdated,
              id,
              ownerId);
          pushedToServer += 1;
        }
      }

      // 5. Merge Catalog Items
      for (const it of inItems) {
        const id = cleanStr(it?.id, 128);
        const name = cleanStr(it?.name, 160);
        if (!SAFE_ID_REGEX.test(id) || !name) continue;
        const incUpdated = toIsoTimestamp(it?.updatedAt || it?.createdAt);
        const incCreated = toIsoTimestamp(it?.createdAt);
        if (isTombstoned('item', id, incUpdated)) continue;

        const existing = (await tx.get('SELECT id, updated_at, created_at FROM catalog_items WHERE id = ? AND user_id = ?', id, ownerId)) as any;

        const sku = cleanStr(it?.sku, 80);
        const category = cleanStr(it?.category, 80);
        const costPrice = cleanNum(it?.costPrice, 0, 1_000_000_000);
        const stockQty = cleanNum(it?.stockQty, -1_000_000, 1_000_000_000);
        const lowStockAlert = cleanNum(it?.lowStockAlert ?? 5, 0, 1_000_000);
        const trackStock = it?.trackStock ? 1 : 0;
        const showInInvoice = it?.showInInvoice === false ? 0 : 1;

        if (!existing) {
          await tx.run(`INSERT INTO catalog_items (
                id, user_id, name, description, unit_price, unit_label,
                sku, category, cost_price, stock_qty, low_stock_alert, track_stock, show_in_invoice, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
              id,
              ownerId,
              name,
              cleanStr(it?.description, 500),
              cleanNum(it?.unitPrice, 0, 1_000_000_000),
              cleanStr(it?.unitLabel, 40) || 'Unit',
              sku,
              category,
              costPrice,
              stockQty,
              lowStockAlert,
              trackStock,
              showInInvoice,
              incCreated,
              incUpdated);
          pushedToServer += 1;
        } else if (parseTimestampMs(incUpdated) > parseTimestampMs(existing.updated_at || existing.created_at)) {
          await tx.run(`UPDATE catalog_items
               SET name = ?, description = ?, unit_price = ?, unit_label = ?,
                   sku = ?, category = ?, cost_price = ?, stock_qty = ?, low_stock_alert = ?, track_stock = ?, show_in_invoice = ?, updated_at = ?
               WHERE id = ? AND user_id = ?`,
              name,
              cleanStr(it?.description, 500),
              cleanNum(it?.unitPrice, 0, 1_000_000_000),
              cleanStr(it?.unitLabel, 40) || 'Unit',
              sku,
              category,
              costPrice,
              stockQty,
              lowStockAlert,
              trackStock,
              showInInvoice,
              incUpdated,
              id,
              ownerId);
          pushedToServer += 1;
        }
      }

      // 6. Merge Invoices + Line Items
      for (const inv of inInvoices) {
        const id = cleanStr(inv?.id, 128);
        const invoiceNumber = cleanStr(inv?.invoiceNumber, 60);
        const clientId = cleanStr(inv?.clientId, 128);
        const profileId = cleanStr(inv?.profileId, 128);
        const rawLines = Array.isArray(inv?.lineItems) ? inv.lineItems : [];
        if (!SAFE_ID_REGEX.test(id) || !invoiceNumber || !clientId || !profileId || rawLines.length === 0) {
          continue;
        }
        const incUpdated = toIsoTimestamp(inv?.updatedAt || inv?.createdAt);
        const incCreated = toIsoTimestamp(inv?.createdAt);
        if (isTombstoned('invoice', id, incUpdated)) continue;

        const clientExists = (await tx.get('SELECT id, name FROM clients WHERE id = ? AND user_id = ?', clientId, ownerId)) as { id: string; name: string } | undefined;
        const profileExists = (await tx.get('SELECT id, name FROM business_profiles WHERE id = ? AND user_id = ?', profileId, ownerId)) as { id: string; name: string } | undefined;
        if (!clientExists || !profileExists) continue;

        const cleanedLines = rawLines
          .map((li: any, idx: number) => {
            const name = cleanStr(li?.name, 160);
            const description = cleanStr(li?.description, 400);
            const quantity = cleanNum(li?.quantity, 0.01, 1_000_000);
            const unitPrice = cleanNum(li?.unitPrice, 0, 1_000_000_000);
            const itemId = li?.itemId && SAFE_ID_REGEX.test(cleanStr(li.itemId, 128)) ? cleanStr(li.itemId, 128) : null;
            return {
              id: SAFE_ID_REGEX.test(cleanStr(li?.id, 128)) ? cleanStr(li.id, 128) : generateId('lin'),
              itemId,
              name,
              description,
              quantity,
              unitPrice,
              lineTotal: Math.round(quantity * unitPrice * 100) / 100,
              sortOrder: idx,
            };
          })
          .filter((li: any) => li.name.length > 0);
        if (cleanedLines.length === 0) continue;

        const subtotal =
          Math.round(cleanedLines.reduce((sum: number, li: any) => sum + li.lineTotal, 0) * 100) / 100;
        const taxRate = cleanNum(inv?.taxRate, 0, 100);
        const taxAmount = Math.round(subtotal * (taxRate / 100) * 100) / 100;
        const discountAmount = cleanNum(inv?.discountAmount, 0, 10_000_000_000);
        const totalAmount = Math.max(0, Math.round((subtotal + taxAmount - discountAmount) * 100) / 100);

        const createdByEmail =
          actingUser.role === 'owner'
            ? normalizeEmail(cleanStr(inv?.createdByEmail, 160))
            : verifiedEmail;
        const createdByUserId =
          actingUser.role === 'owner'
            ? cleanStr(inv?.createdByUserId, 128)
            : actingUser.id;
        const createdByName =
          actingUser.role === 'owner'
            ? cleanStr(inv?.createdByName, 120)
            : actingUser.name;

        const existing = (await tx.get('SELECT * FROM invoices WHERE id = ? AND user_id = ?', id, ownerId)) as any;
        const incomingPayments = Array.isArray(inv?.payments) ? inv.payments : [];
        const rawIncomingStatus = VALID_STATUSES.has(inv?.status) ? inv.status : 'unpaid';
        const incomingPaidAmount =
          typeof inv?.paidAmount === 'number' && Number.isFinite(inv.paidAmount)
            ? Math.min(totalAmount, Math.max(0, roundMoney(inv.paidAmount)))
            : rawIncomingStatus === 'paid'
              ? totalAmount
              : 0;
        const resolvedSyncStatus =
          rawIncomingStatus === 'draft'
            ? 'draft'
            : incomingPaidAmount >= totalAmount && totalAmount > 0
              ? 'paid'
              : incomingPaidAmount > 0
                ? 'partial'
                : rawIncomingStatus === 'paid'
                  ? 'paid'
                  : 'unpaid';

        if (!existing) {
          const incomingToken = cleanStr(inv?.shareToken, 64);
          const shareToken = /^[a-zA-Z0-9_-]{12,64}$/.test(incomingToken)
            ? incomingToken
            : generateShareToken();
          await tx.run(`INSERT INTO invoices (
                id, user_id, invoice_number, doc_type, client_id, client_name, profile_id, profile_name,
                issue_date, due_date, currency, status, template_id,
                subtotal, tax_rate, tax_amount, discount_amount, total_amount, paid_amount, notes, share_token,
                created_by_user_id, created_by_email, created_by_name, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`, id,
              ownerId,
              invoiceNumber,
              VALID_DOC_TYPES.has(inv?.docType) ? inv.docType : 'invoice',
              clientExists.id,
              clientExists.name,
              profileExists.id,
              profileExists.name,
              cleanStr(inv?.issueDate, 20) || incCreated.slice(0, 10),
              cleanStr(inv?.dueDate, 20) || cleanStr(inv?.issueDate, 20) || incCreated.slice(0, 10),
              VALID_CURRENCIES.has(inv?.currency) ? inv.currency : 'BDT',
              resolvedSyncStatus,
              VALID_TEMPLATES.has(inv?.templateId) ? inv.templateId : 'classic',
              subtotal,
              taxRate,
              taxAmount,
              discountAmount,
              totalAmount,
              incomingPaidAmount,
              cleanStr(inv?.notes, 1000),
              shareToken,
              createdByUserId,
              createdByEmail,
              createdByName,
              incCreated,
              incUpdated);
          for (const li of cleanedLines) {
            await tx.run(
              `INSERT INTO invoice_line_items (id, invoice_id, item_id, name, description, quantity, unit_price, line_total, sort_order)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(id) DO UPDATE SET
                 invoice_id = excluded.invoice_id,
                 item_id = excluded.item_id,
                 name = excluded.name,
                 description = excluded.description,
                 quantity = excluded.quantity,
                 unit_price = excluded.unit_price,
                 line_total = excluded.line_total,
                 sort_order = excluded.sort_order`,
              li.id, id, li.itemId, li.name, li.description, li.quantity, li.unitPrice, li.lineTotal, li.sortOrder
            );
          }
          for (const py of incomingPayments) {
            const pyAmt = roundMoney(cleanNum(py?.amount, 0, 10_000_000_000));
            if (pyAmt <= 0) continue;
            const pyId = SAFE_ID_REGEX.test(cleanStr(py?.id, 128)) ? cleanStr(py.id, 128) : generateId('pay');
            await tx.run(
              `INSERT INTO invoice_payments (
                 id, invoice_id, user_id, client_id, receipt_number, amount, payment_date, method, reference, note, created_by_user_id, created_by_name, created_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
              pyId,
              id,
              ownerId,
              clientExists.id,
              cleanStr(py?.receiptNumber, 60) || generateReceiptNumber(),
              pyAmt,
              cleanStr(py?.paymentDate, 20) || cleanStr(inv?.issueDate, 20) || incCreated.slice(0, 10),
              VALID_INVOICE_PAYMENT_METHODS.has(py?.method) ? py.method : 'cash',
              cleanStr(py?.reference, 120),
              cleanStr(py?.note, 500),
              cleanStr(py?.createdByUserId, 128) || createdByUserId,
              cleanStr(py?.createdByName, 120) || createdByName,
              toIsoTimestamp(py?.createdAt)
            );
          }
          pushedToServer += 1;
        } else if (
          canUserAccessInvoiceRow(actingUser, existing) &&
          parseTimestampMs(incUpdated) > parseTimestampMs(existing.updated_at || existing.created_at)
        ) {
          const nextCreatedByName = existing.created_by_name || cleanStr(inv?.createdByName, 120) || '';
          for (const py of incomingPayments) {
            const pyAmt = roundMoney(cleanNum(py?.amount, 0, 10_000_000_000));
            if (pyAmt <= 0) continue;
            const pyId = SAFE_ID_REGEX.test(cleanStr(py?.id, 128)) ? cleanStr(py.id, 128) : generateId('pay');
            await tx.run(
              `INSERT INTO invoice_payments (
                 id, invoice_id, user_id, client_id, receipt_number, amount, payment_date, method, reference, note, created_by_user_id, created_by_name, created_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
              pyId,
              id,
              ownerId,
              clientExists.id,
              cleanStr(py?.receiptNumber, 60) || generateReceiptNumber(),
              pyAmt,
              cleanStr(py?.paymentDate, 20) || cleanStr(inv?.issueDate, 20) || incCreated.slice(0, 10),
              VALID_INVOICE_PAYMENT_METHODS.has(py?.method) ? py.method : 'cash',
              cleanStr(py?.reference, 120),
              cleanStr(py?.note, 500),
              cleanStr(py?.createdByUserId, 128) || createdByUserId,
              cleanStr(py?.createdByName, 120) || createdByName,
              toIsoTimestamp(py?.createdAt)
            );
          }
          const sumRow = (await tx.get(
            'SELECT COALESCE(SUM(amount), 0) AS total_paid FROM invoice_payments WHERE invoice_id = ?',
            id
          )) as { total_paid?: number } | undefined;
          const recordedSum = roundMoney(Number(sumRow?.total_paid || 0));
          const finalPaid = recordedSum > 0 ? Math.min(totalAmount, recordedSum) : incomingPaidAmount;
          const finalStatus =
            rawIncomingStatus === 'draft'
              ? 'draft'
              : finalPaid >= totalAmount && totalAmount > 0
                ? 'paid'
                : finalPaid > 0
                  ? 'partial'
                  : resolvedSyncStatus;

          await tx.run(`UPDATE invoices
               SET invoice_number = ?, doc_type = ?, client_id = ?, client_name = ?, profile_id = ?, profile_name = ?,
                   issue_date = ?, due_date = ?, currency = ?, status = ?, template_id = ?,
                   subtotal = ?, tax_rate = ?, tax_amount = ?, discount_amount = ?, total_amount = ?, paid_amount = ?, notes = ?,
                   created_by_name = ?, updated_at = ?
               WHERE id = ? AND user_id = ?`, invoiceNumber,
              VALID_DOC_TYPES.has(inv?.docType) ? inv.docType : 'invoice',
              clientExists.id,
              clientExists.name,
              profileExists.id,
              profileExists.name,
              cleanStr(inv?.issueDate, 20) || existing.issue_date,
              cleanStr(inv?.dueDate, 20) || existing.due_date,
              VALID_CURRENCIES.has(inv?.currency) ? inv.currency : 'BDT',
              finalStatus,
              VALID_TEMPLATES.has(inv?.templateId) ? inv.templateId : 'classic',
              subtotal,
              taxRate,
              taxAmount,
              discountAmount,
              totalAmount,
              finalPaid,
              cleanStr(inv?.notes, 1000),
              nextCreatedByName,
              incUpdated,
              id,
              ownerId);
          await tx.run('DELETE FROM invoice_line_items WHERE invoice_id = ?', id);
          for (const li of cleanedLines) {
            await tx.run(
              `INSERT INTO invoice_line_items (id, invoice_id, item_id, name, description, quantity, unit_price, line_total, sort_order)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              li.id, id, li.itemId, li.name, li.description, li.quantity, li.unitPrice, li.lineTotal, li.sortOrder
            );
          }
          pushedToServer += 1;
        }
      }

      // 7. Merge Staff (Owner only)
      if (actingUser.role === 'owner') {
        for (const st of inStaff) {
          const id = cleanStr(st?.id, 128);
          const name = cleanStr(st?.name, 120);
          const email = st?.email ? normalizeEmail(cleanStr(st.email, 160)) : '';
          const mobileRaw = cleanStr(st?.mobileNumber, 30);
          const mobileNumber = mobileRaw ? normalizeMobileNumber(mobileRaw) : '';
          const role = VALID_STAFF_ROLES.has(st?.role) ? st.role : 'staff';
          const dataScope = VALID_DATA_SCOPES.has(st?.dataScope) ? st.dataScope : 'all';
          const status = VALID_ACCOUNT_STATUSES.has(st?.status) ? st.status : 'active';
          if (!SAFE_ID_REGEX.test(id) || name.length < 2 || (!email && !mobileNumber)) continue;
          const incUpdated = toIsoTimestamp(st?.updatedAt || st?.createdAt);
          if (isTombstoned('staff', id, incUpdated)) continue;

          const existing = (await tx.get(`SELECT * FROM users WHERE id = ? AND workspace_owner_id = ? AND id != ?`, id, ownerId, ownerId)) as any;

          if (!existing) {
            const conflictEmail = email
              ? await tx.get('SELECT id FROM users WHERE LOWER(email) = ?', email)
              : null;
            const conflictMob = mobileNumber
              ? await tx.get('SELECT id FROM users WHERE mobile_number = ?', mobileNumber)
              : null;
            if (conflictEmail || conflictMob) continue;

            await tx.run(`INSERT INTO users (
                  id, name, mobile_number, email, password_hash, role, data_scope, workspace_owner_id, status,
                  default_currency, default_template, invoice_prefix, default_tax_rate, created_at, updated_at
                ) VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id,
                name,
                mobileNumber || makeMobilePlaceholder(id),
                email,
                role,
                dataScope,
                ownerId,
                status,
                actingUser.defaultCurrency,
                actingUser.defaultTemplate,
                actingUser.invoicePrefix,
                actingUser.defaultTaxRate,
                toIsoTimestamp(st?.createdAt),
                incUpdated);
            pushedToServer += 1;
          } else if (parseTimestampMs(incUpdated) > parseTimestampMs(existing.updated_at || existing.created_at)) {
            const nextMobile = mobileNumber || existing.mobile_number;
            const conflictMob =
              mobileNumber && mobileNumber !== existing.mobile_number
                ? await tx.get('SELECT id FROM users WHERE mobile_number = ? AND id != ?', mobileNumber, id)
                : null;
            const conflictEmail =
              email && email !== existing.email
                ? await tx.get('SELECT id FROM users WHERE LOWER(email) = ? AND id != ?', email, id)
                : null;
            if (!conflictMob && !conflictEmail) {
              await tx.run(`UPDATE users
                   SET name = ?, email = ?, mobile_number = ?, role = ?, data_scope = ?, status = ?, updated_at = ?
                   WHERE id = ? AND workspace_owner_id = ?`, name, email, nextMobile, role, dataScope, status, incUpdated, id, ownerId);
              if (status !== 'active') {
                await tx.run('DELETE FROM sessions WHERE user_id = ?', id);
                disconnectUserPresence(id);
              } else {
                updatePresenceMemberMetadata(id, name, role as UserRole);
              }
              pushedToServer += 1;
            }
          }
        }
      }
      // 8. Merge Inventory Movements (append-only deduplicated)
      for (const mv of inMovements) {
        const id = cleanStr(mv?.id, 128);
        const itemId = cleanStr(mv?.itemId, 128);
        if (!SAFE_ID_REGEX.test(id) || !itemId) continue;
        const incCreated = toIsoTimestamp(mv?.createdAt);
        if (isTombstoned('inventory_movement', id, incCreated)) continue;
        const existingMov = await tx.get('SELECT id FROM inventory_movements WHERE id = ? AND user_id = ?', id, ownerId);
        if (!existingMov) {
          await tx.run(
            `INSERT INTO inventory_movements (
              id, user_id, item_id, item_name, movement_type, quantity_delta, unit_cost, total_cost,
              balance_after, reference_type, reference_id, reference_label, note, movement_date,
              created_by_user_id, created_by_name, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
            id,
            ownerId,
            itemId,
            cleanStr(mv?.itemName, 160),
            VALID_MOVEMENT_TYPES.has(mv?.movementType) ? mv.movementType : 'adjustment',
            cleanNum(mv?.quantityDelta, -1_000_000, 1_000_000),
            cleanNum(mv?.unitCost, 0, 1_000_000_000),
            cleanNum(mv?.totalCost, 0, 10_000_000_000),
            cleanNum(mv?.balanceAfter, -1_000_000, 1_000_000_000),
            VALID_REFERENCE_TYPES.has(mv?.referenceType) ? mv.referenceType : 'manual',
            cleanStr(mv?.referenceId, 128),
            cleanStr(mv?.referenceLabel, 120),
            cleanStr(mv?.note, 500),
            cleanStr(mv?.movementDate, 20) || incCreated.slice(0, 10),
            cleanStr(mv?.createdByUserId, 128) || actingUser.id,
            cleanStr(mv?.createdByName, 120) || actingUser.name,
            incCreated
          );
          pushedToServer += 1;
        }
      }

      // 9. Merge Accounting Entries (Manager/Owner only)
      if (canManage) {
        for (const ac of inAccounting) {
          const id = cleanStr(ac?.id, 128);
          const title = cleanStr(ac?.title, 200);
          if (!SAFE_ID_REGEX.test(id) || !title) continue;
          const incUpdated = toIsoTimestamp(ac?.updatedAt || ac?.createdAt);
          const incCreated = toIsoTimestamp(ac?.createdAt);
          if (isTombstoned('accounting_entry', id, incUpdated)) continue;
          const existingAcc = (await tx.get(
            'SELECT id, updated_at, created_at FROM accounting_entries WHERE id = ? AND user_id = ?',
            id,
            ownerId
          )) as any;
          const entryType = VALID_ACCOUNTING_ENTRY_TYPES.has(ac?.entryType) ? ac.entryType : 'expense';
          const currency = VALID_CURRENCIES.has(ac?.currency) ? ac.currency : 'BDT';
          const paymentMethod = VALID_INVOICE_PAYMENT_METHODS.has(ac?.paymentMethod) ? ac.paymentMethod : 'cash';
          if (!existingAcc) {
            await tx.run(
              `INSERT INTO accounting_entries (
                id, user_id, entry_type, category, title, amount, currency, payment_method,
                entry_date, reference, party_name, note, linked_item_id, linked_movement_id,
                created_by_user_id, created_by_name, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
              id,
              ownerId,
              entryType,
              cleanStr(ac?.category, 80) || 'General',
              title,
              roundMoney(cleanNum(ac?.amount, 0, 10_000_000_000)),
              currency,
              paymentMethod,
              cleanStr(ac?.entryDate, 20) || incCreated.slice(0, 10),
              cleanStr(ac?.reference, 120),
              cleanStr(ac?.partyName, 140),
              cleanStr(ac?.note, 600),
              cleanStr(ac?.linkedItemId, 128),
              cleanStr(ac?.linkedMovementId, 128),
              cleanStr(ac?.createdByUserId, 128) || actingUser.id,
              cleanStr(ac?.createdByName, 120) || actingUser.name,
              incCreated,
              incUpdated
            );
            pushedToServer += 1;
          } else if (parseTimestampMs(incUpdated) > parseTimestampMs(existingAcc.updated_at || existingAcc.created_at)) {
            await tx.run(
              `UPDATE accounting_entries
               SET entry_type = ?, category = ?, title = ?, amount = ?, currency = ?, payment_method = ?,
                   entry_date = ?, reference = ?, party_name = ?, note = ?, linked_item_id = ?, linked_movement_id = ?, updated_at = ?
               WHERE id = ? AND user_id = ?`,
              entryType,
              cleanStr(ac?.category, 80) || 'General',
              title,
              roundMoney(cleanNum(ac?.amount, 0, 10_000_000_000)),
              currency,
              paymentMethod,
              cleanStr(ac?.entryDate, 20) || incCreated.slice(0, 10),
              cleanStr(ac?.reference, 120),
              cleanStr(ac?.partyName, 140),
              cleanStr(ac?.note, 600),
              cleanStr(ac?.linkedItemId, 128),
              cleanStr(ac?.linkedMovementId, 128),
              incUpdated,
              id,
              ownerId
            );
            pushedToServer += 1;
          }
        }
      }

      // 10. Execute deferred invoice deletions AFTER merging movements so existing cloud reversals are preserved without duplication
      for (const delInv of deferredInvoiceDeletes) {
        const existingInv = (await tx.get(
          'SELECT * FROM invoices WHERE id = ? AND user_id = ?',
          delInv.entityId,
          ownerId
        )) as any;
        if (existingInv && canUserAccessInvoiceRow(actingUser, existingInv)) {
          await syncInvoiceInventoryStock(
            tx,
            ownerId,
            delInv.entityId,
            existingInv.invoice_number || '',
            existingInv.issue_date || '',
            false,
            [],
            actingUser.id,
            actingUser.name,
            'deleted'
          );
          await tx.run('DELETE FROM invoices WHERE id = ? AND user_id = ?', delInv.entityId, ownerId);
          await recordTombstone(ownerId, 'invoice', delInv.entityId, delInv.delTs, tx);
        }
      }

      // 11. Heal any orphaned or draft/estimate invoice movements that still carry un-reverted deductions
      await reconcileOrphanedInvoiceMovements(tx, ownerId, actingUser.id, actingUser.name);
    });

    // Return canonical merged server state
    const mergedProfiles = (await db.all('SELECT * FROM business_profiles WHERE user_id = ? ORDER BY created_at DESC', ownerId))
      .map(mapProfileRow);
    const mergedClients = (await db.all('SELECT * FROM clients WHERE user_id = ? ORDER BY created_at DESC', ownerId))
      .map(mapClientRow);
    const mergedItems = (await db.all('SELECT * FROM catalog_items WHERE user_id = ? ORDER BY created_at DESC', ownerId))
      .map(mapItemRow);
    const invRows = (await db.all('SELECT * FROM invoices WHERE user_id = ? ORDER BY issue_date DESC, created_at DESC', ownerId)) as any[];
    const visibleInvRows = invRows.filter((row) => canUserAccessInvoiceRow(actingUser, row));
    const linesByInvoice = new Map<string, any[]>();
    const paymentsByInvoice = new Map<string, any[]>();
    if (visibleInvRows.length > 0) {
      const invIds = visibleInvRows.map((r) => r.id);
      const placeholders = invIds.map(() => '?').join(', ');
      const [allLines, allPayments] = await Promise.all([
        db.all(
          `SELECT * FROM invoice_line_items WHERE invoice_id IN (${placeholders}) ORDER BY sort_order ASC`,
          ...invIds
        ) as Promise<any[]>,
        db.all(
          `SELECT * FROM invoice_payments WHERE invoice_id IN (${placeholders}) ORDER BY payment_date DESC, created_at DESC`,
          ...invIds
        ) as Promise<any[]>,
      ]);
      for (const ln of allLines) {
        const list = linesByInvoice.get(ln.invoice_id) || [];
        list.push(ln);
        linesByInvoice.set(ln.invoice_id, list);
      }
      for (const py of allPayments) {
        const list = paymentsByInvoice.get(py.invoice_id) || [];
        list.push(py);
        paymentsByInvoice.set(py.invoice_id, list);
      }
    }
    const mergedInvoices = visibleInvRows.map((row) =>
      mapInvoiceRow(row, linesByInvoice.get(row.id) || [], paymentsByInvoice.get(row.id) || [])
    );
    const mergedMovements = (
      await db.all(
        'SELECT * FROM inventory_movements WHERE user_id = ? ORDER BY movement_date DESC, created_at DESC',
        ownerId
      )
    ).map(mapInventoryMovementRow);
    const mergedAccounting = canManage
      ? (
          await db.all(
            'SELECT * FROM accounting_entries WHERE user_id = ? ORDER BY entry_date DESC, created_at DESC',
            ownerId
          )
        ).map(mapAccountingEntryRow)
      : [];
    const mergedStaff =
      actingUser.role === 'owner'
        ? (await db.all(`SELECT id, name, email, mobile_number, password_hash, role, data_scope, status, created_at, updated_at
               FROM users
               WHERE workspace_owner_id = ? AND id != ?
               ORDER BY created_at DESC`, ownerId, ownerId))
            .map(mapStaffRow)
        : [];
    const serverDeleted = await db.all('SELECT entity_type AS entityType, entity_id AS entityId, deleted_at AS deletedAt FROM sync_tombstones WHERE owner_id = ?', ownerId);

    return res.json({
      linked: true,
      pushedToServer,
      profiles: mergedProfiles,
      clients: mergedClients,
      items: mergedItems,
      invoices: mergedInvoices,
      inventoryMovements: mergedMovements,
      accountingEntries: mergedAccounting,
      staff: mergedStaff,
      serverDeleted,
    });
  });

  app.post('/api/auth/logout', async (req: Request, res: Response) => {
    const cookieToken = parseCookie(req.headers.cookie, SESSION_COOKIE_NAME)?.trim() || '';
    if (cookieToken && !isValidCsrfForCookieMutation(req)) {
      return res.status(403).json({ error: 'Forbidden cross-site request.' });
    }

    const header = req.headers.authorization;
    const headerToken = header && header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const tokensToRevoke = new Set<string>();
    if (headerToken && headerToken.split('.').length !== 3) {
      tokensToRevoke.add(headerToken);
    }
    if (cookieToken && cookieToken.split('.').length !== 3) {
      tokensToRevoke.add(cookieToken);
    }

    for (const rawTok of tokensToRevoke) {
      const tokenHash = hashToken(rawTok);
      const row = (await db.get('SELECT user_id FROM sessions WHERE token_hash = ?', tokenHash)) as { user_id?: string } | undefined;
      await db.run('DELETE FROM sessions WHERE token_hash = ?', tokenHash);
      if (row?.user_id) {
        disconnectUserPresence(row.user_id, tokenHash);
      }
    }

    clearSessionCookie(req, res);
    return res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, async (req: AuthedRequest, res: Response) => {
    return res.json({
      user: {
        ...req.user,
        authMode: 'mobile',
      },
    });
  });

  app.put('/api/settings', requireAuth, async (req: AuthedRequest, res: Response) => {
    const userId = req.user!.id;
    const isOwner = req.user!.role === 'owner';
    const name = cleanStr(req.body?.name, 120) || req.user!.name;

    if (!isOwner) {
      await db.run(`UPDATE users SET name = ?, updated_at = datetime('now') WHERE id = ?`, name, userId);
      updatePresenceMemberMetadata(userId, name);
      const currentRow = (await db.get('SELECT firebase_uid, email, mobile_number FROM users WHERE id = ?', userId)) as any;
      if (currentRow) {
        const authSync = await syncUserToSupabaseAuth({
          existingAuthUid: currentRow.firebase_uid || '',
          email: currentRow.email || '',
          mobileNumber: exposeMobileNumber(currentRow.mobile_number),
          name,
          appUserId: userId,
          role: req.user!.role,
        });
        if (authSync.authUid && authSync.authUid !== currentRow.firebase_uid) {
          await db.run(`UPDATE users SET firebase_uid = ?, updated_at = datetime('now') WHERE id = ?`, authSync.authUid, userId);
        }
      }
      return res.json({
        user: {
          ...req.user,
          name,
          authMode: 'mobile',
        },
      });
    }

    const emailInput =
      typeof req.body?.email === 'string' ? normalizeEmail(cleanStr(req.body.email, 160)) : req.user!.email;
    if (emailInput && !EMAIL_REGEX.test(emailInput)) {
      return res.status(400).json({ error: 'Please enter a valid Gmail / email address.' });
    }
    if (emailInput && emailInput !== req.user!.email) {
      const conflict = await db.get('SELECT id FROM users WHERE LOWER(email) = ? AND id != ?', emailInput, userId);
      if (conflict) {
        return res.status(409).json({ error: 'This Gmail address is already linked to another account.' });
      }
    }

    const ownerRowBefore = (await db.get('SELECT firebase_uid, mobile_number FROM users WHERE id = ?', userId)) as any;
    let nextStoredMobile = ownerRowBefore?.mobile_number || makeMobilePlaceholder(userId);
    if (typeof req.body?.mobileNumber === 'string') {
      const rawMob = cleanStr(req.body.mobileNumber, 30);
      if (rawMob) {
        const normalizedMob = normalizeMobileNumber(rawMob);
        if (!/^\+?[0-9]{7,16}$/.test(normalizedMob)) {
          return res
            .status(400)
            .json({ error: 'Please enter a valid mobile number (e.g., 01712345678).' });
        }
        const conflictMob = await db.get(
          'SELECT id FROM users WHERE mobile_number = ? AND id != ?',
          normalizedMob,
          userId
        );
        if (conflictMob) {
          return res
            .status(409)
            .json({ error: 'This mobile number is already linked to another account.' });
        }
        nextStoredMobile = normalizedMob;
      } else if (emailInput) {
        nextStoredMobile = makeMobilePlaceholder(userId);
      } else {
        return res
          .status(400)
          .json({ error: 'Keep at least a mobile number or Gmail address on your account.' });
      }
    }
    const exposedMobile = exposeMobileNumber(nextStoredMobile);

    const defaultCurrency = VALID_CURRENCIES.has(req.body?.defaultCurrency)
      ? req.body.defaultCurrency
      : req.user!.defaultCurrency;
    const defaultTemplate = VALID_TEMPLATES.has(req.body?.defaultTemplate)
      ? req.body.defaultTemplate
      : req.user!.defaultTemplate;
    const invoicePrefix = cleanStr(req.body?.invoicePrefix, 20) || 'INV-';
    const defaultTaxRate = cleanNum(req.body?.defaultTaxRate, 0, 100);
    const whatsappMessageTemplate =
      typeof req.body?.whatsappMessageTemplate === 'string'
        ? req.body.whatsappMessageTemplate.trim().slice(0, 1000)
        : req.user!.whatsappMessageTemplate || '';

    await db.run(`UPDATE users
         SET name = ?, email = ?, mobile_number = ?, default_currency = ?, default_template = ?, invoice_prefix = ?, default_tax_rate = ?, whatsapp_message_template = ?, updated_at = datetime('now')
         WHERE id = ?`, name, emailInput, nextStoredMobile, defaultCurrency, defaultTemplate, invoicePrefix, defaultTaxRate, whatsappMessageTemplate, userId);
    updatePresenceMemberMetadata(userId, name);

    // Sync updated profile/Gmail/mobile into Supabase Auth automatically if configured
    let cloudLinked = req.user!.cloudLinked;
    if (ownerRowBefore) {
      const authSync = await syncUserToSupabaseAuth({
        existingAuthUid: ownerRowBefore.firebase_uid || '',
        email: emailInput,
        mobileNumber: exposedMobile,
        name,
        appUserId: userId,
        role: 'owner',
        defaultCurrency,
        defaultTemplate,
        invoicePrefix,
        defaultTaxRate,
      });
      if (authSync.authUid) {
        cloudLinked = true;
        if (authSync.authUid !== ownerRowBefore.firebase_uid) {
          await db.run(
            `UPDATE users SET firebase_uid = ?, updated_at = datetime('now') WHERE id = ?`,
            authSync.authUid,
            userId
          );
        }
      }
    }

    const updatedUser: AuthedUser = {
      ...req.user!,
      name,
      email: emailInput,
      mobileNumber: exposedMobile,
      cloudLinked,
      googleLinked: cloudLinked,
      workspaceOwnerName: name,
      defaultCurrency,
      defaultTemplate,
      invoicePrefix,
      defaultTaxRate,
      whatsappMessageTemplate,
    };

    return res.json({
      user: {
        ...updatedUser,
        authMode: 'mobile',
      },
    });
  });

  app.put('/api/auth/password', requireAuth, async (req: AuthedRequest, res: Response) => {
    const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

    if (newPassword.length < 6 || newPassword.length > 128) {
      return res.status(400).json({ error: 'New password must be at least 6 characters.' });
    }

    const row = (await db.get(
      'SELECT password_hash, email, mobile_number, name, firebase_uid FROM users WHERE id = ?',
      req.user!.id
    )) as { password_hash: string; email?: string; mobile_number?: string; name?: string; firebase_uid?: string } | undefined;

    if (!row) {
      return res.status(404).json({ error: 'Account not found.' });
    }

    // If user already has a password, require current password verification
    if (row.password_hash && row.password_hash.includes(':') && !verifyPassword(currentPassword, row.password_hash)) {
      return res.status(400).json({ error: 'Current password is incorrect.' });
    }

    const nextHash = hashPassword(newPassword);
    await db.run(`UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?`, nextHash, req.user!.id);

    const authSync = await syncUserToSupabaseAuth({
      existingAuthUid: row.firebase_uid || '',
      email: row.email || '',
      mobileNumber: exposeMobileNumber(row.mobile_number),
      password: newPassword,
      name: row.name || req.user!.name,
      appUserId: req.user!.id,
      role: req.user!.role,
      updatePasswordIfExisting: true,
    });
    if (authSync.authUid && authSync.authUid !== row.firebase_uid) {
      await db.run(
        `UPDATE users SET firebase_uid = ?, updated_at = datetime('now') WHERE id = ?`,
        authSync.authUid,
        req.user!.id
      );
    }

    return res.json({ ok: true });
  });

  // --- Staff Management CRUD ---
  app.get('/api/staff', requireAuth, requireManagerOrOwner, async (req: AuthedRequest, res: Response) => {
    const rows = await db.all(`SELECT id, name, email, mobile_number, password_hash, role, data_scope, status, created_at, updated_at
         FROM users
         WHERE workspace_owner_id = ? AND id != ?
         ORDER BY created_at DESC`, req.user!.workspaceOwnerId, req.user!.workspaceOwnerId);
    return res.json({ staff: rows.map(mapStaffRow) });
  });

  app.post('/api/staff', requireAuth, requireOwner, async (req: AuthedRequest, res: Response) => {
    const name = cleanStr(req.body?.name, 120);
    const emailRaw = cleanStr(req.body?.email, 160);
    const mobileRaw = cleanStr(req.body?.mobileNumber, 30);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const role = VALID_STAFF_ROLES.has(req.body?.role) ? req.body.role : 'staff';
    const dataScope = VALID_DATA_SCOPES.has(req.body?.dataScope) ? req.body.dataScope : 'all';
    const status = VALID_ACCOUNT_STATUSES.has(req.body?.status) ? req.body.status : 'active';

    if (name.length < 2) {
      return res.status(400).json({ error: 'Staff name must be at least 2 characters.' });
    }

    const email = emailRaw ? normalizeEmail(emailRaw) : '';
    if (email && !EMAIL_REGEX.test(email)) {
      return res.status(400).json({ error: 'Please enter a valid Gmail / email address.' });
    }

    const mobileNumber = mobileRaw ? normalizeMobileNumber(mobileRaw) : '';
    if (mobileNumber && !/^\+?[0-9]{7,16}$/.test(mobileNumber)) {
      return res.status(400).json({ error: 'Please enter a valid mobile number (e.g., 01712345678).' });
    }

    if (!email && !mobileNumber) {
      return res
        .status(400)
        .json({ error: 'Provide at least a Gmail address or a mobile number for the staff member.' });
    }

    if (mobileNumber && (!password || password.length < 6 || password.length > 128)) {
      return res
        .status(400)
        .json({ error: 'A password (6–128 characters) is required for mobile / password login.' });
    }
    if (password && (password.length < 6 || password.length > 128)) {
      return res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
    }

    if (mobileNumber) {
      const conflictMobile = await db.get('SELECT id FROM users WHERE mobile_number = ?', mobileNumber);
      if (conflictMobile) {
        return res.status(409).json({ error: 'This mobile number is already used by another account.' });
      }
    }
    if (email) {
      const conflictEmail = await db.get('SELECT id FROM users WHERE LOWER(email) = ?', email);
      if (conflictEmail) {
        return res.status(409).json({ error: 'This Gmail address is already used by another account.' });
      }
    }

    const staffId = generateId('stf');
    const storedMobile = mobileNumber || makeMobilePlaceholder(staffId);
    const storedHash = password ? hashPassword(password) : '';

    await db.run(`INSERT INTO users (
          id, name, mobile_number, email, password_hash, role, data_scope, workspace_owner_id, status,
          default_currency, default_template, invoice_prefix, default_tax_rate
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, staffId,
        name,
        storedMobile,
        email,
        storedHash,
        role,
        dataScope,
        req.user!.workspaceOwnerId,
        status,
        req.user!.defaultCurrency,
        req.user!.defaultTemplate,
        req.user!.invoicePrefix,
        req.user!.defaultTaxRate);
    await clearTombstone(req.user!.workspaceOwnerId, 'staff', staffId);

    const authSync = await syncUserToSupabaseAuth({
      email,
      mobileNumber,
      password: password || undefined,
      name,
      appUserId: staffId,
      role: role as 'manager' | 'staff',
    });
    if (authSync.authUid) {
      await db.run(
        `UPDATE users SET firebase_uid = ?, updated_at = datetime('now') WHERE id = ?`,
        authSync.authUid,
        staffId
      );
    }

    const created = await db.get('SELECT id, name, email, mobile_number, password_hash, role, data_scope, status, created_at, updated_at FROM users WHERE id = ?', staffId);
    return res.status(201).json({ staff: mapStaffRow(created) });
  });

  app.put('/api/staff/:id', requireAuth, requireOwner, async (req: AuthedRequest, res: Response) => {
    const staffId = req.params.id;
    const existing = (await db.get(`SELECT * FROM users WHERE id = ? AND workspace_owner_id = ? AND id != ?`, staffId, req.user!.workspaceOwnerId, req.user!.workspaceOwnerId)) as any;

    if (!existing) {
      return res.status(404).json({ error: 'Staff member not found.' });
    }

    const name = cleanStr(req.body?.name, 120);
    if (name.length < 2) {
      return res.status(400).json({ error: 'Staff name must be at least 2 characters.' });
    }

    const emailRaw = cleanStr(req.body?.email, 160);
    const email = emailRaw ? normalizeEmail(emailRaw) : '';
    if (email && !EMAIL_REGEX.test(email)) {
      return res.status(400).json({ error: 'Please enter a valid Gmail / email address.' });
    }

    const mobileRaw = cleanStr(req.body?.mobileNumber, 30);
    const mobileNumber = mobileRaw ? normalizeMobileNumber(mobileRaw) : '';
    if (mobileNumber && !/^\+?[0-9]{7,16}$/.test(mobileNumber)) {
      return res.status(400).json({ error: 'Please enter a valid mobile number (e.g., 01712345678).' });
    }

    if (!email && !mobileNumber) {
      return res
        .status(400)
        .json({ error: 'Provide at least a Gmail address or a mobile number for the staff member.' });
    }

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (password && (password.length < 6 || password.length > 128)) {
      return res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
    }

    const role = VALID_STAFF_ROLES.has(req.body?.role) ? req.body.role : existing.role;
    const dataScope = VALID_DATA_SCOPES.has(req.body?.dataScope)
      ? req.body.dataScope
      : normalizeDataScope(existing.data_scope);
    const status = VALID_ACCOUNT_STATUSES.has(req.body?.status) ? req.body.status : existing.status;

    if (mobileNumber) {
      const conflictMobile = await db.get('SELECT id FROM users WHERE mobile_number = ? AND id != ?', mobileNumber, staffId);
      if (conflictMobile) {
        return res.status(409).json({ error: 'This mobile number is already used by another account.' });
      }
    }
    if (email) {
      const conflictEmail = await db.get('SELECT id FROM users WHERE LOWER(email) = ? AND id != ?', email, staffId);
      if (conflictEmail) {
        return res.status(409).json({ error: 'This Gmail address is already used by another account.' });
      }
    }

    const nextMobile = mobileNumber || makeMobilePlaceholder(staffId);
    const nextHash = password ? hashPassword(password) : existing.password_hash;
    const nextFirebaseUid = email !== existing.email ? '' : existing.firebase_uid;

    await db.run(`UPDATE users
         SET name = ?, email = ?, mobile_number = ?, password_hash = ?, role = ?, data_scope = ?, status = ?, firebase_uid = ?, updated_at = datetime('now')
         WHERE id = ? AND workspace_owner_id = ?`, name,
        email,
        nextMobile,
        nextHash,
        role,
        dataScope,
        status,
        nextFirebaseUid,
        staffId,
        req.user!.workspaceOwnerId);

    if (status !== 'active') {
      await db.run('DELETE FROM sessions WHERE user_id = ?', staffId);
      disconnectUserPresence(staffId);
    } else {
      updatePresenceMemberMetadata(staffId, name, role as UserRole);
    }

    const authSync = await syncUserToSupabaseAuth({
      existingAuthUid: nextFirebaseUid || '',
      email,
      mobileNumber,
      password: password || undefined,
      name,
      appUserId: staffId,
      role: role as 'manager' | 'staff',
      updatePasswordIfExisting: Boolean(password),
    });
    if (authSync.authUid && authSync.authUid !== nextFirebaseUid) {
      await db.run(
        `UPDATE users SET firebase_uid = ?, updated_at = datetime('now') WHERE id = ?`,
        authSync.authUid,
        staffId
      );
    }

    const updated = await db.get('SELECT id, name, email, mobile_number, password_hash, role, data_scope, status, created_at, updated_at FROM users WHERE id = ?', staffId);
    return res.json({ staff: mapStaffRow(updated) });
  });

  app.delete('/api/staff/:id', requireAuth, requireOwner, async (req: AuthedRequest, res: Response) => {
    const staffId = req.params.id;
    await db.run('DELETE FROM sessions WHERE user_id = ?', staffId);
    disconnectUserPresence(staffId);
    const result = await db.run(`DELETE FROM users WHERE id = ? AND workspace_owner_id = ? AND id != ?`, staffId, req.user!.workspaceOwnerId, req.user!.workspaceOwnerId);
    if (result.changes === 0) {
      return res.status(404).json({ error: 'Staff member not found.' });
    }
    await recordTombstone(req.user!.workspaceOwnerId, 'staff', staffId);
    return res.json({ ok: true });
  });

  // --- Profiles CRUD ---
  app.get('/api/profiles', requireAuth, async (req: AuthedRequest, res: Response) => {
    const rows = await db.all('SELECT * FROM business_profiles WHERE user_id = ? ORDER BY created_at DESC', req.user!.workspaceOwnerId);
    return res.json({ profiles: rows.map(mapProfileRow) });
  });

  app.post('/api/profiles', requireAuth, requireManagerOrOwner, async (req: AuthedRequest, res: Response) => {
    const name = cleanStr(req.body?.name, 140);
    if (!name) return res.status(400).json({ error: 'Profile name is required.' });
    const id = generateId('prf');
    const address = cleanStr(req.body?.address, 400);
    const phoneNumber = cleanStr(req.body?.phoneNumber, 40);
    const email = cleanStr(req.body?.email, 160);
    const taxId = cleanStr(req.body?.taxId, 80);
    const paymentNotes = cleanStr(req.body?.paymentNotes, 600);

    await db.run(`INSERT INTO business_profiles (id, user_id, name, address, phone_number, email, tax_id, payment_notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, id, req.user!.workspaceOwnerId, name, address, phoneNumber, email, taxId, paymentNotes);

    const created = await db.get('SELECT * FROM business_profiles WHERE id = ?', id);
    return res.status(201).json({ profile: mapProfileRow(created) });
  });

  app.put('/api/profiles/:id', requireAuth, requireManagerOrOwner, async (req: AuthedRequest, res: Response) => {
    const id = req.params.id;
    const ownerId = req.user!.workspaceOwnerId;
    const existing = await db.get('SELECT id FROM business_profiles WHERE id = ? AND user_id = ?', id, ownerId);
    if (!existing) return res.status(404).json({ error: 'Profile not found.' });

    const name = cleanStr(req.body?.name, 140);
    if (!name) return res.status(400).json({ error: 'Profile name is required.' });

    await db.run(`UPDATE business_profiles
         SET name = ?, address = ?, phone_number = ?, email = ?, tax_id = ?, payment_notes = ?, updated_at = datetime('now')
         WHERE id = ? AND user_id = ?`, name,
        cleanStr(req.body?.address, 400),
        cleanStr(req.body?.phoneNumber, 40),
        cleanStr(req.body?.email, 160),
        cleanStr(req.body?.taxId, 80),
        cleanStr(req.body?.paymentNotes, 600),
        id,
        ownerId);

    await db.run('UPDATE invoices SET profile_name = ? WHERE profile_id = ? AND user_id = ?', name, id, ownerId);

    const updated = await db.get('SELECT * FROM business_profiles WHERE id = ?', id);
    return res.json({ profile: mapProfileRow(updated) });
  });

  app.delete('/api/profiles/:id', requireAuth, requireManagerOrOwner, async (req: AuthedRequest, res: Response) => {
    const id = req.params.id;
    const ownerId = req.user!.workspaceOwnerId;
    const used = (await db.get('SELECT COUNT(*) as cnt FROM invoices WHERE profile_id = ? AND user_id = ?', id, ownerId)) as { cnt: number };
    if (used.cnt > 0) {
      return res
        .status(409)
        .json({ error: `Cannot delete this profile while it is linked to ${used.cnt} invoice(s).` });
    }
    await db.run('DELETE FROM business_profiles WHERE id = ? AND user_id = ?', id, ownerId);
    await recordTombstone(ownerId, 'profile', id);
    return res.json({ ok: true });
  });

  // --- Clients CRUD ---
  app.get('/api/clients', requireAuth, async (req: AuthedRequest, res: Response) => {
    const rows = await db.all('SELECT * FROM clients WHERE user_id = ? ORDER BY created_at DESC', req.user!.workspaceOwnerId);
    return res.json({ clients: rows.map(mapClientRow) });
  });

  app.post('/api/clients', requireAuth, async (req: AuthedRequest, res: Response) => {
    const name = cleanStr(req.body?.name, 140);
    if (!name) return res.status(400).json({ error: 'Client name is required.' });
    const id = generateId('cli');
    const portalToken = generateShareToken();
    await db.run(`INSERT INTO clients (id, user_id, name, address, phone_number, email, notes, portal_token)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, id,
        req.user!.workspaceOwnerId,
        name,
        cleanStr(req.body?.address, 400),
        cleanStr(req.body?.phoneNumber, 40),
        cleanStr(req.body?.email, 160),
        cleanStr(req.body?.notes, 600),
        portalToken);

    const created = await db.get('SELECT * FROM clients WHERE id = ?', id);
    return res.status(201).json({ client: mapClientRow(created) });
  });

  app.put('/api/clients/:id', requireAuth, async (req: AuthedRequest, res: Response) => {
    const id = req.params.id;
    const ownerId = req.user!.workspaceOwnerId;
    const existing = await db.get('SELECT id FROM clients WHERE id = ? AND user_id = ?', id, ownerId);
    if (!existing) return res.status(404).json({ error: 'Client not found.' });

    const name = cleanStr(req.body?.name, 140);
    if (!name) return res.status(400).json({ error: 'Client name is required.' });

    await db.run(`UPDATE clients
         SET name = ?, address = ?, phone_number = ?, email = ?, notes = ?, updated_at = datetime('now')
         WHERE id = ? AND user_id = ?`, name,
        cleanStr(req.body?.address, 400),
        cleanStr(req.body?.phoneNumber, 40),
        cleanStr(req.body?.email, 160),
        cleanStr(req.body?.notes, 600),
        id,
        ownerId);

    await db.run('UPDATE invoices SET client_name = ? WHERE client_id = ? AND user_id = ?', name, id, ownerId);

    const updated = await db.get('SELECT * FROM clients WHERE id = ?', id);
    return res.json({ client: mapClientRow(updated) });
  });

  app.post('/api/clients/:id/reset-portal-link', requireAuth, requireManagerOrOwner, async (req: AuthedRequest, res: Response) => {
    const id = cleanStr(req.params.id, 128);
    const ownerId = req.user!.workspaceOwnerId;
    const existing = await db.get('SELECT id FROM clients WHERE id = ? AND user_id = ?', id, ownerId);
    if (!existing) return res.status(404).json({ error: 'Client not found.' });

    const nextToken = generateShareToken();
    await db.run(
      `UPDATE clients SET portal_token = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?`,
      nextToken,
      id,
      ownerId
    );
    const updated = await db.get('SELECT * FROM clients WHERE id = ?', id);
    return res.json({ client: mapClientRow(updated) });
  });

  app.delete('/api/clients/:id', requireAuth, requireManagerOrOwner, async (req: AuthedRequest, res: Response) => {
    const id = req.params.id;
    const ownerId = req.user!.workspaceOwnerId;
    const used = (await db.get('SELECT COUNT(*) as cnt FROM invoices WHERE client_id = ? AND user_id = ?', id, ownerId)) as { cnt: number };
    if (used.cnt > 0) {
      return res
        .status(409)
        .json({ error: `Cannot delete this client while linked to ${used.cnt} invoice(s).` });
    }
    await db.run('DELETE FROM clients WHERE id = ? AND user_id = ?', id, ownerId);
    await recordTombstone(ownerId, 'client', id);
    return res.json({ ok: true });
  });

  // --- Catalog Items & Inventory CRUD ---
  app.get('/api/items', requireAuth, async (req: AuthedRequest, res: Response) => {
    const rows = await db.all('SELECT * FROM catalog_items WHERE user_id = ? ORDER BY created_at DESC', req.user!.workspaceOwnerId);
    return res.json({ items: rows.map(mapItemRow) });
  });

  app.post('/api/items', requireAuth, async (req: AuthedRequest, res: Response) => {
    const ownerId = req.user!.workspaceOwnerId;
    const name = cleanStr(req.body?.name, 160);
    if (!name) return res.status(400).json({ error: 'Item name is required.' });
    const id = generateId('itm');
    const sku = cleanStr(req.body?.sku, 80);
    const category = cleanStr(req.body?.category, 80);
    const costPrice = roundMoney(cleanNum(req.body?.costPrice, 0, 1_000_000_000));
    const stockQty = cleanNum(req.body?.stockQty, -1_000_000, 1_000_000_000);
    const lowStockAlert = cleanNum(req.body?.lowStockAlert ?? 5, 0, 1_000_000);
    const trackStock = Boolean(req.body?.trackStock);
    const showInInvoice = req.body?.showInInvoice === false ? false : true;

    await db.transaction(async (tx) => {
      await tx.run(
        `INSERT INTO catalog_items (
           id, user_id, name, description, unit_price, unit_label,
           sku, category, cost_price, stock_qty, low_stock_alert, track_stock, show_in_invoice
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        ownerId,
        name,
        cleanStr(req.body?.description, 500),
        cleanNum(req.body?.unitPrice, 0, 1_000_000_000),
        cleanStr(req.body?.unitLabel, 40) || 'Unit',
        sku,
        category,
        costPrice,
        stockQty,
        lowStockAlert,
        trackStock ? 1 : 0,
        showInInvoice ? 1 : 0
      );

      if (trackStock && stockQty !== 0) {
        await tx.run(
          `INSERT INTO inventory_movements (
             id, user_id, item_id, item_name, movement_type, quantity_delta, unit_cost, total_cost,
             balance_after, reference_type, reference_id, reference_label, note, movement_date,
             created_by_user_id, created_by_name
           ) VALUES (?, ?, ?, ?, 'adjustment', ?, ?, ?, ?, 'manual', ?, ?, ?, ?, ?, ?)`,
          generateId('mov'),
          ownerId,
          id,
          name,
          stockQty,
          costPrice,
          roundMoney(Math.abs(stockQty) * costPrice),
          stockQty,
          id,
          'Opening Stock',
          'Initial stock balance',
          new Date().toISOString().slice(0, 10),
          req.user!.id,
          req.user!.name || ''
        );
      }
    });

    const created = await db.get('SELECT * FROM catalog_items WHERE id = ?', id);
    return res.status(201).json({ item: mapItemRow(created) });
  });

  app.put('/api/items/:id', requireAuth, async (req: AuthedRequest, res: Response) => {
    const id = req.params.id;
    const ownerId = req.user!.workspaceOwnerId;
    const existing = (await db.get('SELECT * FROM catalog_items WHERE id = ? AND user_id = ?', id, ownerId)) as any;
    if (!existing) return res.status(404).json({ error: 'Item not found.' });

    const name = cleanStr(req.body?.name, 160);
    if (!name) return res.status(400).json({ error: 'Item name is required.' });

    const sku = typeof req.body?.sku === 'string' ? cleanStr(req.body.sku, 80) : existing.sku || '';
    const category =
      typeof req.body?.category === 'string' ? cleanStr(req.body.category, 80) : existing.category || '';
    const costPrice =
      req.body?.costPrice !== undefined
        ? roundMoney(cleanNum(req.body.costPrice, 0, 1_000_000_000))
        : Number(existing.cost_price || 0);
    const stockQty =
      req.body?.stockQty !== undefined
        ? cleanNum(req.body.stockQty, -1_000_000, 1_000_000_000)
        : Number(existing.stock_qty || 0);
    const lowStockAlert =
      req.body?.lowStockAlert !== undefined
        ? cleanNum(req.body.lowStockAlert, 0, 1_000_000)
        : Number(existing.low_stock_alert ?? 5);
    const trackStock =
      typeof req.body?.trackStock === 'boolean'
        ? req.body.trackStock
        : Boolean(Number(existing.track_stock || 0));
    const showInInvoice =
      typeof req.body?.showInInvoice === 'boolean'
        ? req.body.showInInvoice
        : existing.show_in_invoice === undefined || existing.show_in_invoice === null
          ? true
          : Boolean(Number(existing.show_in_invoice));

    const prevQty = Number(existing.stock_qty || 0);
    const delta = Math.round((stockQty - prevQty) * 1000) / 1000;

    await db.transaction(async (tx) => {
      await tx.run(
        `UPDATE catalog_items
         SET name = ?, description = ?, unit_price = ?, unit_label = ?,
             sku = ?, category = ?, cost_price = ?, stock_qty = ?, low_stock_alert = ?, track_stock = ?,
             show_in_invoice = ?, updated_at = datetime('now')
         WHERE id = ? AND user_id = ?`,
        name,
        cleanStr(req.body?.description, 500),
        cleanNum(req.body?.unitPrice, 0, 1_000_000_000),
        cleanStr(req.body?.unitLabel, 40) || 'Unit',
        sku,
        category,
        costPrice,
        stockQty,
        lowStockAlert,
        trackStock ? 1 : 0,
        showInInvoice ? 1 : 0,
        id,
        ownerId
      );

      const skipMovementLog = Boolean(req.body?.skipMovementLog);
      if (!skipMovementLog && trackStock && req.body?.stockQty !== undefined && Math.abs(delta) > 0.0001) {
        await tx.run(
          `INSERT INTO inventory_movements (
             id, user_id, item_id, item_name, movement_type, quantity_delta, unit_cost, total_cost,
             balance_after, reference_type, reference_id, reference_label, note, movement_date,
             created_by_user_id, created_by_name
           ) VALUES (?, ?, ?, ?, 'adjustment', ?, ?, ?, ?, 'manual', ?, ?, ?, ?, ?, ?)`,
          generateId('mov'),
          ownerId,
          id,
          name,
          delta,
          costPrice,
          roundMoney(Math.abs(delta) * costPrice),
          stockQty,
          id,
          'Stock Edit',
          'Updated from item details',
          new Date().toISOString().slice(0, 10),
          req.user!.id,
          req.user!.name || ''
        );
      }
    });

    const updated = await db.get('SELECT * FROM catalog_items WHERE id = ?', id);
    return res.json({ item: mapItemRow(updated) });
  });

  app.delete('/api/items/:id', requireAuth, requireManagerOrOwner, async (req: AuthedRequest, res: Response) => {
    const ownerId = req.user!.workspaceOwnerId;
    const itemId = req.params.id;
    const deletedMovementIds: string[] = [];
    const deletedAccountingIds: string[] = [];

    await db.transaction(async (tx) => {
      const movRows = (await tx.all(
        'SELECT id, reference_type, reference_id FROM inventory_movements WHERE item_id = ? AND user_id = ?',
        itemId,
        ownerId
      )) as Array<{ id: string; reference_type?: string; reference_id?: string }>;

      const accIdSet = new Set<string>();
      const linkedByItem = (await tx.all(
        'SELECT id FROM accounting_entries WHERE linked_item_id = ? AND user_id = ?',
        itemId,
        ownerId
      )) as Array<{ id: string }>;
      for (const row of linkedByItem) accIdSet.add(row.id);

      for (const m of movRows) {
        deletedMovementIds.push(m.id);
        if (m.reference_type === 'expense' && m.reference_id) {
          accIdSet.add(m.reference_id);
        }
        const linkedByMov = (await tx.all(
          'SELECT id FROM accounting_entries WHERE linked_movement_id = ? AND user_id = ?',
          m.id,
          ownerId
        )) as Array<{ id: string }>;
        for (const row of linkedByMov) accIdSet.add(row.id);
      }

      for (const accId of accIdSet) {
        await tx.run(
          'DELETE FROM accounting_entries WHERE id = ? AND user_id = ?',
          accId,
          ownerId
        );
        await recordTombstone(ownerId, 'accounting_entry', accId, undefined, tx);
        deletedAccountingIds.push(accId);
      }

      for (const movId of deletedMovementIds) {
        await tx.run(
          'DELETE FROM inventory_movements WHERE id = ? AND user_id = ?',
          movId,
          ownerId
        );
        await recordTombstone(ownerId, 'inventory_movement', movId, undefined, tx);
      }

      await tx.run('DELETE FROM catalog_items WHERE id = ? AND user_id = ?', itemId, ownerId);
      await recordTombstone(ownerId, 'item', itemId, undefined, tx);
    });

    return res.json({ ok: true, deletedMovementIds, deletedAccountingIds });
  });

  // --- Inventory Movements & Stock Adjustment ---
  app.get('/api/inventory/movements', requireAuth, async (req: AuthedRequest, res: Response) => {
    const rows = await db.all(
      'SELECT * FROM inventory_movements WHERE user_id = ? ORDER BY movement_date DESC, created_at DESC',
      req.user!.workspaceOwnerId
    );
    return res.json({ movements: rows.map(mapInventoryMovementRow) });
  });

  app.post('/api/inventory/adjust', requireAuth, requireManagerOrOwner, async (req: AuthedRequest, res: Response) => {
    const ownerId = req.user!.workspaceOwnerId;
    const itemId = cleanStr(req.body?.itemId, 128);
    if (!itemId) return res.status(400).json({ error: 'Please select an item.' });

    const existingItem = (await db.get(
      'SELECT * FROM catalog_items WHERE id = ? AND user_id = ?',
      itemId,
      ownerId
    )) as any;
    if (!existingItem) return res.status(404).json({ error: 'Catalog item not found.' });

    const movementType = VALID_MOVEMENT_TYPES.has(req.body?.movementType)
      ? req.body.movementType
      : 'adjustment';
    const rawQty = cleanNum(req.body?.quantity, 0, 1_000_000);
    const direction = req.body?.direction === 'out' ? -1 : 1;
    let quantityDelta = 0;

    if (typeof req.body?.quantityDelta === 'number' && Number.isFinite(req.body.quantityDelta)) {
      quantityDelta = Math.max(-1_000_000, Math.min(1_000_000, Number(req.body.quantityDelta)));
    } else if (rawQty > 0) {
      if (movementType === 'purchase' || movementType === 'return') {
        quantityDelta = rawQty;
      } else if (movementType === 'sale') {
        quantityDelta = -rawQty;
      } else {
        quantityDelta = rawQty * direction;
      }
    }

    if (Math.abs(quantityDelta) < 0.0001) {
      return res.status(400).json({ error: 'Adjustment quantity must not be zero.' });
    }

    const unitCost =
      req.body?.unitCost !== undefined
        ? roundMoney(cleanNum(req.body.unitCost, 0, 1_000_000_000))
        : roundMoney(Number(existingItem.cost_price || 0));
    const computedTotalCost = roundMoney(Math.abs(quantityDelta) * unitCost);
    const customExpenseAmount =
      req.body?.expenseAmount !== undefined && Number.isFinite(Number(req.body.expenseAmount))
        ? roundMoney(cleanNum(req.body.expenseAmount, 0, 1_000_000_000))
        : computedTotalCost;
    const totalCost =
      movementType === 'purchase' && customExpenseAmount > 0 ? customExpenseAmount : computedTotalCost;
    const movementDate = cleanStr(req.body?.movementDate, 20) || new Date().toISOString().slice(0, 10);
    const note = cleanStr(req.body?.note, 500);
    const referenceLabel =
      cleanStr(req.body?.referenceLabel, 120) ||
      (movementType === 'purchase'
        ? 'Stock Purchase'
        : movementType === 'return'
          ? 'Stock Return'
          : 'Manual Adjustment');
    const movementId = generateId('mov');
    const recordExpense = Boolean(req.body?.recordExpense) && movementType === 'purchase' && totalCost > 0;
    const expenseTitle =
      cleanStr(req.body?.expenseTitle, 180) ||
      `Stock Purchase: ${existingItem.name} (${Math.abs(quantityDelta)} ${existingItem.unit_label || 'Unit'})`;
    const expenseCategory =
      cleanStr(req.body?.expenseCategory, 80) || 'Inventory Purchase';
    const paymentMethod = VALID_INVOICE_PAYMENT_METHODS.has(req.body?.paymentMethod)
      ? req.body.paymentMethod
      : 'cash';
    const partyName = cleanStr(req.body?.partyName, 140);
    const currency = VALID_CURRENCIES.has(req.body?.currency)
      ? req.body.currency
      : req.user!.defaultCurrency || 'BDT';
    const expenseId = recordExpense ? generateId('acc') : '';

    const currentStock = Number(existingItem.stock_qty || 0);
    const prevCostPrice = Number(existingItem.cost_price || 0);
    const nextBalance = Math.round((currentStock + quantityDelta) * 1000) / 1000;
    const nextCostPrice =
      movementType === 'purchase' && unitCost > 0
        ? currentStock > 0 && prevCostPrice > 0 && nextBalance > 0 && totalCost > 0
          ? roundMoney((currentStock * prevCostPrice + totalCost) / nextBalance)
          : unitCost
        : prevCostPrice;

    await db.transaction(async (tx) => {
      await tx.run(
        `UPDATE catalog_items
         SET stock_qty = ?, cost_price = ?, track_stock = 1, updated_at = datetime('now')
         WHERE id = ? AND user_id = ?`,
        nextBalance,
        nextCostPrice,
        itemId,
        ownerId
      );

      await tx.run(
        `INSERT INTO inventory_movements (
           id, user_id, item_id, item_name, movement_type, quantity_delta, unit_cost, total_cost,
           balance_after, reference_type, reference_id, reference_label, note, movement_date,
           created_by_user_id, created_by_name
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        movementId,
        ownerId,
        itemId,
        existingItem.name || '',
        movementType,
        quantityDelta,
        unitCost,
        totalCost,
        nextBalance,
        recordExpense ? 'expense' : 'manual',
        expenseId,
        referenceLabel,
        note,
        movementDate,
        req.user!.id,
        req.user!.name || ''
      );

      if (recordExpense) {
        await tx.run(
          `INSERT INTO accounting_entries (
             id, user_id, entry_type, category, title, amount, currency, payment_method,
             entry_date, reference, party_name, note, linked_item_id, linked_movement_id,
             created_by_user_id, created_by_name
           ) VALUES (?, ?, 'expense', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          expenseId,
          ownerId,
          expenseCategory,
          expenseTitle,
          totalCost,
          currency,
          paymentMethod,
          movementDate,
          referenceLabel,
          partyName,
          note,
          itemId,
          movementId,
          req.user!.id,
          req.user!.name || ''
        );
      }
    });

    const [updatedItem, createdMovement, createdAccounting] = await Promise.all([
      db.get('SELECT * FROM catalog_items WHERE id = ?', itemId),
      db.get('SELECT * FROM inventory_movements WHERE id = ?', movementId),
      expenseId ? db.get('SELECT * FROM accounting_entries WHERE id = ?', expenseId) : Promise.resolve(null),
    ]);

    return res.status(201).json({
      item: mapItemRow(updatedItem),
      movement: mapInventoryMovementRow(createdMovement),
      accountingEntry: createdAccounting ? mapAccountingEntryRow(createdAccounting) : null,
    });
  });

  app.post('/api/inventory/transfer', requireAuth, requireManagerOrOwner, async (req: AuthedRequest, res: Response) => {
    const ownerId = req.user!.workspaceOwnerId;
    const sourceItemId = cleanStr(req.body?.sourceItemId, 128);
    const targetItemId = cleanStr(req.body?.targetItemId, 128);
    if (!sourceItemId || !targetItemId) {
      return res.status(400).json({ error: 'Please select both source and destination items.' });
    }
    if (sourceItemId === targetItemId) {
      return res.status(400).json({ error: 'Source and destination items must be different.' });
    }

    const [sourceItem, targetItem] = await Promise.all([
      db.get('SELECT * FROM catalog_items WHERE id = ? AND user_id = ?', sourceItemId, ownerId) as Promise<any>,
      db.get('SELECT * FROM catalog_items WHERE id = ? AND user_id = ?', targetItemId, ownerId) as Promise<any>,
    ]);
    if (!sourceItem || !targetItem) {
      return res.status(404).json({ error: 'Selected catalog item not found.' });
    }

    const transferQuantity = roundMoney(cleanNum(req.body?.transferQuantity, 0, 1_000_000));
    if (transferQuantity <= 0) {
      return res.status(400).json({ error: 'Transfer quantity must be greater than zero.' });
    }

    const sourcePrevStock = Number(sourceItem.stock_qty || 0);

    const netReceivedQuantity = roundMoney(
      req.body?.netReceivedQuantity !== undefined
        ? cleanNum(req.body.netReceivedQuantity, 0, 1_000_000)
        : transferQuantity
    );
    if (netReceivedQuantity <= 0) {
      return res.status(400).json({ error: 'Net received quantity must be greater than zero.' });
    }

    const movementDate = cleanStr(req.body?.movementDate, 20) || new Date().toISOString().slice(0, 10);
    const referenceLabel = cleanStr(req.body?.referenceLabel, 120) || 'Card → Meta Transfer';
    const note = cleanStr(req.body?.note, 500);

    const sourceNextStock = Math.round((sourcePrevStock - transferQuantity) * 1000) / 1000;
    const requestedSourceCost =
      req.body?.sourceUnitCost !== undefined
        ? roundMoney(cleanNum(req.body.sourceUnitCost, 0, 1_000_000_000))
        : 0;
    const sourceCostPrice =
      requestedSourceCost > 0
        ? requestedSourceCost
        : roundMoney(Number(sourceItem.cost_price || 0));
    const transferredTotalCost = roundMoney(transferQuantity * sourceCostPrice);

    const targetPrevStock = Number(targetItem.stock_qty || 0);
    const targetNextStock = Math.round((targetPrevStock + netReceivedQuantity) * 1000) / 1000;
    const targetPrevCost = roundMoney(Number(targetItem.cost_price || 0));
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

    const outMovId = generateId('mov');
    const inMovId = generateId('mov');
    const outNote = note
      ? `${sourceItem.name} → ${targetItem.name} (-${transferQuantity} / +${netReceivedQuantity}) · ${note}`
      : `${sourceItem.name} → ${targetItem.name} (Net added: ${netReceivedQuantity} ${targetItem.unit_label || 'USD'})`;
    const inNote = note
      ? `From ${sourceItem.name} (${transferQuantity} → ${netReceivedQuantity}) · ${note}`
      : `Transferred from ${sourceItem.name} (${transferQuantity} ${sourceItem.unit_label || 'USD'} → Net ${netReceivedQuantity} ${targetItem.unit_label || 'USD'})`;

    await db.transaction(async (tx) => {
      await tx.run(
        `UPDATE catalog_items
         SET stock_qty = ?, track_stock = 1, updated_at = datetime('now')
         WHERE id = ? AND user_id = ?`,
        sourceNextStock,
        sourceItemId,
        ownerId
      );
      await tx.run(
        `UPDATE catalog_items
         SET stock_qty = ?, cost_price = ?, track_stock = 1, updated_at = datetime('now')
         WHERE id = ? AND user_id = ?`,
        targetNextStock,
        targetNextCostPrice,
        targetItemId,
        ownerId
      );

      await tx.run(
        `INSERT INTO inventory_movements (
           id, user_id, item_id, item_name, movement_type, quantity_delta, unit_cost, total_cost,
           balance_after, reference_type, reference_id, reference_label, note, movement_date,
           created_by_user_id, created_by_name
         ) VALUES (?, ?, ?, ?, 'adjustment', ?, ?, ?, ?, 'manual', ?, ?, ?, ?, ?, ?)`,
        outMovId,
        ownerId,
        sourceItemId,
        sourceItem.name || '',
        -transferQuantity,
        sourceCostPrice,
        transferredTotalCost,
        sourceNextStock,
        inMovId,
        referenceLabel,
        outNote.slice(0, 500),
        movementDate,
        req.user!.id,
        req.user!.name || ''
      );

      await tx.run(
        `INSERT INTO inventory_movements (
           id, user_id, item_id, item_name, movement_type, quantity_delta, unit_cost, total_cost,
           balance_after, reference_type, reference_id, reference_label, note, movement_date,
           created_by_user_id, created_by_name
         ) VALUES (?, ?, ?, ?, 'adjustment', ?, ?, ?, ?, 'manual', ?, ?, ?, ?, ?, ?)`,
        inMovId,
        ownerId,
        targetItemId,
        targetItem.name || '',
        netReceivedQuantity,
        effectiveIncomingUnitCost,
        transferredTotalCost,
        targetNextStock,
        outMovId,
        referenceLabel,
        inNote.slice(0, 500),
        movementDate,
        req.user!.id,
        req.user!.name || ''
      );
    });

    const [updatedSource, updatedTarget, outMov, inMov] = await Promise.all([
      db.get('SELECT * FROM catalog_items WHERE id = ?', sourceItemId),
      db.get('SELECT * FROM catalog_items WHERE id = ?', targetItemId),
      db.get('SELECT * FROM inventory_movements WHERE id = ?', outMovId),
      db.get('SELECT * FROM inventory_movements WHERE id = ?', inMovId),
    ]);

    return res.status(201).json({
      sourceItem: mapItemRow(updatedSource),
      targetItem: mapItemRow(updatedTarget),
      outMovement: mapInventoryMovementRow(outMov),
      inMovement: mapInventoryMovementRow(inMov),
    });
  });

  app.delete('/api/inventory/movements/:id', requireAuth, requireManagerOrOwner, async (req: AuthedRequest, res: Response) => {
    const ownerId = req.user!.workspaceOwnerId;
    const movementId = req.params.id;
    const existing = (await db.get(
      'SELECT * FROM inventory_movements WHERE id = ? AND user_id = ?',
      movementId,
      ownerId
    )) as any;
    if (!existing) {
      return res.json({ ok: true, item: null, deletedIds: [movementId] });
    }

    let rowsToDelete: any[] = [existing];
    if (existing.reference_type === 'invoice' && existing.reference_id && existing.item_id) {
      const linkedInv = (await db.get(
        'SELECT id, doc_type, status FROM invoices WHERE id = ? AND user_id = ?',
        existing.reference_id,
        ownerId
      )) as { id: string; doc_type: string | null; status: string | null } | undefined;
      const isNonDeductible =
        !linkedInv || linkedInv.status === 'draft' || linkedInv.doc_type === 'estimate';
      if (isNonDeductible) {
        const pairedRows = (await db.all(
          `SELECT * FROM inventory_movements
           WHERE user_id = ? AND reference_type = 'invoice' AND reference_id = ? AND item_id = ?`,
          ownerId,
          existing.reference_id,
          existing.item_id
        )) as any[];
        if (pairedRows.length > 0) {
          rowsToDelete = pairedRows;
        }
      }
    }

    const deletedIds = rowsToDelete.map((r) => String(r.id));

    const deletedAccountingIds: string[] = [];

    await db.transaction(async (tx) => {
      const combinedDelta = roundStockQty(
        rowsToDelete.reduce((sum, r) => sum + Number(r.quantity_delta || 0), 0)
      );
      const revertDelta = roundStockQty(-combinedDelta);
      if (Math.abs(revertDelta) >= 0.0001 && existing.item_id) {
        const itemRow = (await tx.get(
          'SELECT id, stock_qty FROM catalog_items WHERE id = ? AND user_id = ?',
          existing.item_id,
          ownerId
        )) as { id: string; stock_qty: number } | undefined;
        if (itemRow) {
          const nextStock = roundStockQty(Number(itemRow.stock_qty || 0) + revertDelta);
          await tx.run(
            `UPDATE catalog_items SET stock_qty = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?`,
            nextStock,
            itemRow.id,
            ownerId
          );
        }
      }
      const deletedAccSet = new Set<string>();
      for (const row of rowsToDelete) {
        await tx.run(
          'DELETE FROM inventory_movements WHERE id = ? AND user_id = ?',
          row.id,
          ownerId
        );
        const linkedAcc = (await tx.all(
          'SELECT id FROM accounting_entries WHERE linked_movement_id = ? AND user_id = ?',
          row.id,
          ownerId
        )) as Array<{ id: string }>;
        for (const a of linkedAcc) deletedAccSet.add(a.id);
        if (row.reference_type === 'expense' && row.reference_id) {
          deletedAccSet.add(String(row.reference_id));
        }
        await recordTombstone(ownerId, 'inventory_movement', row.id, undefined, tx);
      }
      for (const accId of deletedAccSet) {
        await tx.run(
          'DELETE FROM accounting_entries WHERE id = ? AND user_id = ?',
          accId,
          ownerId
        );
        await recordTombstone(ownerId, 'accounting_entry', accId, undefined, tx);
        deletedAccountingIds.push(accId);
      }
    });

    const updatedItem = existing.item_id
      ? await db.get('SELECT * FROM catalog_items WHERE id = ? AND user_id = ?', existing.item_id, ownerId)
      : null;

    return res.json({
      ok: true,
      item: updatedItem ? mapItemRow(updatedItem) : null,
      deletedIds,
      deletedAccountingIds,
    });
  });

  // --- Accounting Ledger Entries CRUD (Owner & Manager Only) ---
  app.get('/api/accounting/entries', requireAuth, requireManagerOrOwner, async (req: AuthedRequest, res: Response) => {
    const rows = await db.all(
      'SELECT * FROM accounting_entries WHERE user_id = ? ORDER BY entry_date DESC, created_at DESC',
      req.user!.workspaceOwnerId
    );
    return res.json({ entries: rows.map(mapAccountingEntryRow) });
  });

  app.post('/api/accounting/entries', requireAuth, requireManagerOrOwner, async (req: AuthedRequest, res: Response) => {
    const ownerId = req.user!.workspaceOwnerId;
    const title = cleanStr(req.body?.title, 200);
    if (!title) return res.status(400).json({ error: 'Entry title is required.' });
    const amount = roundMoney(cleanNum(req.body?.amount, 0, 10_000_000_000));
    if (amount <= 0) return res.status(400).json({ error: 'Amount must be greater than zero.' });

    const entryType = VALID_ACCOUNTING_ENTRY_TYPES.has(req.body?.entryType)
      ? req.body.entryType
      : 'expense';
    const category = cleanStr(req.body?.category, 80) || 'General';
    const currency = VALID_CURRENCIES.has(req.body?.currency)
      ? req.body.currency
      : req.user!.defaultCurrency || 'BDT';
    const paymentMethod = VALID_INVOICE_PAYMENT_METHODS.has(req.body?.paymentMethod)
      ? req.body.paymentMethod
      : 'cash';
    const entryDate = cleanStr(req.body?.entryDate, 20) || new Date().toISOString().slice(0, 10);
    const id = generateId('acc');

    await db.run(
      `INSERT INTO accounting_entries (
         id, user_id, entry_type, category, title, amount, currency, payment_method,
         entry_date, reference, party_name, note, linked_item_id, linked_movement_id,
         created_by_user_id, created_by_name
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      ownerId,
      entryType,
      category,
      title,
      amount,
      currency,
      paymentMethod,
      entryDate,
      cleanStr(req.body?.reference, 120),
      cleanStr(req.body?.partyName, 140),
      cleanStr(req.body?.note, 600),
      cleanStr(req.body?.linkedItemId, 128),
      cleanStr(req.body?.linkedMovementId, 128),
      req.user!.id,
      req.user!.name || ''
    );

    const created = await db.get('SELECT * FROM accounting_entries WHERE id = ?', id);
    return res.status(201).json({ entry: mapAccountingEntryRow(created) });
  });

  app.put('/api/accounting/entries/:id', requireAuth, requireManagerOrOwner, async (req: AuthedRequest, res: Response) => {
    const ownerId = req.user!.workspaceOwnerId;
    const id = req.params.id;
    const existing = (await db.get(
      'SELECT * FROM accounting_entries WHERE id = ? AND user_id = ?',
      id,
      ownerId
    )) as any;
    if (!existing) return res.status(404).json({ error: 'Accounting entry not found.' });

    const title = cleanStr(req.body?.title, 200);
    if (!title) return res.status(400).json({ error: 'Entry title is required.' });
    const amount = roundMoney(cleanNum(req.body?.amount, 0, 10_000_000_000));
    if (amount <= 0) return res.status(400).json({ error: 'Amount must be greater than zero.' });

    const entryType = VALID_ACCOUNTING_ENTRY_TYPES.has(req.body?.entryType)
      ? req.body.entryType
      : existing.entry_type;
    const category = cleanStr(req.body?.category, 80) || existing.category || 'General';
    const currency = VALID_CURRENCIES.has(req.body?.currency)
      ? req.body.currency
      : existing.currency || 'BDT';
    const paymentMethod = VALID_INVOICE_PAYMENT_METHODS.has(req.body?.paymentMethod)
      ? req.body.paymentMethod
      : existing.payment_method || 'cash';
    const entryDate = cleanStr(req.body?.entryDate, 20) || existing.entry_date;

    await db.run(
      `UPDATE accounting_entries
       SET entry_type = ?, category = ?, title = ?, amount = ?, currency = ?, payment_method = ?,
           entry_date = ?, reference = ?, party_name = ?, note = ?, updated_at = datetime('now')
       WHERE id = ? AND user_id = ?`,
      entryType,
      category,
      title,
      amount,
      currency,
      paymentMethod,
      entryDate,
      cleanStr(req.body?.reference, 120),
      cleanStr(req.body?.partyName, 140),
      cleanStr(req.body?.note, 600),
      id,
      ownerId
    );

    const updated = await db.get('SELECT * FROM accounting_entries WHERE id = ?', id);
    return res.json({ entry: mapAccountingEntryRow(updated) });
  });

  app.delete('/api/accounting/entries/:id', requireAuth, requireManagerOrOwner, async (req: AuthedRequest, res: Response) => {
    const ownerId = req.user!.workspaceOwnerId;
    await db.run('DELETE FROM accounting_entries WHERE id = ? AND user_id = ?', req.params.id, ownerId);
    await recordTombstone(ownerId, 'accounting_entry', req.params.id);
    return res.json({ ok: true });
  });

  const hydrateInvoiceRows = async (visibleRows: any[]) => {
    if (visibleRows.length === 0) return [];
    const ids = visibleRows.map((r) => r.id);
    const allLineItems: any[] = [];
    const allPayments: any[] = [];
    const CHUNK = 400;
    for (let i = 0; i < ids.length; i += CHUNK) {
      const slice = ids.slice(i, i + CHUNK);
      const placeholders = slice.map(() => '?').join(', ');
      const [chunkLines, chunkPayments] = await Promise.all([
        db.all(
          `SELECT * FROM invoice_line_items WHERE invoice_id IN (${placeholders}) ORDER BY sort_order ASC`,
          ...slice
        ) as Promise<any[]>,
        db.all(
          `SELECT * FROM invoice_payments WHERE invoice_id IN (${placeholders}) ORDER BY payment_date DESC, created_at DESC`,
          ...slice
        ) as Promise<any[]>,
      ]);
      allLineItems.push(...chunkLines);
      allPayments.push(...chunkPayments);
    }

    const lineItemsByInvoice = new Map<string, any[]>();
    for (const li of allLineItems) {
      let arr = lineItemsByInvoice.get(li.invoice_id);
      if (!arr) {
        arr = [];
        lineItemsByInvoice.set(li.invoice_id, arr);
      }
      arr.push(li);
    }

    const paymentsByInvoice = new Map<string, any[]>();
    for (const py of allPayments) {
      let arr = paymentsByInvoice.get(py.invoice_id);
      if (!arr) {
        arr = [];
        paymentsByInvoice.set(py.invoice_id, arr);
      }
      arr.push(py);
    }

    return visibleRows.map((row) =>
      mapInvoiceRow(row, lineItemsByInvoice.get(row.id) || [], paymentsByInvoice.get(row.id) || [])
    );
  };

  const loadOwnerInvoices = async (
    authedUser: AuthedUser,
    opts?: { sinceDate?: string }
  ) => {
    const ownerId = authedUser.workspaceOwnerId;
    const sinceDate = opts?.sinceDate;
    const rows = sinceDate
      ? ((await db.all(
          `SELECT * FROM invoices
           WHERE user_id = ?
             AND (issue_date >= ? OR status IN ('unpaid', 'partial', 'draft'))
           ORDER BY issue_date DESC, created_at DESC`,
          ownerId,
          sinceDate
        )) as any[])
      : ((await db.all(
          'SELECT * FROM invoices WHERE user_id = ? ORDER BY issue_date DESC, created_at DESC',
          ownerId
        )) as any[]);

    const visibleRows = rows.filter((row) => canUserAccessInvoiceRow(authedUser, row));
    if (visibleRows.length === 0) return [];

    if (!sinceDate) {
      const [allLineItems, allPayments] = await Promise.all([
        db.all(
          `SELECT ili.*
           FROM invoice_line_items ili
           JOIN invoices i ON i.id = ili.invoice_id
           WHERE i.user_id = ?
           ORDER BY ili.sort_order ASC`,
          ownerId
        ) as Promise<any[]>,
        db.all(
          `SELECT p.*
           FROM invoice_payments p
           JOIN invoices i ON i.id = p.invoice_id
           WHERE i.user_id = ?
           ORDER BY p.payment_date DESC, p.created_at DESC`,
          ownerId
        ) as Promise<any[]>,
      ]);

      const lineItemsByInvoice = new Map<string, any[]>();
      for (const li of allLineItems) {
        let arr = lineItemsByInvoice.get(li.invoice_id);
        if (!arr) {
          arr = [];
          lineItemsByInvoice.set(li.invoice_id, arr);
        }
        arr.push(li);
      }

      const paymentsByInvoice = new Map<string, any[]>();
      for (const py of allPayments) {
        let arr = paymentsByInvoice.get(py.invoice_id);
        if (!arr) {
          arr = [];
          paymentsByInvoice.set(py.invoice_id, arr);
        }
        arr.push(py);
      }

      return visibleRows.map((row) =>
        mapInvoiceRow(row, lineItemsByInvoice.get(row.id) || [], paymentsByInvoice.get(row.id) || [])
      );
    }

    return hydrateInvoiceRows(visibleRows);
  };

  // --- Unified Workspace Init (Single Roundtrip + Optional Date Window for Fast Page Load) ---
  app.get('/api/workspace-init', requireAuth, async (req: AuthedRequest, res: Response) => {
    const ownerId = req.user!.workspaceOwnerId;
    const canManage = req.user!.role === 'owner' || req.user!.role === 'manager';
    const serverTime = new Date().toISOString();

    const orphanCheck = await findOrphanedInvoiceMovements(db, ownerId);
    if (orphanCheck.orphans.length > 0) {
      await db.transaction(async (tx) => {
        await reconcileOrphanedInvoiceMovements(
          tx,
          ownerId,
          req.user!.id,
          req.user!.name || ''
        );
      });
    }

    const rawSinceDays = Number(req.query?.sinceDays);
    const sinceDays =
      Number.isFinite(rawSinceDays) && rawSinceDays > 0 ? Math.min(3650, Math.round(rawSinceDays)) : 0;
    const sinceDate =
      sinceDays > 0
        ? new Date(Date.now() - sinceDays * 86_400_000).toISOString().slice(0, 10)
        : undefined;

    const [
      profileRows,
      clientRows,
      itemRows,
      invoices,
      movementRows,
      accountingRows,
      staffRows,
      olderCounts,
    ] = await Promise.all([
      db.all('SELECT * FROM business_profiles WHERE user_id = ? ORDER BY created_at DESC', ownerId),
      db.all('SELECT * FROM clients WHERE user_id = ? ORDER BY created_at DESC', ownerId),
      db.all('SELECT * FROM catalog_items WHERE user_id = ? ORDER BY created_at DESC', ownerId),
      loadOwnerInvoices(req.user!, sinceDate ? { sinceDate } : undefined),
      sinceDate
        ? db.all(
            'SELECT * FROM inventory_movements WHERE user_id = ? AND movement_date >= ? ORDER BY movement_date DESC, created_at DESC',
            ownerId,
            sinceDate
          )
        : db.all(
            'SELECT * FROM inventory_movements WHERE user_id = ? ORDER BY movement_date DESC, created_at DESC',
            ownerId
          ),
      canManage
        ? sinceDate
          ? db.all(
              'SELECT * FROM accounting_entries WHERE user_id = ? AND entry_date >= ? ORDER BY entry_date DESC, created_at DESC',
              ownerId,
              sinceDate
            )
          : db.all(
              'SELECT * FROM accounting_entries WHERE user_id = ? ORDER BY entry_date DESC, created_at DESC',
              ownerId
            )
        : Promise.resolve([]),
      req.user!.role === 'owner'
        ? db.all(
            `SELECT id, name, email, mobile_number, password_hash, role, data_scope, status, created_at, updated_at
             FROM users
             WHERE workspace_owner_id = ? AND id != ?
             ORDER BY created_at DESC`,
            ownerId,
            ownerId
          )
        : Promise.resolve([]),
      sinceDate
        ? Promise.all([
            db.get<{ cnt: number }>(
              `SELECT COUNT(*) AS cnt FROM invoices WHERE user_id = ? AND issue_date < ? AND status NOT IN ('unpaid', 'partial', 'draft')`,
              ownerId,
              sinceDate
            ),
            db.get<{ cnt: number }>(
              'SELECT COUNT(*) AS cnt FROM inventory_movements WHERE user_id = ? AND movement_date < ?',
              ownerId,
              sinceDate
            ),
            canManage
              ? db.get<{ cnt: number }>(
                  'SELECT COUNT(*) AS cnt FROM accounting_entries WHERE user_id = ? AND entry_date < ?',
                  ownerId,
                  sinceDate
                )
              : Promise.resolve({ cnt: 0 }),
          ])
        : Promise.resolve([undefined, undefined, undefined]),
    ]);

    const hasOlderRecords = Boolean(
      sinceDate &&
        ((Number(olderCounts[0]?.cnt || 0) > 0) ||
          (Number(olderCounts[1]?.cnt || 0) > 0) ||
          (Number(olderCounts[2]?.cnt || 0) > 0))
    );

    return res.json({
      serverTime,
      windowed: Boolean(sinceDate),
      hasOlderRecords,
      profiles: profileRows.map(mapProfileRow),
      clients: clientRows.map(mapClientRow),
      items: itemRows.map(mapItemRow),
      invoices,
      inventoryMovements: movementRows.map(mapInventoryMovementRow),
      accountingEntries: accountingRows.map(mapAccountingEntryRow),
      staff: staffRows.map(mapStaffRow),
    });
  });

  // --- Incremental Delta Sync (Pulls only records modified or deleted since last sync) ---
  app.get('/api/workspace-delta', requireAuth, async (req: AuthedRequest, res: Response) => {
    const ownerId = req.user!.workspaceOwnerId;
    const canManage = req.user!.role === 'owner' || req.user!.role === 'manager';
    const sinceRaw = typeof req.query?.since === 'string' ? req.query.since.trim() : '';
    const sinceMs = parseTimestampMs(sinceRaw);
    const maxDeltaAgeMs = 7 * 86_400_000;

    if (!sinceMs || Date.now() - sinceMs > maxDeltaAgeMs) {
      return res.json({ fullRefreshRequired: true, serverTime: new Date().toISOString() });
    }

    const serverTime = new Date().toISOString();
    // 5-second safety overlap window handles second-level SQLite/Postgres timestamp precision cleanly
    const overlapMs = Math.max(0, sinceMs - 5000);
    const sinceSpace = new Date(overlapMs).toISOString().slice(0, 19).replace('T', ' ');

    const invTombCheck = await db.get<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM sync_tombstones WHERE owner_id = ? AND entity_type = 'invoice' AND deleted_at >= ?`,
      ownerId,
      sinceSpace
    );
    if (Number(invTombCheck?.cnt || 0) > 0) {
      const orphanCheck = await findOrphanedInvoiceMovements(db, ownerId);
      if (orphanCheck.orphans.length > 0) {
        await db.transaction(async (tx) => {
          await reconcileOrphanedInvoiceMovements(
            tx,
            ownerId,
            req.user!.id,
            req.user!.name || ''
          );
        });
      }
    }

    const [
      profileRows,
      clientRows,
      itemRows,
      invoiceRows,
      movementRows,
      accountingRows,
      staffRows,
      tombstoneRows,
    ] = await Promise.all([
      db.all(
        'SELECT * FROM business_profiles WHERE user_id = ? AND updated_at >= ? ORDER BY created_at DESC',
        ownerId,
        sinceSpace
      ),
      db.all(
        'SELECT * FROM clients WHERE user_id = ? AND updated_at >= ? ORDER BY created_at DESC',
        ownerId,
        sinceSpace
      ),
      db.all(
        'SELECT * FROM catalog_items WHERE user_id = ? AND updated_at >= ? ORDER BY created_at DESC',
        ownerId,
        sinceSpace
      ),
      db.all(
        'SELECT * FROM invoices WHERE user_id = ? AND updated_at >= ? ORDER BY issue_date DESC, created_at DESC',
        ownerId,
        sinceSpace
      ),
      db.all(
        'SELECT * FROM inventory_movements WHERE user_id = ? AND created_at >= ? ORDER BY movement_date DESC, created_at DESC',
        ownerId,
        sinceSpace
      ),
      canManage
        ? db.all(
            'SELECT * FROM accounting_entries WHERE user_id = ? AND updated_at >= ? ORDER BY entry_date DESC, created_at DESC',
            ownerId,
            sinceSpace
          )
        : Promise.resolve([]),
      req.user!.role === 'owner'
        ? db.all(
            `SELECT id, name, email, mobile_number, password_hash, role, data_scope, status, created_at, updated_at
             FROM users
             WHERE workspace_owner_id = ? AND id != ? AND updated_at >= ?
             ORDER BY created_at DESC`,
            ownerId,
            ownerId,
            sinceSpace
          )
        : Promise.resolve([]),
      db.all(
        'SELECT entity_type, entity_id, deleted_at FROM sync_tombstones WHERE owner_id = ? AND deleted_at >= ?',
        ownerId,
        sinceSpace
      ),
    ]);

    const filterRecent = (rows: any[], field = 'updated_at') =>
      rows.filter((r) => parseTimestampMs(r?.[field] || r?.created_at) >= overlapMs);

    const recentInvoicesRaw = filterRecent(invoiceRows).filter((row) =>
      canUserAccessInvoiceRow(req.user!, row)
    );
    const recentInvoices = await hydrateInvoiceRows(recentInvoicesRaw);

    return res.json({
      fullRefreshRequired: false,
      serverTime,
      profiles: filterRecent(profileRows).map(mapProfileRow),
      clients: filterRecent(clientRows).map(mapClientRow),
      items: filterRecent(itemRows).map(mapItemRow),
      invoices: recentInvoices,
      inventoryMovements: filterRecent(movementRows, 'created_at').map(mapInventoryMovementRow),
      accountingEntries: filterRecent(accountingRows).map(mapAccountingEntryRow),
      staff: filterRecent(staffRows).map(mapStaffRow),
      tombstones: tombstoneRows
        .filter((t: any) => parseTimestampMs(t?.deleted_at) >= overlapMs)
        .map((t: any) => ({
          entityType: String(t.entity_type || ''),
          entityId: String(t.entity_id || ''),
          deletedAt: toIsoTimestamp(t.deleted_at),
        })),
    });
  });

  // --- Invoices CRUD ---
  app.get('/api/invoices', requireAuth, async (req: AuthedRequest, res: Response) => {
    return res.json({ invoices: await loadOwnerInvoices(req.user!) });
  });

  app.post('/api/invoices', requireAuth, async (req: AuthedRequest, res: Response) => {
    const userId = req.user!.workspaceOwnerId;
    const invoiceNumber = cleanStr(req.body?.invoiceNumber, 60);
    const docType = VALID_DOC_TYPES.has(req.body?.docType) ? req.body.docType : 'invoice';
    const clientId = cleanStr(req.body?.clientId, 128);
    const profileId = cleanStr(req.body?.profileId, 128);
    const issueDate = cleanStr(req.body?.issueDate, 20);
    const dueDate = cleanStr(req.body?.dueDate, 20) || issueDate;
    const currency = VALID_CURRENCIES.has(req.body?.currency) ? req.body.currency : 'BDT';
    const status = VALID_STATUSES.has(req.body?.status) ? req.body.status : 'unpaid';
    const templateId = VALID_TEMPLATES.has(req.body?.templateId) ? req.body.templateId : 'classic';
    const taxRate = cleanNum(req.body?.taxRate, 0, 100);
    const discountAmount = cleanNum(req.body?.discountAmount, 0, 10_000_000_000);
    const notes = cleanStr(req.body?.notes, 1000);
    const rawItems = Array.isArray(req.body?.lineItems) ? req.body.lineItems : [];

    if (!invoiceNumber) return res.status(400).json({ error: 'Invoice number is required.' });
    if (!issueDate) return res.status(400).json({ error: 'Issue date is required.' });
    if (rawItems.length === 0) return res.status(400).json({ error: 'Add at least one line item.' });

    const client = (await db.get('SELECT id, name FROM clients WHERE id = ? AND user_id = ?', clientId, userId)) as { id: string; name: string } | undefined;
    if (!client) return res.status(400).json({ error: 'Please select a valid client.' });

    const profile = (await db.get('SELECT id, name FROM business_profiles WHERE id = ? AND user_id = ?', profileId, userId)) as { id: string; name: string } | undefined;
    if (!profile) return res.status(400).json({ error: 'Please select a valid business profile.' });

    const cleanedItems = rawItems
      .map((item: any, idx: number) => {
        const name = cleanStr(item?.name, 160);
        const description = cleanStr(item?.description, 400);
        const quantity = cleanNum(item?.quantity, 0.01, 1_000_000);
        const unitPrice = cleanNum(item?.unitPrice, 0, 1_000_000_000);
        const lineTotal = Math.round(quantity * unitPrice * 100) / 100;
        return {
          id: generateId('lin'),
          itemId: item?.itemId ? cleanStr(item.itemId, 128) : null,
          name,
          description,
          quantity,
          unitPrice,
          lineTotal,
          sortOrder: idx,
        };
      })
      .filter((it: any) => it.name.length > 0);

    if (cleanedItems.length === 0) {
      return res.status(400).json({ error: 'Each line item needs a name.' });
    }

    const subtotal =
      Math.round(cleanedItems.reduce((sum: number, item: any) => sum + item.lineTotal, 0) * 100) /
      100;
    const taxAmount = Math.round(subtotal * (taxRate / 100) * 100) / 100;
    const totalAmount = Math.max(0, Math.round((subtotal + taxAmount - discountAmount) * 100) / 100);
    const invoiceId = generateId('inv');
    const shareToken = generateShareToken();

    const initPay = req.body?.initialPayment;
    let initialPaidAmount = 0;
    if (status !== 'draft') {
      if (initPay && Number(initPay.amount) > 0) {
        initialPaidAmount = Math.min(totalAmount, roundMoney(cleanNum(initPay.amount, 0, totalAmount)));
      } else if (typeof req.body?.paidAmount === 'number' && req.body.paidAmount > 0) {
        initialPaidAmount = Math.min(totalAmount, roundMoney(cleanNum(req.body.paidAmount, 0, totalAmount)));
      } else if (status === 'paid') {
        initialPaidAmount = totalAmount;
      }
    }
    const derivedStatus =
      status === 'draft'
        ? 'draft'
        : initialPaidAmount >= totalAmount && totalAmount > 0
          ? 'paid'
          : initialPaidAmount > 0
            ? 'partial'
            : status === 'paid'
              ? 'paid'
              : 'unpaid';

    await db.transaction(async (tx) => {
      await tx.run(`INSERT INTO invoices (
            id, user_id, invoice_number, doc_type, client_id, client_name, profile_id, profile_name,
            issue_date, due_date, currency, status, template_id,
            subtotal, tax_rate, tax_amount, discount_amount, total_amount, paid_amount, notes, share_token,
            created_by_user_id, created_by_email, created_by_name
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, invoiceId,
          userId,
          invoiceNumber,
          docType,
          client.id,
          client.name,
          profile.id,
          profile.name,
          issueDate,
          dueDate,
          currency,
          derivedStatus,
          templateId,
          subtotal,
          taxRate,
          taxAmount,
          discountAmount,
          totalAmount,
          initialPaidAmount,
          notes,
          shareToken,
          req.user!.id,
          req.user!.email || '',
          req.user!.name || '');

      for (const li of cleanedItems) {
        await tx.run(
          `INSERT INTO invoice_line_items (id, invoice_id, item_id, name, description, quantity, unit_price, line_total, sort_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          li.id,
          invoiceId,
          li.itemId,
          li.name,
          li.description,
          li.quantity,
          li.unitPrice,
          li.lineTotal,
          li.sortOrder
        );
      }

      if (initialPaidAmount > 0 && derivedStatus !== 'draft') {
        const payMethod = VALID_INVOICE_PAYMENT_METHODS.has(initPay?.method) ? initPay.method : 'cash';
        const payDate = cleanStr(initPay?.paymentDate, 20) || issueDate;
        const payRef = cleanStr(initPay?.reference, 120);
        const payNote = cleanStr(initPay?.note, 500);
        await tx.run(
          `INSERT INTO invoice_payments (
             id, invoice_id, user_id, client_id, receipt_number, amount, payment_date, method, reference, note, created_by_user_id, created_by_name
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          generateId('pay'),
          invoiceId,
          userId,
          client.id,
          generateReceiptNumber(),
          initialPaidAmount,
          payDate,
          payMethod,
          payRef,
          payNote,
          req.user!.id,
          req.user!.name || ''
        );
      }

      await syncInvoiceInventoryStock(
        tx,
        userId,
        invoiceId,
        invoiceNumber,
        issueDate,
        docType === 'invoice' && derivedStatus !== 'draft',
        cleanedItems,
        req.user!.id,
        req.user!.name || '',
        derivedStatus === 'draft' ? 'draft' : docType === 'estimate' ? 'estimate' : 'create'
      );
    });

    const [created, lines, payments] = await Promise.all([
      db.get('SELECT * FROM invoices WHERE id = ?', invoiceId),
      db.all('SELECT * FROM invoice_line_items WHERE invoice_id = ? ORDER BY sort_order ASC', invoiceId),
      db.all('SELECT * FROM invoice_payments WHERE invoice_id = ? ORDER BY payment_date DESC, created_at DESC', invoiceId),
    ]);

    return res.status(201).json({ invoice: mapInvoiceRow(created, lines, payments) });
  });

  app.put('/api/invoices/:id', requireAuth, async (req: AuthedRequest, res: Response) => {
    const userId = req.user!.workspaceOwnerId;
    const invoiceId = req.params.id;
    const existing = (await db.get('SELECT * FROM invoices WHERE id = ? AND user_id = ?', invoiceId, userId)) as any;
    if (!existing) return res.status(404).json({ error: 'Invoice not found.' });
    if (!canUserAccessInvoiceRow(req.user!, existing)) {
      return res.status(403).json({ error: 'You only have permission to access your own invoices.' });
    }

    const invoiceNumber = cleanStr(req.body?.invoiceNumber, 60);
    const docType = VALID_DOC_TYPES.has(req.body?.docType) ? req.body.docType : 'invoice';
    const clientId = cleanStr(req.body?.clientId, 128);
    const profileId = cleanStr(req.body?.profileId, 128);
    const issueDate = cleanStr(req.body?.issueDate, 20);
    const dueDate = cleanStr(req.body?.dueDate, 20) || issueDate;
    const currency = VALID_CURRENCIES.has(req.body?.currency) ? req.body.currency : 'BDT';
    const status = VALID_STATUSES.has(req.body?.status) ? req.body.status : 'unpaid';
    const templateId = VALID_TEMPLATES.has(req.body?.templateId) ? req.body.templateId : 'classic';
    const taxRate = cleanNum(req.body?.taxRate, 0, 100);
    const discountAmount = cleanNum(req.body?.discountAmount, 0, 10_000_000_000);
    const notes = cleanStr(req.body?.notes, 1000);
    const rawItems = Array.isArray(req.body?.lineItems) ? req.body.lineItems : [];

    if (!invoiceNumber || !issueDate || rawItems.length === 0) {
      return res.status(400).json({ error: 'Invoice number, issue date, and line items are required.' });
    }

    const client = (await db.get('SELECT id, name FROM clients WHERE id = ? AND user_id = ?', clientId, userId)) as { id: string; name: string } | undefined;
    if (!client) return res.status(400).json({ error: 'Please select a valid client.' });

    const profile = (await db.get('SELECT id, name FROM business_profiles WHERE id = ? AND user_id = ?', profileId, userId)) as { id: string; name: string } | undefined;
    if (!profile) return res.status(400).json({ error: 'Please select a valid business profile.' });

    const cleanedItems = rawItems
      .map((item: any, idx: number) => {
        const name = cleanStr(item?.name, 160);
        const description = cleanStr(item?.description, 400);
        const quantity = cleanNum(item?.quantity, 0.01, 1_000_000);
        const unitPrice = cleanNum(item?.unitPrice, 0, 1_000_000_000);
        const lineTotal = Math.round(quantity * unitPrice * 100) / 100;
        return {
          id: generateId('lin'),
          itemId: item?.itemId ? cleanStr(item.itemId, 128) : null,
          name,
          description,
          quantity,
          unitPrice,
          lineTotal,
          sortOrder: idx,
        };
      })
      .filter((it: any) => it.name.length > 0);

    if (cleanedItems.length === 0) {
      return res.status(400).json({ error: 'At least one named line item is required.' });
    }

    const subtotal =
      Math.round(cleanedItems.reduce((sum: number, item: any) => sum + item.lineTotal, 0) * 100) /
      100;
    const taxAmount = Math.round(subtotal * (taxRate / 100) * 100) / 100;
    const totalAmount = Math.max(0, Math.round((subtotal + taxAmount - discountAmount) * 100) / 100);
    const initPay = req.body?.initialPayment;

    await db.transaction(async (tx) => {
      const existingPayments = (await tx.all(
        'SELECT * FROM invoice_payments WHERE invoice_id = ?',
        invoiceId
      )) as any[];
      const recordedSum = roundMoney(
        existingPayments.reduce((acc, p) => acc + Number(p.amount || 0), 0)
      );

      let nextPaidAmount = Math.min(totalAmount, recordedSum);
      if (status !== 'draft' && existingPayments.length === 0) {
        if (initPay && Number(initPay.amount) > 0) {
          nextPaidAmount = Math.min(totalAmount, roundMoney(cleanNum(initPay.amount, 0, totalAmount)));
        } else if (typeof req.body?.paidAmount === 'number' && req.body.paidAmount > 0) {
          nextPaidAmount = Math.min(totalAmount, roundMoney(cleanNum(req.body.paidAmount, 0, totalAmount)));
        } else if (status === 'paid') {
          nextPaidAmount = totalAmount;
        } else if (status === 'unpaid') {
          nextPaidAmount = 0;
        }
        if (nextPaidAmount > 0) {
          await tx.run(
            `INSERT INTO invoice_payments (
               id, invoice_id, user_id, client_id, receipt_number, amount, payment_date, method, reference, note, created_by_user_id, created_by_name
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            generateId('pay'),
            invoiceId,
            userId,
            client.id,
            generateReceiptNumber(),
            nextPaidAmount,
            cleanStr(initPay?.paymentDate, 20) || issueDate,
            VALID_INVOICE_PAYMENT_METHODS.has(initPay?.method) ? initPay.method : 'cash',
            cleanStr(initPay?.reference, 120),
            cleanStr(initPay?.note, 500),
            req.user!.id,
            req.user!.name || ''
          );
        }
      }

      const nextStatus =
        status === 'draft'
          ? 'draft'
          : nextPaidAmount >= totalAmount && totalAmount > 0
            ? 'paid'
            : nextPaidAmount > 0
              ? 'partial'
              : status === 'paid' && totalAmount === 0
                ? 'paid'
                : 'unpaid';

      await tx.run(`UPDATE invoices
           SET invoice_number = ?, doc_type = ?, client_id = ?, client_name = ?, profile_id = ?, profile_name = ?,
               issue_date = ?, due_date = ?, currency = ?, status = ?, template_id = ?,
               subtotal = ?, tax_rate = ?, tax_amount = ?, discount_amount = ?, total_amount = ?, paid_amount = ?, notes = ?,
               updated_at = datetime('now')
           WHERE id = ? AND user_id = ?`, invoiceNumber,
          docType,
          client.id,
          client.name,
          profile.id,
          profile.name,
          issueDate,
          dueDate,
          currency,
          nextStatus,
          templateId,
          subtotal,
          taxRate,
          taxAmount,
          discountAmount,
          totalAmount,
          nextPaidAmount,
          notes,
          invoiceId,
          userId);

      await tx.run('UPDATE invoice_payments SET client_id = ? WHERE invoice_id = ?', client.id, invoiceId);
      await tx.run('DELETE FROM invoice_line_items WHERE invoice_id = ?', invoiceId);
      for (const li of cleanedItems) {
        await tx.run(
          `INSERT INTO invoice_line_items (id, invoice_id, item_id, name, description, quantity, unit_price, line_total, sort_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          li.id,
          invoiceId,
          li.itemId,
          li.name,
          li.description,
          li.quantity,
          li.unitPrice,
          li.lineTotal,
          li.sortOrder
        );
      }

      await syncInvoiceInventoryStock(
        tx,
        userId,
        invoiceId,
        invoiceNumber,
        issueDate,
        docType === 'invoice' && nextStatus !== 'draft',
        cleanedItems,
        req.user!.id,
        req.user!.name || '',
        nextStatus === 'draft' ? 'draft' : docType === 'estimate' ? 'estimate' : 'edit'
      );
    });

    const [updated, lines, payments] = await Promise.all([
      db.get('SELECT * FROM invoices WHERE id = ?', invoiceId),
      db.all('SELECT * FROM invoice_line_items WHERE invoice_id = ? ORDER BY sort_order ASC', invoiceId),
      db.all('SELECT * FROM invoice_payments WHERE invoice_id = ? ORDER BY payment_date DESC, created_at DESC', invoiceId),
    ]);

    return res.json({ invoice: mapInvoiceRow(updated, lines, payments) });
  });

  app.patch('/api/invoices/:id/status', requireAuth, async (req: AuthedRequest, res: Response) => {
    const status = req.body?.status;
    if (!VALID_STATUSES.has(status)) {
      return res.status(400).json({ error: 'Invalid status value.' });
    }
    const userId = req.user!.workspaceOwnerId;
    const invoiceId = req.params.id;
    const existing = (await db.get('SELECT * FROM invoices WHERE id = ? AND user_id = ?', invoiceId, userId)) as any;
    if (!existing) return res.status(404).json({ error: 'Invoice not found.' });
    if (!canUserAccessInvoiceRow(req.user!, existing)) {
      return res.status(403).json({ error: 'You only have permission to update your own invoices.' });
    }

    const totalAmount = Math.max(0, roundMoney(Number(existing.total_amount || 0)));
    let nextStatus = status;

    await db.transaction(async (tx) => {
      const existingPayments = (await tx.all(
        'SELECT amount FROM invoice_payments WHERE invoice_id = ?',
        invoiceId
      )) as Array<{ amount: number }>;
      const recordedSum = roundMoney(
        existingPayments.reduce((acc, p) => acc + Number(p.amount || 0), 0)
      );
      const currentPaid =
        existingPayments.length > 0
          ? recordedSum
          : Math.min(totalAmount, Math.max(0, roundMoney(Number(existing.paid_amount || 0))));

      if (status === 'paid') {
        const remaining = Math.max(0, roundMoney(totalAmount - currentPaid));
        if (remaining > 0) {
          await tx.run(
            `INSERT INTO invoice_payments (
               id, invoice_id, user_id, client_id, receipt_number, amount, payment_date, method, reference, note, created_by_user_id, created_by_name
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            generateId('pay'),
            invoiceId,
            userId,
            existing.client_id || '',
            generateReceiptNumber(),
            remaining,
            new Date().toISOString().slice(0, 10),
            'cash',
            '',
            '',
            req.user!.id,
            req.user!.name || ''
          );
        }
        await tx.run(
          `UPDATE invoices SET status = 'paid', paid_amount = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?`,
          totalAmount,
          invoiceId,
          userId
        );
        nextStatus = 'paid';
      } else if (status === 'unpaid') {
        await tx.run('DELETE FROM invoice_payments WHERE invoice_id = ? AND user_id = ?', invoiceId, userId);
        await tx.run(
          `UPDATE invoices SET status = 'unpaid', paid_amount = 0, updated_at = datetime('now') WHERE id = ? AND user_id = ?`,
          invoiceId,
          userId
        );
        nextStatus = 'unpaid';
      } else if (status === 'partial') {
        const clampedPaid = Math.min(totalAmount, currentPaid);
        nextStatus = clampedPaid > 0 && clampedPaid < totalAmount ? 'partial' : clampedPaid >= totalAmount && totalAmount > 0 ? 'paid' : 'unpaid';
        await tx.run(
          `UPDATE invoices SET status = ?, paid_amount = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?`,
          nextStatus,
          clampedPaid,
          invoiceId,
          userId
        );
      } else {
        await tx.run(
          `UPDATE invoices SET status = 'draft', updated_at = datetime('now') WHERE id = ? AND user_id = ?`,
          invoiceId,
          userId
        );
        nextStatus = 'draft';
      }

      const lineRowsForStock = (await tx.all(
        'SELECT item_id, quantity FROM invoice_line_items WHERE invoice_id = ?',
        invoiceId
      )) as Array<{ item_id?: string | null; quantity: number }>;
      await syncInvoiceInventoryStock(
        tx,
        userId,
        invoiceId,
        existing.invoice_number || '',
        existing.issue_date || '',
        existing.doc_type !== 'estimate' && nextStatus !== 'draft',
        lineRowsForStock.map((l) => ({ itemId: l.item_id || null, quantity: Number(l.quantity || 0) })),
        req.user!.id,
        req.user!.name || '',
        nextStatus === 'draft' ? 'draft' : existing.doc_type === 'estimate' ? 'estimate' : 'edit'
      );
    });

    const [updated, lines, payments] = await Promise.all([
      db.get('SELECT * FROM invoices WHERE id = ?', invoiceId),
      db.all('SELECT * FROM invoice_line_items WHERE invoice_id = ? ORDER BY sort_order ASC', invoiceId),
      db.all('SELECT * FROM invoice_payments WHERE invoice_id = ? ORDER BY payment_date DESC, created_at DESC', invoiceId),
    ]);

    return res.json({ ok: true, status: nextStatus, invoice: mapInvoiceRow(updated, lines, payments) });
  });

  app.post('/api/invoices/:id/payments', requireAuth, async (req: AuthedRequest, res: Response) => {
    const userId = req.user!.workspaceOwnerId;
    const invoiceId = req.params.id;
    const existing = (await db.get('SELECT * FROM invoices WHERE id = ? AND user_id = ?', invoiceId, userId)) as any;
    if (!existing) return res.status(404).json({ error: 'Invoice not found.' });
    if (!canUserAccessInvoiceRow(req.user!, existing)) {
      return res.status(403).json({ error: 'You only have permission to record payments for your own invoices.' });
    }
    if (existing.status === 'draft') {
      return res.status(400).json({ error: 'Cannot record payment on a draft invoice.' });
    }

    const totalAmount = Math.max(0, roundMoney(Number(existing.total_amount || 0)));
    const amount = roundMoney(cleanNum(req.body?.amount, 0, 10_000_000_000));
    if (amount <= 0) {
      return res.status(400).json({ error: 'Payment amount must be greater than zero.' });
    }

    const method = VALID_INVOICE_PAYMENT_METHODS.has(req.body?.method) ? req.body.method : 'cash';
    const paymentDate = cleanStr(req.body?.paymentDate, 20) || new Date().toISOString().slice(0, 10);
    const reference = cleanStr(req.body?.reference, 120);
    const note = cleanStr(req.body?.note, 500);
    const paymentId = generateId('pay');
    const receiptNumber = generateReceiptNumber();

    let paymentConflictError = '';
    await db.transaction(async (tx) => {
      const existingPayments = (await tx.all(
        'SELECT amount FROM invoice_payments WHERE invoice_id = ?',
        invoiceId
      )) as Array<{ amount: number }>;
      const recordedSum = roundMoney(
        existingPayments.reduce((acc, p) => acc + Number(p.amount || 0), 0)
      );
      const currentPaid =
        existingPayments.length > 0
          ? recordedSum
          : Math.min(totalAmount, Math.max(0, roundMoney(Number(existing.paid_amount || 0))));
      const remaining = Math.max(0, roundMoney(totalAmount - currentPaid));

      if (remaining <= 0) {
        paymentConflictError = 'This invoice is already fully paid.';
        return;
      }
      if (amount > remaining + 0.01) {
        paymentConflictError = 'Payment amount exceeds remaining due.';
        return;
      }

      const safeAmount = Math.min(remaining, amount);
      const nextPaid = Math.min(totalAmount, roundMoney(currentPaid + safeAmount));
      const nextStatus = nextPaid >= totalAmount && totalAmount > 0 ? 'paid' : 'partial';

      await tx.run(
        `INSERT INTO invoice_payments (
           id, invoice_id, user_id, client_id, receipt_number, amount, payment_date, method, reference, note, created_by_user_id, created_by_name
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        paymentId,
        invoiceId,
        userId,
        existing.client_id || '',
        receiptNumber,
        safeAmount,
        paymentDate,
        method,
        reference,
        note,
        req.user!.id,
        req.user!.name || ''
      );

      await tx.run(
        `UPDATE invoices SET paid_amount = ?, status = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?`,
        nextPaid,
        nextStatus,
        invoiceId,
        userId
      );
    });

    if (paymentConflictError) {
      return res.status(400).json({ error: paymentConflictError });
    }

    const [updated, lines, payments, createdPayment] = await Promise.all([
      db.get('SELECT * FROM invoices WHERE id = ?', invoiceId),
      db.all('SELECT * FROM invoice_line_items WHERE invoice_id = ? ORDER BY sort_order ASC', invoiceId),
      db.all('SELECT * FROM invoice_payments WHERE invoice_id = ? ORDER BY payment_date DESC, created_at DESC', invoiceId),
      db.get('SELECT * FROM invoice_payments WHERE id = ?', paymentId),
    ]);

    return res.status(201).json({
      invoice: mapInvoiceRow(updated, lines, payments),
      payment: createdPayment ? mapInvoicePaymentRow(createdPayment) : null,
    });
  });

  app.post('/api/clients/:clientId/payments/bulk', requireAuth, async (req: AuthedRequest, res: Response) => {
    const userId = req.user!.workspaceOwnerId;
    const clientId = cleanStr(req.params.clientId, 120);
    if (!clientId) return res.status(400).json({ error: 'Client ID is required.' });

    const amount = roundMoney(cleanNum(req.body?.amount, 0, 10_000_000_000));
    if (amount <= 0) {
      return res.status(400).json({ error: 'Payment amount must be greater than zero.' });
    }

    const method = VALID_INVOICE_PAYMENT_METHODS.has(req.body?.method) ? req.body.method : 'cash';
    const paymentDate = cleanStr(req.body?.paymentDate, 20) || new Date().toISOString().slice(0, 10);
    const reference = cleanStr(req.body?.reference, 120);
    const note = cleanStr(req.body?.note, 500);
    const requestedCurrency = cleanStr(req.body?.currency, 10).toUpperCase();

    const rawInvoices = (await db.all(
      `SELECT * FROM invoices
       WHERE user_id = ? AND client_id = ? AND status != 'draft'
       ORDER BY issue_date ASC, created_at ASC, invoice_number ASC`,
      userId,
      clientId
    )) as any[];

    const accessibleInvoices = rawInvoices.filter((inv) => canUserAccessInvoiceRow(req.user!, inv));
    if (accessibleInvoices.length === 0) {
      return res.status(404).json({ error: 'No open due invoices found for this customer.' });
    }

    const targetCurrency = requestedCurrency || String(accessibleInvoices[0].currency || 'BDT').toUpperCase();
    const currencyMatchedInvoices = accessibleInvoices.filter(
      (inv) => String(inv.currency || 'BDT').toUpperCase() === targetCurrency
    );

    const receiptNumber = generateReceiptNumber();
    const affectedInvoiceIds: string[] = [];
    const createdPaymentIds: string[] = [];
    let totalAllocated = 0;
    let conflictError = '';

    await db.transaction(async (tx) => {
      const openCandidates: Array<{
        inv: any;
        totalAmount: number;
        currentPaid: number;
        remaining: number;
      }> = [];

      for (const inv of currencyMatchedInvoices) {
        const totalAmount = Math.max(0, roundMoney(Number(inv.total_amount || 0)));
        const existingPayments = (await tx.all(
          'SELECT amount FROM invoice_payments WHERE invoice_id = ?',
          inv.id
        )) as Array<{ amount: number }>;
        const recordedSum = roundMoney(
          existingPayments.reduce((acc, p) => acc + Number(p.amount || 0), 0)
        );
        const currentPaid =
          existingPayments.length > 0
            ? recordedSum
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
        conflictError = 'All open invoices for this customer are already fully paid.';
        return;
      }
      if (amount > totalRemainingDue + 0.01) {
        conflictError = 'Payment amount exceeds total remaining due across open invoices.';
        return;
      }

      let leftToAllocate = Math.min(totalRemainingDue, amount);

      for (const item of openCandidates) {
        if (leftToAllocate <= 0.001) break;
        const alloc = roundMoney(Math.min(item.remaining, leftToAllocate));
        if (alloc <= 0) continue;

        const paymentId = generateId('pay');
        const nextPaid = Math.min(item.totalAmount, roundMoney(item.currentPaid + alloc));
        const nextStatus = nextPaid >= item.totalAmount && item.totalAmount > 0 ? 'paid' : 'partial';

        await tx.run(
          `INSERT INTO invoice_payments (
             id, invoice_id, user_id, client_id, receipt_number, amount, payment_date, method, reference, note, created_by_user_id, created_by_name
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          paymentId,
          item.inv.id,
          userId,
          item.inv.client_id || clientId,
          receiptNumber,
          alloc,
          paymentDate,
          method,
          reference,
          note,
          req.user!.id,
          req.user!.name || ''
        );

        await tx.run(
          `UPDATE invoices SET paid_amount = ?, status = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?`,
          nextPaid,
          nextStatus,
          item.inv.id,
          userId
        );

        affectedInvoiceIds.push(item.inv.id);
        createdPaymentIds.push(paymentId);
        totalAllocated = roundMoney(totalAllocated + alloc);
        leftToAllocate = roundMoney(leftToAllocate - alloc);
      }
    });

    if (conflictError) {
      return res.status(400).json({ error: conflictError });
    }

    const updatedInvoices = await Promise.all(
      affectedInvoiceIds.map(async (invId) => {
        const [updated, lines, payments] = await Promise.all([
          db.get('SELECT * FROM invoices WHERE id = ?', invId),
          db.all('SELECT * FROM invoice_line_items WHERE invoice_id = ? ORDER BY sort_order ASC', invId),
          db.all('SELECT * FROM invoice_payments WHERE invoice_id = ? ORDER BY payment_date DESC, created_at DESC', invId),
        ]);
        return mapInvoiceRow(updated, lines, payments);
      })
    );

    const createdPayments = (
      await Promise.all(
        createdPaymentIds.map((pid) => db.get('SELECT * FROM invoice_payments WHERE id = ?', pid))
      )
    )
      .filter(Boolean)
      .map(mapInvoicePaymentRow);

    return res.status(201).json({
      receiptNumber,
      totalAmount: totalAllocated,
      invoices: updatedInvoices,
      payments: createdPayments,
    });
  });

  app.delete(
    '/api/invoices/:id/payments/:paymentId',
    requireAuth,
    requireManagerOrOwner,
    async (req: AuthedRequest, res: Response) => {
      const userId = req.user!.workspaceOwnerId;
      const { id: invoiceId, paymentId } = req.params;
      const existing = (await db.get('SELECT * FROM invoices WHERE id = ? AND user_id = ?', invoiceId, userId)) as any;
      if (!existing) return res.status(404).json({ error: 'Invoice not found.' });
      if (!canUserAccessInvoiceRow(req.user!, existing)) {
        return res.status(403).json({ error: 'You only have permission to modify your own invoices.' });
      }

      const targetPayment = (await db.get(
        'SELECT * FROM invoice_payments WHERE id = ? AND invoice_id = ? AND user_id = ?',
        paymentId,
        invoiceId,
        userId
      )) as any;

      const affectedInvoiceIds = new Set<string>([invoiceId]);

      if (targetPayment?.receipt_number && targetPayment.client_id) {
        const siblings = (await db.all(
          'SELECT id, invoice_id FROM invoice_payments WHERE user_id = ? AND client_id = ? AND receipt_number = ?',
          userId,
          targetPayment.client_id,
          targetPayment.receipt_number
        )) as Array<{ id: string; invoice_id: string }>;

        if (siblings.length > 1) {
          for (const sib of siblings) {
            const sibInv = (await db.get(
              'SELECT * FROM invoices WHERE id = ? AND user_id = ?',
              sib.invoice_id,
              userId
            )) as any;
            if (sibInv && !canUserAccessInvoiceRow(req.user!, sibInv)) {
              return res.status(403).json({
                error: 'You do not have permission to reverse all invoices on this combined receipt.',
              });
            }
            if (sibInv) affectedInvoiceIds.add(sib.invoice_id);
          }
        }
      }

      await db.transaction(async (tx) => {
        if (targetPayment?.receipt_number && targetPayment.client_id && affectedInvoiceIds.size > 1) {
          await tx.run(
            'DELETE FROM invoice_payments WHERE user_id = ? AND client_id = ? AND receipt_number = ?',
            userId,
            targetPayment.client_id,
            targetPayment.receipt_number
          );
        } else {
          await tx.run(
            'DELETE FROM invoice_payments WHERE id = ? AND invoice_id = ? AND user_id = ?',
            paymentId,
            invoiceId,
            userId
          );
        }

        for (const invId of affectedInvoiceIds) {
          const invRow = (await tx.get(
            'SELECT id, total_amount, status FROM invoices WHERE id = ? AND user_id = ?',
            invId,
            userId
          )) as any;
          if (!invRow) continue;
          const totalAmount = Math.max(0, roundMoney(Number(invRow.total_amount || 0)));
          const sumRow = (await tx.get(
            'SELECT COALESCE(SUM(amount), 0) AS total_paid FROM invoice_payments WHERE invoice_id = ?',
            invId
          )) as { total_paid?: number } | undefined;
          const nextPaid = Math.min(totalAmount, Math.max(0, roundMoney(Number(sumRow?.total_paid || 0))));
          const nextStatus =
            invRow.status === 'draft'
              ? 'draft'
              : nextPaid >= totalAmount && totalAmount > 0
                ? 'paid'
                : nextPaid > 0
                  ? 'partial'
                  : 'unpaid';

          await tx.run(
            `UPDATE invoices SET paid_amount = ?, status = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?`,
            nextPaid,
            nextStatus,
            invId,
            userId
          );
        }
      });

      const updatedInvoices = await Promise.all(
        Array.from(affectedInvoiceIds).map(async (invId) => {
          const [updated, lines, payments] = await Promise.all([
            db.get('SELECT * FROM invoices WHERE id = ?', invId),
            db.all('SELECT * FROM invoice_line_items WHERE invoice_id = ? ORDER BY sort_order ASC', invId),
            db.all('SELECT * FROM invoice_payments WHERE invoice_id = ? ORDER BY payment_date DESC, created_at DESC', invId),
          ]);
          return mapInvoiceRow(updated, lines, payments);
        })
      );

      const primaryInvoice = updatedInvoices.find((inv) => inv.id === invoiceId) || updatedInvoices[0];
      return res.json({ invoice: primaryInvoice, updatedInvoices });
    }
  );

  app.patch('/api/invoices/:id/template', requireAuth, async (req: AuthedRequest, res: Response) => {
    const templateId = req.body?.templateId;
    if (!VALID_TEMPLATES.has(templateId)) {
      return res.status(400).json({ error: 'Invalid template selection.' });
    }
    const existing = (await db.get('SELECT * FROM invoices WHERE id = ? AND user_id = ?', req.params.id, req.user!.workspaceOwnerId)) as any;
    if (!existing) return res.status(404).json({ error: 'Invoice not found.' });
    if (!canUserAccessInvoiceRow(req.user!, existing)) {
      return res.status(403).json({ error: 'You only have permission to update your own invoices.' });
    }
    await db.run(`UPDATE invoices SET template_id = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?`, templateId, req.params.id, req.user!.workspaceOwnerId);
    return res.json({ ok: true, templateId });
  });

  app.delete('/api/invoices/:id', requireAuth, requireManagerOrOwner, async (req: AuthedRequest, res: Response) => {
    const ownerId = req.user!.workspaceOwnerId;
    const invoiceId = req.params.id;
    const existing = (await db.get('SELECT * FROM invoices WHERE id = ? AND user_id = ?', invoiceId, ownerId)) as any;
    if (!existing) return res.json({ ok: true });
    if (!canUserAccessInvoiceRow(req.user!, existing)) {
      return res.status(403).json({ error: 'You only have permission to delete your own invoices.' });
    }
    await db.transaction(async (tx) => {
      await syncInvoiceInventoryStock(
        tx,
        ownerId,
        invoiceId,
        existing.invoice_number || '',
        existing.issue_date || '',
        false,
        [],
        req.user!.id,
        req.user!.name || '',
        'deleted'
      );
      await tx.run('DELETE FROM invoices WHERE id = ? AND user_id = ?', invoiceId, ownerId);
      await recordTombstone(ownerId, 'invoice', invoiceId, undefined, tx);
    });
    return res.json({ ok: true });
  });

  // --- Public Read-Only Shared Invoice Endpoint (QR Code & Share Link) ---
  app.get('/api/public/invoices/:token', async (req: Request, res: Response) => {
    const token = cleanStr(req.params.token, 64);
    if (!/^[a-zA-Z0-9_-]{12,64}$/.test(token)) {
      return res.status(404).json({ error: 'Invoice not found.' });
    }

    let invRow = (await db.get('SELECT * FROM invoices WHERE share_token = ? LIMIT 1', token)) as any;
    let lineRows: any[] = [];
    let paymentRows: any[] = [];
    let profileRow: any = null;
    let clientRow: any = null;

    if (invRow) {
      [lineRows, paymentRows, profileRow, clientRow] = await Promise.all([
        db.all('SELECT * FROM invoice_line_items WHERE invoice_id = ? ORDER BY sort_order ASC', invRow.id),
        db.all('SELECT * FROM invoice_payments WHERE invoice_id = ? ORDER BY payment_date DESC, created_at DESC', invRow.id),
        db.get(
          'SELECT id, name, address, phone_number, email, tax_id, payment_notes FROM business_profiles WHERE id = ? LIMIT 1',
          invRow.profile_id
        ),
        db.get(
          'SELECT id, name, address, phone_number, email FROM clients WHERE id = ? LIMIT 1',
          invRow.client_id
        ),
      ]);
    } else {
      const pubMatch = await findPublicSupabaseInvoiceByToken(token);
      if (pubMatch) {
        invRow = pubMatch.invoice;
        lineRows = pubMatch.lineItems;
        paymentRows = pubMatch.payments || [];
        profileRow = pubMatch.profile;
        clientRow = pubMatch.client;
      }
    }

    if (!invRow) {
      return res.status(404).json({ error: 'Invoice not found.' });
    }

    const mapped = mapInvoiceRow(invRow, lineRows, paymentRows);
    // Strip internal creator identifiers from public response
    const publicInvoice = {
      ...mapped,
      createdByUserId: '',
      createdByEmail: '',
      createdByName: '',
    };

    return res.json({
      invoice: publicInvoice,
      profile: profileRow
        ? {
            name: profileRow.name || mapped.profileName,
            address: profileRow.address || '',
            phoneNumber: profileRow.phone_number || '',
            email: profileRow.email || '',
            taxId: profileRow.tax_id || '',
            paymentNotes: profileRow.payment_notes || '',
          }
        : null,
      client: clientRow
        ? {
            name: clientRow.name || mapped.clientName,
            address: clientRow.address || '',
            phoneNumber: clientRow.phone_number || '',
            email: clientRow.email || '',
          }
        : null,
    });
  });

  // --- Passwordless Client Portal (Phone Lookup + Business Select + Scoped Statement) ---
  const CLIENT_PORTAL_SIGNING_SECRET =
    (process.env.CLIENT_PORTAL_SECRET || process.env.SESSION_SECRET || '').trim() ||
    crypto.randomBytes(32).toString('hex');

  interface ClientPortalTokenClaims {
    kind: 'select' | 'session';
    source: 'local' | 'supabase_pg' | 'supabase_rest';
    ownerId: string;
    clientId: string;
    exp: number;
  }

  function signClientPortalToken(
    claims: Omit<ClientPortalTokenClaims, 'exp'>,
    ttlMs: number
  ): string {
    const payload: ClientPortalTokenClaims = {
      ...claims,
      exp: Date.now() + ttlMs,
    };
    const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto
      .createHmac('sha256', CLIENT_PORTAL_SIGNING_SECRET)
      .update(body)
      .digest('base64url');
    return `${body}.${sig}`;
  }

  function verifyClientPortalToken(
    rawToken: string,
    expectedKind: 'select' | 'session'
  ): ClientPortalTokenClaims | null {
    const trimmed = String(rawToken || '').trim();
    const dotIdx = trimmed.indexOf('.');
    if (dotIdx <= 0) return null;
    const body = trimmed.slice(0, dotIdx);
    const sig = trimmed.slice(dotIdx + 1);
    if (!body || !sig) return null;

    const expectedSig = crypto
      .createHmac('sha256', CLIENT_PORTAL_SIGNING_SECRET)
      .update(body)
      .digest('base64url');
    const sigBuf = Buffer.from(sig, 'utf8');
    const expBuf = Buffer.from(expectedSig, 'utf8');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }

    try {
      const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
      if (
        !parsed ||
        parsed.kind !== expectedKind ||
        !['local', 'supabase_pg', 'supabase_rest'].includes(parsed.source) ||
        typeof parsed.ownerId !== 'string' ||
        typeof parsed.clientId !== 'string' ||
        !parsed.ownerId ||
        !parsed.clientId ||
        typeof parsed.exp !== 'number' ||
        parsed.exp <= Date.now()
      ) {
        return null;
      }
      return parsed as ClientPortalTokenClaims;
    } catch {
      return null;
    }
  }

  async function findClientPortalMatches(targetPhone: string): Promise<RawClientPortalMatch[]> {
    const matches: RawClientPortalMatch[] = [];
    const seenKeys = new Set<string>();
    const normText = (value: string) =>
      String(value || '')
        .trim()
        .toLowerCase()
        .replace(/\s+/g, ' ');

    const pushMatch = (m: RawClientPortalMatch) => {
      const ownerClientKey = `oc:${m.ownerId}:${m.clientId}`;
      const clientIdKey = m.clientId ? `cid:${m.clientId.trim().toLowerCase()}` : '';
      const normBizName = normText(m.businessName);
      const normBizPhone = normalizeClientPhoneForMatch(m.businessPhone || '');
      const normClientName = normText(m.clientName);
      const identityKey = normBizName
        ? `biz:${normBizName}|${normBizPhone}|${normClientName}`
        : '';

      if (
        seenKeys.has(ownerClientKey) ||
        (clientIdKey && seenKeys.has(clientIdKey)) ||
        (identityKey && seenKeys.has(identityKey))
      ) {
        return;
      }

      seenKeys.add(ownerClientKey);
      if (clientIdKey) seenKeys.add(clientIdKey);
      if (identityKey) seenKeys.add(identityKey);
      matches.push(m);
    };

    // 1. Check Supabase Postgres public schema first (primary cloud source)
    const pgMatches = await findSupabasePgClientPortalMatches(targetPhone);
    for (const m of pgMatches) {
      pushMatch(m);
    }

    // 2. Check Supabase Admin REST API when direct Postgres pool isn't active (cloud priority over local mirror)
    if (pgMatches.length === 0) {
      const admin = getSupabaseAdminClient();
      if (admin) {
        try {
          const { data: sbClients } = await admin
            .from('clients')
            .select('id, user_id, name, address, phone_number')
            .not('phone_number', 'is', null)
            .neq('phone_number', '');
          const matchedSb = (sbClients || []).filter(
            (c: any) => normalizeClientPhoneForMatch(c.phone_number || '') === targetPhone
          );
          if (matchedSb.length > 0) {
            const ownerIds = Array.from(
              new Set(matchedSb.map((c: any) => String(c.user_id || '')).filter(Boolean))
            );
            const { data: sbProfiles } = await admin
              .from('profiles')
              .select('user_id, name, address, phone_number, created_at')
              .in('user_id', ownerIds)
              .order('created_at', { ascending: true });
            const profByOwner = new Map<string, any>();
            for (const p of sbProfiles || []) {
              const uid = String((p as any).user_id || '');
              if (uid && !profByOwner.has(uid)) profByOwner.set(uid, p);
            }
            for (const c of matchedSb as any[]) {
              const uid = String(c.user_id || '');
              const prof = profByOwner.get(uid);
              pushMatch({
                source: 'supabase_rest',
                ownerId: uid,
                clientId: String(c.id),
                clientName: String(c.name || ''),
                businessName: String(prof?.name || 'Business'),
                businessAddress: String(prof?.address || ''),
                businessPhone: String(prof?.phone_number || ''),
              });
            }
          }
        } catch {
          // Ignore Supabase REST fallback error
        }
      }
    }

    // 3. Check local / primary app database (deduplicated against cloud records)
    try {
      const localClients = await db.all<any>(
        `SELECT id, user_id, name, address, phone_number FROM clients WHERE phone_number IS NOT NULL AND phone_number <> ''`
      );
      const matchedLocal = localClients.filter(
        (c) => normalizeClientPhoneForMatch(c.phone_number || '') === targetPhone
      );
      if (matchedLocal.length > 0) {
        const ownerIds = Array.from(new Set(matchedLocal.map((c) => String(c.user_id || '')).filter(Boolean)));
        const profByOwner = new Map<string, any>();
        const userByOwner = new Map<string, any>();
        for (const oid of ownerIds) {
          const [prof, usr] = await Promise.all([
            db.get<any>(
              `SELECT name, address, phone_number FROM business_profiles WHERE user_id = ? ORDER BY created_at ASC LIMIT 1`,
              oid
            ),
            db.get<any>(`SELECT name FROM users WHERE id = ? LIMIT 1`, oid),
          ]);
          if (prof) profByOwner.set(oid, prof);
          if (usr) userByOwner.set(oid, usr);
        }
        for (const c of matchedLocal) {
          const oid = String(c.user_id || '');
          const prof = profByOwner.get(oid);
          const usr = userByOwner.get(oid);
          pushMatch({
            source: 'local',
            ownerId: oid,
            clientId: String(c.id),
            clientName: String(c.name || ''),
            businessName: String(prof?.name || usr?.name || 'Business'),
            businessAddress: String(prof?.address || ''),
            businessPhone: String(prof?.phone_number || ''),
          });
        }
      }
    } catch {
      // Ignore local lookup error if table unavailable
    }

    return matches;
  }

  async function buildClientPortalStatementResponse(
    source: ClientPortalTokenClaims['source'],
    ownerId: string,
    clientId: string
  ) {
    if (source === 'supabase_pg') {
      const data = await loadSupabasePgClientPortalStatement(ownerId, clientId);
      if (!data) return null;
      const mappedProfiles = data.profiles.map((p: any) => ({
        id: String(p.id),
        name: String(p.name || ''),
        address: String(p.address || ''),
        phoneNumber: String(p.phone_number || ''),
        email: String(p.email || ''),
        taxId: String(p.tax_id || ''),
        paymentNotes: String(p.payment_notes || ''),
        createdAt: toIsoTimestamp(p.created_at),
      }));
      const mappedInvoices = data.invoices.map(({ invoice, lineItems, payments }) => {
        const mapped = mapInvoiceRow(invoice, lineItems, payments);
        return {
          ...mapped,
          createdByUserId: '',
          createdByEmail: '',
          createdByName: '',
        };
      });
      const defaultCurrency = VALID_CURRENCIES.has(mappedInvoices[0]?.currency)
        ? mappedInvoices[0].currency
        : 'BDT';
      return {
        client: {
          id: String(data.client.id),
          name: String(data.client.name || ''),
          address: String(data.client.address || ''),
          phoneNumber: String(data.client.phone_number || ''),
          email: String(data.client.email || ''),
          notes: '',
          createdAt: toIsoTimestamp(data.client.created_at),
        },
        profiles: mappedProfiles,
        invoices: mappedInvoices,
        defaultCurrency,
      };
    }

    if (source === 'supabase_rest') {
      const admin = getSupabaseAdminClient();
      if (!admin) return null;
      const [{ data: cliRow }, { data: profRows }, { data: invRows }] = await Promise.all([
        admin
          .from('clients')
          .select('id, name, address, phone_number, email, created_at')
          .eq('id', clientId)
          .eq('user_id', ownerId)
          .maybeSingle(),
        admin
          .from('profiles')
          .select('id, name, address, phone_number, email, tax_id, payment_notes, created_at')
          .eq('user_id', ownerId)
          .order('created_at', { ascending: true }),
        admin
          .from('invoices')
          .select('*')
          .eq('user_id', ownerId)
          .eq('client_id', clientId)
          .neq('status', 'draft')
          .order('issue_date', { ascending: false }),
      ]);
      if (!cliRow) return null;

      const invIds = (invRows || []).map((i: any) => String(i.id));
      let lineRows: any[] = [];
      let payRows: any[] = [];
      if (invIds.length > 0) {
        const [lRes, pRes] = await Promise.all([
          admin
            .from('invoice_line_items')
            .select('*')
            .in('invoice_id', invIds)
            .order('sort_order', { ascending: true }),
          admin
            .from('invoice_payments')
            .select('*')
            .in('invoice_id', invIds)
            .order('payment_date', { ascending: false }),
        ]);
        lineRows = lRes.data || [];
        payRows = pRes.data || [];
      }

      const linesByInv = new Map<string, any[]>();
      for (const ln of lineRows) {
        const list = linesByInv.get(ln.invoice_id) || [];
        list.push(ln);
        linesByInv.set(ln.invoice_id, list);
      }
      const paysByInv = new Map<string, any[]>();
      for (const py of payRows) {
        const list = paysByInv.get(py.invoice_id) || [];
        list.push(py);
        paysByInv.set(py.invoice_id, list);
      }

      const mappedInvoices = (invRows || []).map((inv: any) => {
        const mapped = mapInvoiceRow(inv, linesByInv.get(inv.id) || [], paysByInv.get(inv.id) || []);
        return {
          ...mapped,
          createdByUserId: '',
          createdByEmail: '',
          createdByName: '',
        };
      });
      const defaultCurrency = VALID_CURRENCIES.has(mappedInvoices[0]?.currency)
        ? mappedInvoices[0].currency
        : 'BDT';

      return {
        client: {
          id: String((cliRow as any).id),
          name: String((cliRow as any).name || ''),
          address: String((cliRow as any).address || ''),
          phoneNumber: String((cliRow as any).phone_number || ''),
          email: String((cliRow as any).email || ''),
          notes: '',
          createdAt: toIsoTimestamp((cliRow as any).created_at),
        },
        profiles: (profRows || []).map((p: any) => ({
          id: String(p.id),
          name: String(p.name || ''),
          address: String(p.address || ''),
          phoneNumber: String(p.phone_number || ''),
          email: String(p.email || ''),
          taxId: String(p.tax_id || ''),
          paymentNotes: String(p.payment_notes || ''),
          createdAt: toIsoTimestamp(p.created_at),
        })),
        invoices: mappedInvoices,
        defaultCurrency,
      };
    }

    // Default: local db
    const [cliRow, profRows, ownerRow, invRows] = await Promise.all([
      db.get<any>(
        `SELECT id, name, address, phone_number, email, created_at FROM clients WHERE id = ? AND user_id = ? LIMIT 1`,
        clientId,
        ownerId
      ),
      db.all<any>(
        `SELECT id, name, address, phone_number, email, tax_id, payment_notes, created_at FROM business_profiles WHERE user_id = ? ORDER BY created_at ASC`,
        ownerId
      ),
      db.get<any>(`SELECT default_currency FROM users WHERE id = ? LIMIT 1`, ownerId),
      db.all<any>(
        `SELECT * FROM invoices WHERE user_id = ? AND client_id = ? AND status <> 'draft' ORDER BY issue_date DESC, created_at DESC`,
        ownerId,
        clientId
      ),
    ]);
    if (!cliRow) return null;

    const mappedInvoices = await Promise.all(
      invRows.map(async (inv) => {
        const [lines, pays] = await Promise.all([
          db.all<any>(
            `SELECT * FROM invoice_line_items WHERE invoice_id = ? ORDER BY sort_order ASC`,
            inv.id
          ),
          db.all<any>(
            `SELECT * FROM invoice_payments WHERE invoice_id = ? ORDER BY payment_date DESC, created_at DESC`,
            inv.id
          ),
        ]);
        const mapped = mapInvoiceRow(inv, lines, pays);
        return {
          ...mapped,
          createdByUserId: '',
          createdByEmail: '',
          createdByName: '',
        };
      })
    );

    const ownerCurr = String(ownerRow?.default_currency || '');
    const defaultCurrency = VALID_CURRENCIES.has(ownerCurr)
      ? ownerCurr
      : VALID_CURRENCIES.has(mappedInvoices[0]?.currency)
        ? mappedInvoices[0].currency
        : 'BDT';

    return {
      client: {
        id: String(cliRow.id),
        name: String(cliRow.name || ''),
        address: String(cliRow.address || ''),
        phoneNumber: String(cliRow.phone_number || ''),
        email: String(cliRow.email || ''),
        notes: '',
        createdAt: toIsoTimestamp(cliRow.created_at),
      },
      profiles: profRows.map((p: any) => ({
        id: String(p.id),
        name: String(p.name || ''),
        address: String(p.address || ''),
        phoneNumber: String(p.phone_number || ''),
        email: String(p.email || ''),
        taxId: String(p.tax_id || ''),
        paymentNotes: String(p.payment_notes || ''),
        createdAt: toIsoTimestamp(p.created_at),
      })),
      invoices: mappedInvoices,
      defaultCurrency,
    };
  }

  app.post('/api/public/client-portal/lookup', async (req: Request, res: Response) => {
    const rawPhone = cleanStr(req.body?.phone, 40);
    const normalized = normalizeClientPhoneForMatch(rawPhone);
    if (normalized.length < 7) {
      return res.status(400).json({ error: 'Please enter a valid phone number.' });
    }

    const rawMatches = await findClientPortalMatches(normalized);
    const matches = rawMatches.map((m) => ({
      selectionToken: signClientPortalToken(
        {
          kind: 'select',
          source: m.source,
          ownerId: m.ownerId,
          clientId: m.clientId,
        },
        15 * 60 * 1000
      ),
      clientName: m.clientName,
      businessName: m.businessName,
      businessAddress: m.businessAddress,
      businessPhone: m.businessPhone,
    }));

    return res.json({ matches });
  });

  app.post('/api/public/client-portal/session', async (req: Request, res: Response) => {
    const selectionToken = cleanStr(req.body?.selectionToken, 1024);
    const claims = verifyClientPortalToken(selectionToken, 'select');
    if (!claims) {
      return res.status(401).json({ error: 'Selection expired. Please search your phone number again.' });
    }

    const statement = await buildClientPortalStatementResponse(
      claims.source,
      claims.ownerId,
      claims.clientId
    );
    if (!statement) {
      return res.status(404).json({ error: 'Client account not found.' });
    }

    const sessionToken = signClientPortalToken(
      {
        kind: 'session',
        source: claims.source,
        ownerId: claims.ownerId,
        clientId: claims.clientId,
      },
      12 * 60 * 60 * 1000
    );

    return res.json({ token: sessionToken, statement });
  });

  app.get('/api/public/client-portal/statement', async (req: Request, res: Response) => {
    const authHeader = cleanStr(req.headers.authorization, 1200);
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const claims = verifyClientPortalToken(bearer, 'session');
    if (!claims) {
      return res.status(401).json({ error: 'Client portal session expired. Please sign in again.' });
    }

    const statement = await buildClientPortalStatementResponse(
      claims.source,
      claims.ownerId,
      claims.clientId
    );
    if (!statement) {
      return res.status(404).json({ error: 'Client account not found.' });
    }

    return res.json(statement);
  });

  app.get('/api/public/client-portal/direct/:token', async (req: Request, res: Response) => {
    const portalToken = cleanStr(req.params.token, 80);
    if (!portalToken || !/^[a-zA-Z0-9_-]{12,64}$/.test(portalToken)) {
      return res.status(404).json({ error: 'Invalid or expired client portal link.' });
    }

    let source: 'local' | 'supabase_pg' | 'supabase_rest' | null = null;
    let ownerId = '';
    let clientId = '';

    // 1. Primary cloud Supabase Postgres lookup
    const pgMatch = await findSupabasePgClientByPortalToken(portalToken);
    if (pgMatch && pgMatch.ownerId && pgMatch.clientId) {
      source = 'supabase_pg';
      ownerId = pgMatch.ownerId;
      clientId = pgMatch.clientId;
    }

    // 2. Supabase Admin REST fallback when direct Postgres pool is unavailable
    if (!source) {
      const admin = getSupabaseAdminClient();
      if (admin) {
        try {
          const { data: sbRow } = await admin
            .from('clients')
            .select('id, user_id')
            .eq('portal_token', portalToken)
            .maybeSingle();
          if (sbRow?.id && sbRow?.user_id) {
            source = 'supabase_rest';
            ownerId = String(sbRow.user_id);
            clientId = String(sbRow.id);
          }
        } catch {
          // Ignore REST fallback error
        }
      }
    }

    // 3. Local database lookup
    if (!source) {
      const localRow = (await db.get(
        `SELECT id, user_id FROM clients WHERE portal_token = ? LIMIT 1`,
        portalToken
      )) as { id: string; user_id: string } | undefined;
      if (localRow?.id && localRow?.user_id) {
        source = 'local';
        ownerId = String(localRow.user_id);
        clientId = String(localRow.id);
      }
    }

    if (!source || !ownerId || !clientId) {
      return res.status(404).json({
        error: 'This direct portal link is invalid or has been reset by the business.',
      });
    }

    const statement = await buildClientPortalStatementResponse(source, ownerId, clientId);
    if (!statement) {
      return res.status(404).json({ error: 'Client account not found.' });
    }

    const sessionToken = signClientPortalToken(
      {
        kind: 'session',
        source,
        ownerId,
        clientId,
      },
      12 * 60 * 60 * 1000
    );

    return res.json({ token: sessionToken, statement });
  });

  // --- 100 Bengali Demo Data Seed ---
  app.post('/api/sample-data', requireAuth, requireManagerOrOwner, async (req: AuthedRequest, res: Response) => {
    const userId = req.user!.workspaceOwnerId;
    const currency = VALID_CURRENCIES.has(req.user!.defaultCurrency)
      ? (req.user!.defaultCurrency as 'BDT' | 'USD' | 'EUR' | 'GBP')
      : 'BDT';

    const { generateBengaliDemoDataset } = await import('./src/lib/demoData.ts');
    const dataset = generateBengaliDemoDataset(currency, 100);
    const profileIds = new Map<string, string>();
    const clientIds = new Map<string, string>();
    const itemIds = new Map<string, string>();

    await db.transaction(async (tx) => {
      for (const p of dataset.profiles) {
        const id = generateId('prf');
        profileIds.set(p.key, id);
        await tx.run(
          `INSERT INTO business_profiles (id, user_id, name, address, phone_number, email, tax_id, payment_notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          id, userId, p.name, p.address, p.phoneNumber, p.email, p.taxId, p.paymentNotes
        );
      }

      for (const c of dataset.clients) {
        const id = generateId('cli');
        clientIds.set(c.key, id);
        await tx.run(
          `INSERT INTO clients (id, user_id, name, address, phone_number, email, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          id, userId, c.name, c.address, c.phoneNumber, c.email, c.notes
        );
      }

      for (const it of dataset.items) {
        const id = generateId('itm');
        itemIds.set(it.key, id);
        await tx.run(
          `INSERT INTO catalog_items (
             id, user_id, name, description, unit_price, unit_label,
             sku, category, cost_price, stock_qty, low_stock_alert, track_stock, show_in_invoice
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          id,
          userId,
          it.name,
          it.description,
          it.unitPrice,
          it.unitLabel,
          it.sku || '',
          it.category || '',
          Number(it.costPrice || 0),
          Number(it.stockQty || 0),
          Number(it.lowStockAlert ?? 5),
          it.trackStock ? 1 : 0,
          (it as any).showInInvoice === false ? 0 : 1
        );
      }

      for (const mv of dataset.inventoryMovements || []) {
        const mappedItemId = itemIds.get(mv.itemKey);
        const itemSeed = dataset.items.find((it) => it.key === mv.itemKey);
        if (!mappedItemId || !itemSeed) continue;
        const totalCost = roundMoney(Math.abs(mv.quantityDelta) * Number(mv.unitCost || 0));
        await tx.run(
          `INSERT INTO inventory_movements (
             id, user_id, item_id, item_name, movement_type, quantity_delta, unit_cost, total_cost,
             balance_after, reference_type, reference_id, reference_label, note, movement_date,
             created_by_user_id, created_by_name
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?, ?, ?, ?)`,
          generateId('mov'),
          userId,
          mappedItemId,
          itemSeed.name,
          mv.movementType,
          mv.quantityDelta,
          mv.unitCost,
          totalCost,
          Number(itemSeed.stockQty || 0),
          mappedItemId,
          mv.referenceLabel,
          mv.note,
          mv.movementDate,
          req.user!.id,
          req.user!.name || ''
        );
      }

      for (const ac of dataset.accountingEntries || []) {
        await tx.run(
          `INSERT INTO accounting_entries (
             id, user_id, entry_type, category, title, amount, currency, payment_method,
             entry_date, reference, party_name, note, created_by_user_id, created_by_name
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          generateId('acc'),
          userId,
          ac.entryType,
          ac.category,
          ac.title,
          ac.amount,
          ac.currency,
          ac.paymentMethod,
          ac.entryDate,
          ac.reference,
          ac.partyName,
          ac.note,
          req.user!.id,
          req.user!.name || ''
        );
      }

      for (const inv of dataset.invoices) {
        const invId = generateId('inv');
        const cId = clientIds.get(inv.clientKey)!;
        const pId = profileIds.get(inv.profileKey)!;
        const shareToken = generateShareToken();

        const paidAmt = inv.status === 'paid' ? inv.totalAmount : 0;
        await tx.run(
          `INSERT INTO invoices (
            id, user_id, invoice_number, doc_type, client_id, client_name, profile_id, profile_name,
            issue_date, due_date, currency, status, template_id,
            subtotal, tax_rate, tax_amount, discount_amount, total_amount, paid_amount, notes, share_token
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          invId,
          userId,
          inv.invoiceNumber,
          inv.docType,
          cId,
          inv.clientName,
          pId,
          inv.profileName,
          inv.issueDate,
          inv.dueDate,
          inv.currency,
          inv.status,
          inv.templateId,
          inv.subtotal,
          inv.taxRate,
          inv.taxAmount,
          inv.discountAmount,
          inv.totalAmount,
          paidAmt,
          inv.notes,
          shareToken
        );

        for (let idx = 0; idx < inv.lineItems.length; idx += 1) {
          const li = inv.lineItems[idx];
          await tx.run(
            `INSERT INTO invoice_line_items (id, invoice_id, item_id, name, description, quantity, unit_price, line_total, sort_order)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            generateId('lin'),
            invId,
            itemIds.get(li.itemKey) || null,
            li.name,
            li.description,
            li.quantity,
            li.unitPrice,
            li.lineTotal,
            idx
          );
        }
      }
    });

    return res.status(201).json({
      ok: true,
      counts: {
        profiles: dataset.profiles.length,
        clients: dataset.clients.length,
        items: dataset.items.length,
        invoices: dataset.invoices.length,
      },
    });
  });

  // --- Reset All Workspace Data for Authenticated Owner ---
  app.post('/api/reset-data', requireAuth, requireOwner, async (req: AuthedRequest, res: Response) => {
    const userId = req.user!.workspaceOwnerId;
    await db.transaction(async (tx) => {
      await tx.run('DELETE FROM accounting_entries WHERE user_id = ?', userId);
      await tx.run('DELETE FROM inventory_movements WHERE user_id = ?', userId);
      await tx.run('DELETE FROM invoice_payments WHERE user_id = ?', userId);
      await tx.run(`DELETE FROM invoice_line_items
           WHERE invoice_id IN (SELECT id FROM invoices WHERE user_id = ?)`, userId);
      await tx.run('DELETE FROM invoices WHERE user_id = ?', userId);
      await tx.run('DELETE FROM clients WHERE user_id = ?', userId);
      await tx.run('DELETE FROM business_profiles WHERE user_id = ?', userId);
      await tx.run('DELETE FROM catalog_items WHERE user_id = ?', userId);
      await tx.run('DELETE FROM sync_tombstones WHERE owner_id = ?', userId);
    });
    return res.json({ ok: true });
  });

  // --- Restore JSON Backup for Authenticated Manager or Owner ---
  app.post('/api/backup/restore', requireAuth, requireManagerOrOwner, async (req: AuthedRequest, res: Response) => {
    const userId = req.user!.workspaceOwnerId;
    const rawProfiles = Array.isArray(req.body?.profiles) ? req.body.profiles.slice(0, 500) : [];
    const rawClients = Array.isArray(req.body?.clients) ? req.body.clients.slice(0, 2000) : [];
    const rawItems = Array.isArray(req.body?.items) ? req.body.items.slice(0, 2000) : [];
    const rawInvoices = Array.isArray(req.body?.invoices) ? req.body.invoices.slice(0, 2000) : [];
    const rawMovements = Array.isArray(req.body?.inventoryMovements)
      ? req.body.inventoryMovements.slice(0, 3000)
      : [];
    const rawAccounting = Array.isArray(req.body?.accountingEntries)
      ? req.body.accountingEntries.slice(0, 3000)
      : [];

    if (
      rawProfiles.length === 0 &&
      rawClients.length === 0 &&
      rawItems.length === 0 &&
      rawInvoices.length === 0 &&
      rawAccounting.length === 0
    ) {
      return res.status(400).json({ error: 'Backup file does not contain any records.' });
    }

    const profileIdMap = new Map<string, { id: string; name: string }>();
    const clientIdMap = new Map<string, { id: string; name: string }>();
    const itemIdMap = new Map<string, string>();
    let restoredProfiles = 0;
    let restoredClients = 0;
    let restoredItems = 0;
    let restoredInvoices = 0;

    await db.transaction(async (tx) => {
      for (const p of rawProfiles) {
        const name = cleanStr(p?.name, 140);
        if (!name) continue;
        const newId = generateId('prf');
        const oldId = cleanStr(p?.id, 128);
        if (oldId) profileIdMap.set(oldId, { id: newId, name });
        await tx.run(
          `INSERT INTO business_profiles (id, user_id, name, address, phone_number, email, tax_id, payment_notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          newId,
          userId,
          name,
          cleanStr(p?.address, 400),
          cleanStr(p?.phoneNumber, 40),
          cleanStr(p?.email, 160),
          cleanStr(p?.taxId, 80),
          cleanStr(p?.paymentNotes, 600)
        );
        restoredProfiles += 1;
      }

      for (const c of rawClients) {
        const name = cleanStr(c?.name, 140);
        if (!name) continue;
        const newId = generateId('cli');
        const oldId = cleanStr(c?.id, 128);
        if (oldId) clientIdMap.set(oldId, { id: newId, name });
        await tx.run(
          `INSERT INTO clients (id, user_id, name, address, phone_number, email, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          newId,
          userId,
          name,
          cleanStr(c?.address, 400),
          cleanStr(c?.phoneNumber, 40),
          cleanStr(c?.email, 160),
          cleanStr(c?.notes, 600)
        );
        restoredClients += 1;
      }

      for (const it of rawItems) {
        const name = cleanStr(it?.name, 160);
        if (!name) continue;
        const newId = generateId('itm');
        const oldId = cleanStr(it?.id, 128);
        if (oldId) itemIdMap.set(oldId, newId);
        await tx.run(
          `INSERT INTO catalog_items (
             id, user_id, name, description, unit_price, unit_label,
             sku, category, cost_price, stock_qty, low_stock_alert, track_stock, show_in_invoice
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          newId,
          userId,
          name,
          cleanStr(it?.description, 500),
          cleanNum(it?.unitPrice, 0, 1_000_000_000),
          cleanStr(it?.unitLabel, 40) || 'Unit',
          cleanStr(it?.sku, 80),
          cleanStr(it?.category, 80),
          cleanNum(it?.costPrice, 0, 1_000_000_000),
          cleanNum(it?.stockQty, -1_000_000, 1_000_000_000),
          cleanNum(it?.lowStockAlert ?? 5, 0, 1_000_000),
          it?.trackStock ? 1 : 0,
          it?.showInInvoice === false ? 0 : 1
        );
        restoredItems += 1;
      }

      for (const mv of rawMovements) {
        const mappedItemId = itemIdMap.get(cleanStr(mv?.itemId, 128)) || cleanStr(mv?.itemId, 128);
        if (!mappedItemId) continue;
        await tx.run(
          `INSERT INTO inventory_movements (
             id, user_id, item_id, item_name, movement_type, quantity_delta, unit_cost, total_cost,
             balance_after, reference_type, reference_id, reference_label, note, movement_date,
             created_by_user_id, created_by_name
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          generateId('mov'),
          userId,
          mappedItemId,
          cleanStr(mv?.itemName, 160),
          VALID_MOVEMENT_TYPES.has(mv?.movementType) ? mv.movementType : 'adjustment',
          cleanNum(mv?.quantityDelta, -1_000_000, 1_000_000),
          cleanNum(mv?.unitCost, 0, 1_000_000_000),
          cleanNum(mv?.totalCost, 0, 10_000_000_000),
          cleanNum(mv?.balanceAfter, -1_000_000, 1_000_000_000),
          VALID_REFERENCE_TYPES.has(mv?.referenceType) ? mv.referenceType : 'manual',
          cleanStr(mv?.referenceId, 128),
          cleanStr(mv?.referenceLabel, 120),
          cleanStr(mv?.note, 500),
          cleanStr(mv?.movementDate, 20) || new Date().toISOString().slice(0, 10),
          cleanStr(mv?.createdByUserId, 128),
          cleanStr(mv?.createdByName, 120)
        );
      }

      for (const ac of rawAccounting) {
        const title = cleanStr(ac?.title, 200);
        if (!title) continue;
        await tx.run(
          `INSERT INTO accounting_entries (
             id, user_id, entry_type, category, title, amount, currency, payment_method,
             entry_date, reference, party_name, note, linked_item_id, linked_movement_id,
             created_by_user_id, created_by_name
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          generateId('acc'),
          userId,
          VALID_ACCOUNTING_ENTRY_TYPES.has(ac?.entryType) ? ac.entryType : 'expense',
          cleanStr(ac?.category, 80) || 'General',
          title,
          roundMoney(cleanNum(ac?.amount, 0, 10_000_000_000)),
          VALID_CURRENCIES.has(ac?.currency) ? ac.currency : 'BDT',
          VALID_INVOICE_PAYMENT_METHODS.has(ac?.paymentMethod) ? ac.paymentMethod : 'cash',
          cleanStr(ac?.entryDate, 20) || new Date().toISOString().slice(0, 10),
          cleanStr(ac?.reference, 120),
          cleanStr(ac?.partyName, 140),
          cleanStr(ac?.note, 600),
          itemIdMap.get(cleanStr(ac?.linkedItemId, 128)) || '',
          '',
          cleanStr(ac?.createdByUserId, 128),
          cleanStr(ac?.createdByName, 120)
        );
      }

      for (const inv of rawInvoices) {
        const invoiceNumber = cleanStr(inv?.invoiceNumber, 60);
        const issueDate = cleanStr(inv?.issueDate, 20) || new Date().toISOString().slice(0, 10);
        const dueDate = cleanStr(inv?.dueDate, 20) || issueDate;
        const lines = Array.isArray(inv?.lineItems) ? inv.lineItems : [];
        if (!invoiceNumber || lines.length === 0) continue;

        let mappedClient = clientIdMap.get(cleanStr(inv?.clientId, 128));
        if (!mappedClient) {
          const fallbackClientName = cleanStr(inv?.clientName, 140) || 'Restored Client';
          const fallbackClientId = generateId('cli');
          await tx.run(
            `INSERT INTO clients (id, user_id, name, address, phone_number, email, notes)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            fallbackClientId, userId, fallbackClientName, '', '', '', ''
          );
          mappedClient = { id: fallbackClientId, name: fallbackClientName };
          clientIdMap.set(`fallback_${fallbackClientName}`, mappedClient);
          restoredClients += 1;
        }

        let mappedProfile = profileIdMap.get(cleanStr(inv?.profileId, 128));
        if (!mappedProfile) {
          const fallbackProfileName = cleanStr(inv?.profileName, 140) || 'Restored Business';
          const fallbackProfileId = generateId('prf');
          await tx.run(
            `INSERT INTO business_profiles (id, user_id, name, address, phone_number, email, tax_id, payment_notes)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            fallbackProfileId, userId, fallbackProfileName, '', '', '', '', ''
          );
          mappedProfile = { id: fallbackProfileId, name: fallbackProfileName };
          profileIdMap.set(`fallback_${fallbackProfileName}`, mappedProfile);
          restoredProfiles += 1;
        }

        const cleanedLines = lines
          .map((li: any, idx: number) => {
            const name = cleanStr(li?.name, 160);
            const description = cleanStr(li?.description, 400);
            const quantity = cleanNum(li?.quantity, 0.01, 1_000_000);
            const unitPrice = cleanNum(li?.unitPrice, 0, 1_000_000_000);
            const lineTotal = Math.round(quantity * unitPrice * 100) / 100;
            const mappedItemId = li?.itemId ? itemIdMap.get(cleanStr(li.itemId, 128)) || null : null;
            return { itemId: mappedItemId, name, description, quantity, unitPrice, lineTotal, sortOrder: idx };
          })
          .filter((li: any) => li.name.length > 0);
        if (cleanedLines.length === 0) continue;

        const subtotal =
          Math.round(cleanedLines.reduce((sum: number, li: any) => sum + li.lineTotal, 0) * 100) /
          100;
        const taxRate = cleanNum(inv?.taxRate, 0, 100);
        const taxAmount = Math.round(subtotal * (taxRate / 100) * 100) / 100;
        const discountAmount = cleanNum(inv?.discountAmount, 0, 10_000_000_000);
        const totalAmount = Math.max(0, Math.round((subtotal + taxAmount - discountAmount) * 100) / 100);

        const newInvId = generateId('inv');
        const incomingShare = cleanStr(inv?.shareToken, 64);
        const shareToken = /^[a-zA-Z0-9_-]{12,64}$/.test(incomingShare)
          ? incomingShare
          : generateShareToken();
        const rawStatus = VALID_STATUSES.has(inv?.status) ? inv.status : 'unpaid';
        const rawPayments = Array.isArray(inv?.payments) ? inv.payments : [];
        const sumPayments = roundMoney(
          rawPayments.reduce((acc: number, p: any) => acc + cleanNum(p?.amount, 0, 10_000_000_000), 0)
        );
        const restoredPaidAmount =
          rawPayments.length > 0
            ? Math.min(totalAmount, sumPayments)
            : typeof inv?.paidAmount === 'number'
              ? Math.min(totalAmount, roundMoney(cleanNum(inv.paidAmount, 0, totalAmount)))
              : rawStatus === 'paid'
                ? totalAmount
                : 0;
        const restoredStatus =
          rawStatus === 'draft'
            ? 'draft'
            : restoredPaidAmount >= totalAmount && totalAmount > 0
              ? 'paid'
              : restoredPaidAmount > 0
                ? 'partial'
                : rawStatus === 'paid'
                  ? 'paid'
                  : 'unpaid';

        await tx.run(
          `INSERT INTO invoices (
            id, user_id, invoice_number, doc_type, client_id, client_name, profile_id, profile_name,
            issue_date, due_date, currency, status, template_id,
            subtotal, tax_rate, tax_amount, discount_amount, total_amount, paid_amount, notes, share_token,
            created_by_user_id, created_by_email, created_by_name
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          newInvId,
          userId,
          invoiceNumber,
          VALID_DOC_TYPES.has(inv?.docType) ? inv.docType : 'invoice',
          mappedClient.id,
          mappedClient.name,
          mappedProfile.id,
          mappedProfile.name,
          issueDate,
          dueDate,
          VALID_CURRENCIES.has(inv?.currency) ? inv.currency : 'BDT',
          restoredStatus,
          VALID_TEMPLATES.has(inv?.templateId) ? inv.templateId : 'classic',
          subtotal,
          taxRate,
          taxAmount,
          discountAmount,
          totalAmount,
          restoredPaidAmount,
          cleanStr(inv?.notes, 1000),
          shareToken,
          cleanStr(inv?.createdByUserId, 128),
          normalizeEmail(cleanStr(inv?.createdByEmail, 160)),
          cleanStr(inv?.createdByName, 120)
        );

        for (const li of cleanedLines) {
          await tx.run(
            `INSERT INTO invoice_line_items (id, invoice_id, item_id, name, description, quantity, unit_price, line_total, sort_order)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            generateId('lin'),
            newInvId,
            li.itemId,
            li.name,
            li.description,
            li.quantity,
            li.unitPrice,
            li.lineTotal,
            li.sortOrder
          );
        }

        for (const py of rawPayments) {
          const pyAmt = roundMoney(cleanNum(py?.amount, 0, 10_000_000_000));
          if (pyAmt <= 0) continue;
          await tx.run(
            `INSERT INTO invoice_payments (
               id, invoice_id, user_id, client_id, receipt_number, amount, payment_date, method, reference, note, created_by_user_id, created_by_name
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            generateId('pay'),
            newInvId,
            userId,
            mappedClient.id,
            cleanStr(py?.receiptNumber, 60) || generateReceiptNumber(),
            pyAmt,
            cleanStr(py?.paymentDate, 20) || issueDate,
            VALID_INVOICE_PAYMENT_METHODS.has(py?.method) ? py.method : 'cash',
            cleanStr(py?.reference, 120),
            cleanStr(py?.note, 500),
            cleanStr(py?.createdByUserId, 128),
            cleanStr(py?.createdByName, 120)
          );
        }
        restoredInvoices += 1;
      }
    });
    return res.status(201).json({
      ok: true,
      counts: {
        profiles: restoredProfiles,
        clients: restoredClients,
        items: restoredItems,
        invoices: restoredInvoices,
      },
    });
  });

  // --- Google Drive Auto-Backup Settings & Server Daily Midnight (Asia/Dhaka) Snapshots ---
  function getDhakaDateString(date = new Date()): string {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  }

  function getDhakaCutoffDateString(daysAgo = 30): string {
    return getDhakaDateString(new Date(Date.now() - daysAgo * 86_400_000));
  }

  function mapDriveBackupConfigRow(row: any) {
    return {
      enabled: Boolean(Number(row?.drive_backup_enabled || 0)),
      folderId: typeof row?.drive_folder_id === 'string' ? row.drive_folder_id : '',
      folderName: typeof row?.drive_folder_name === 'string' ? row.drive_folder_name : '',
      accountEmail: typeof row?.drive_account_email === 'string' ? row.drive_account_email : '',
      lastBackupDate:
        typeof row?.drive_last_backup_date === 'string' ? row.drive_last_backup_date : '',
      lastBackupAt: row?.drive_last_backup_at ? toIsoTimestamp(row.drive_last_backup_at) : '',
    };
  }

  function mapDailyBackupMetaRow(row: any) {
    return {
      id: row.id,
      backupDate: row.backup_date,
      invoiceCount: Number(row.invoice_count || 0),
      clientCount: Number(row.client_count || 0),
      profileCount: Number(row.profile_count || 0),
      itemCount: Number(row.item_count || 0),
      driveSyncedAt: row.drive_synced_at ? toIsoTimestamp(row.drive_synced_at) : '',
      createdAt: toIsoTimestamp(row.created_at),
    };
  }

  async function buildWorkspaceBackupPayloadForOwner(ownerId: string, backupDate: string) {
    const [profileRows, clientRows, itemRows, invRows, movementRows, accountingRows] = await Promise.all([
      db.all('SELECT * FROM business_profiles WHERE user_id = ? ORDER BY created_at DESC', ownerId),
      db.all('SELECT * FROM clients WHERE user_id = ? ORDER BY created_at DESC', ownerId),
      db.all('SELECT * FROM catalog_items WHERE user_id = ? ORDER BY created_at DESC', ownerId),
      db.all('SELECT * FROM invoices WHERE user_id = ? ORDER BY issue_date DESC, created_at DESC', ownerId),
      db.all('SELECT * FROM inventory_movements WHERE user_id = ? ORDER BY movement_date DESC, created_at DESC', ownerId),
      db.all('SELECT * FROM accounting_entries WHERE user_id = ? ORDER BY entry_date DESC, created_at DESC', ownerId),
    ]);

    const linesByInvoice = new Map<string, any[]>();
    const paymentsByInvoice = new Map<string, any[]>();
    if (invRows.length > 0) {
      const [allLines, allPayments] = await Promise.all([
        db.all(
          `SELECT ili.*
           FROM invoice_line_items ili
           JOIN invoices i ON i.id = ili.invoice_id
           WHERE i.user_id = ?
           ORDER BY ili.sort_order ASC`,
          ownerId
        ) as Promise<any[]>,
        db.all(
          `SELECT p.*
           FROM invoice_payments p
           JOIN invoices i ON i.id = p.invoice_id
           WHERE i.user_id = ?
           ORDER BY p.payment_date DESC, p.created_at DESC`,
          ownerId
        ) as Promise<any[]>,
      ]);
      for (const ln of allLines) {
        const list = linesByInvoice.get(ln.invoice_id) || [];
        list.push(ln);
        linesByInvoice.set(ln.invoice_id, list);
      }
      for (const py of allPayments) {
        const list = paymentsByInvoice.get(py.invoice_id) || [];
        list.push(py);
        paymentsByInvoice.set(py.invoice_id, list);
      }
    }

    let profiles = profileRows.map(mapProfileRow);
    let clients = clientRows.map(mapClientRow);
    let items = itemRows.map(mapItemRow);
    let invoices = invRows.map((row: any) =>
      mapInvoiceRow(row, linesByInvoice.get(row.id) || [], paymentsByInvoice.get(row.id) || [])
    );
    let inventoryMovements = movementRows.map(mapInventoryMovementRow);
    let accountingEntries = accountingRows.map(mapAccountingEntryRow);

    if (
      profiles.length === 0 &&
      clients.length === 0 &&
      items.length === 0 &&
      invoices.length === 0 &&
      accountingEntries.length === 0
    ) {
      const ownerRow = (await db.get('SELECT firebase_uid FROM users WHERE id = ?', ownerId)) as
        | { firebase_uid?: string }
        | undefined;
      if (ownerRow?.firebase_uid) {
        const pub = await loadPublicSupabaseWorkspaceForOwner(ownerRow.firebase_uid);
        if (
          pub &&
          (pub.profiles.length > 0 ||
            pub.clients.length > 0 ||
            pub.items.length > 0 ||
            pub.invoices.length > 0 ||
            pub.accountingEntries.length > 0)
        ) {
          profiles = pub.profiles;
          clients = pub.clients;
          items = pub.items;
          invoices = pub.invoices;
          inventoryMovements = pub.inventoryMovements;
          accountingEntries = pub.accountingEntries;
        }
      }
    }

    return {
      version: 1,
      backupDate,
      exportedAt: new Date().toISOString(),
      profiles,
      clients,
      items,
      invoices,
      inventoryMovements,
      accountingEntries,
    };
  }

  async function captureDailySnapshotForOwner(
    ownerId: string,
    backupDate = getDhakaDateString(),
    overridePayload?: {
      profiles?: any[];
      clients?: any[];
      items?: any[];
      invoices?: any[];
      inventoryMovements?: any[];
      accountingEntries?: any[];
    } | null
  ) {
    let payload: {
      version: number;
      backupDate: string;
      exportedAt: string;
      profiles: any[];
      clients: any[];
      items: any[];
      invoices: any[];
      inventoryMovements: any[];
      accountingEntries: any[];
    };

    if (
      overridePayload &&
      (Array.isArray(overridePayload.profiles) ||
        Array.isArray(overridePayload.clients) ||
        Array.isArray(overridePayload.items) ||
        Array.isArray(overridePayload.invoices) ||
        Array.isArray(overridePayload.accountingEntries))
    ) {
      payload = {
        version: 1,
        backupDate,
        exportedAt: new Date().toISOString(),
        profiles: Array.isArray(overridePayload.profiles) ? overridePayload.profiles.slice(0, 500) : [],
        clients: Array.isArray(overridePayload.clients) ? overridePayload.clients.slice(0, 2000) : [],
        items: Array.isArray(overridePayload.items) ? overridePayload.items.slice(0, 2000) : [],
        invoices: Array.isArray(overridePayload.invoices) ? overridePayload.invoices.slice(0, 2000) : [],
        inventoryMovements: Array.isArray(overridePayload.inventoryMovements)
          ? overridePayload.inventoryMovements.slice(0, 3000)
          : [],
        accountingEntries: Array.isArray(overridePayload.accountingEntries)
          ? overridePayload.accountingEntries.slice(0, 3000)
          : [],
      };
    } else {
      payload = await buildWorkspaceBackupPayloadForOwner(ownerId, backupDate);
    }

    const payloadJson = JSON.stringify(payload);
    const nowIso = new Date().toISOString();
    const existing = (await db.get(
      'SELECT id, drive_synced_at FROM workspace_daily_backups WHERE owner_id = ? AND backup_date = ?',
      ownerId,
      backupDate
    )) as { id: string; drive_synced_at?: string } | undefined;

    if (existing) {
      await db.run(
        `UPDATE workspace_daily_backups
         SET invoice_count = ?, client_count = ?, profile_count = ?, item_count = ?, payload_json = ?
         WHERE id = ? AND owner_id = ?`,
        payload.invoices.length,
        payload.clients.length,
        payload.profiles.length,
        payload.items.length,
        payloadJson,
        existing.id,
        ownerId
      );
    } else {
      await db.run(
        `INSERT INTO workspace_daily_backups (
          id, owner_id, backup_date, invoice_count, client_count, profile_count, item_count, payload_json, drive_synced_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', ?)`,
        generateId('bkp'),
        ownerId,
        backupDate,
        payload.invoices.length,
        payload.clients.length,
        payload.profiles.length,
        payload.items.length,
        payloadJson,
        nowIso
      );
    }

    await db.run(
      'DELETE FROM workspace_daily_backups WHERE owner_id = ? AND backup_date < ?',
      ownerId,
      getDhakaCutoffDateString(30)
    );

    const row = await db.get(
      `SELECT id, owner_id, backup_date, invoice_count, client_count, profile_count, item_count, drive_synced_at, created_at
       FROM workspace_daily_backups WHERE owner_id = ? AND backup_date = ?`,
      ownerId,
      backupDate
    );
    return {
      snapshot: mapDailyBackupMetaRow(row),
      payload,
    };
  }

  let backupSweepRunning = false;
  async function runDailyMidnightBackupSweep() {
    if (backupSweepRunning) return;
    backupSweepRunning = true;
    try {
      const todayDhaka = getDhakaDateString();
      const pendingOwners = (await db.all(
        `SELECT u.id
         FROM users u
         WHERE u.role = 'owner'
           AND u.drive_backup_enabled = 1
           AND u.status = 'active'
           AND NOT EXISTS (
             SELECT 1
             FROM workspace_daily_backups b
             WHERE b.owner_id = u.id
               AND b.backup_date = ?
           )
         LIMIT 25`,
        todayDhaka
      )) as Array<{ id: string }>;

      for (const owner of pendingOwners) {
        try {
          await captureDailySnapshotForOwner(owner.id, todayDhaka);
        } catch (err) {
          console.warn('[BackupSweep] Failed snapshot for owner', owner.id, err);
        }
      }
    } finally {
      backupSweepRunning = false;
    }
  }

  app.get('/api/backups', requireAuth, requireOwner, async (req: AuthedRequest, res: Response) => {
    const ownerId = req.user!.workspaceOwnerId;
    const [userRow, rows] = await Promise.all([
      db.get(
        `SELECT drive_backup_enabled, drive_folder_id, drive_folder_name, drive_account_email, drive_last_backup_date, drive_last_backup_at
         FROM users WHERE id = ?`,
        ownerId
      ),
      db.all(
        `SELECT id, owner_id, backup_date, invoice_count, client_count, profile_count, item_count, drive_synced_at, created_at
         FROM workspace_daily_backups
         WHERE owner_id = ?
         ORDER BY backup_date DESC
         LIMIT 30`,
        ownerId
      ),
    ]);
    return res.json({
      config: mapDriveBackupConfigRow(userRow),
      todayDate: getDhakaDateString(),
      snapshots: (rows as any[]).map(mapDailyBackupMetaRow),
    });
  });

  app.put(
    '/api/settings/drive-backup',
    requireAuth,
    requireOwner,
    async (req: AuthedRequest, res: Response) => {
      const ownerId = req.user!.workspaceOwnerId;
      const currentRow = (await db.get(
        `SELECT drive_backup_enabled, drive_folder_id, drive_folder_name, drive_account_email, drive_last_backup_date, drive_last_backup_at
         FROM users WHERE id = ?`,
        ownerId
      )) as any;

      const enabled =
        typeof req.body?.enabled === 'boolean'
          ? req.body.enabled
          : Boolean(Number(currentRow?.drive_backup_enabled || 0));
      const folderId =
        typeof req.body?.folderId === 'string'
          ? cleanStr(req.body.folderId, 200)
          : currentRow?.drive_folder_id || '';
      const folderName =
        typeof req.body?.folderName === 'string'
          ? cleanStr(req.body.folderName, 200)
          : currentRow?.drive_folder_name || '';
      const accountEmail =
        typeof req.body?.accountEmail === 'string'
          ? normalizeEmail(cleanStr(req.body.accountEmail, 160))
          : currentRow?.drive_account_email || '';

      await db.run(
        `UPDATE users
         SET drive_backup_enabled = ?, drive_folder_id = ?, drive_folder_name = ?, drive_account_email = ?, updated_at = datetime('now')
         WHERE id = ?`,
        enabled ? 1 : 0,
        folderId,
        folderName,
        accountEmail,
        ownerId
      );

      if (enabled) {
        const todayDhaka = getDhakaDateString();
        const existingToday = await db.get(
          'SELECT id FROM workspace_daily_backups WHERE owner_id = ? AND backup_date = ?',
          ownerId,
          todayDhaka
        );
        if (!existingToday) {
          await captureDailySnapshotForOwner(ownerId, todayDhaka).catch(() => {});
        }
      }

      const updatedRow = await db.get(
        `SELECT drive_backup_enabled, drive_folder_id, drive_folder_name, drive_account_email, drive_last_backup_date, drive_last_backup_at
         FROM users WHERE id = ?`,
        ownerId
      );
      return res.json({ config: mapDriveBackupConfigRow(updatedRow) });
    }
  );

  app.post('/api/backups/snapshot', requireAuth, requireOwner, async (req: AuthedRequest, res: Response) => {
    const ownerId = req.user!.workspaceOwnerId;
    const requestedDate = cleanStr(req.body?.backupDate, 20);
    const backupDate = /^\d{4}-\d{2}-\d{2}$/.test(requestedDate)
      ? requestedDate
      : getDhakaDateString();
    const overridePayload =
      req.body?.payload && typeof req.body.payload === 'object' ? req.body.payload : null;
    const result = await captureDailySnapshotForOwner(ownerId, backupDate, overridePayload);
    return res.status(201).json(result);
  });

  app.get('/api/backups/:id/download', requireAuth, requireOwner, async (req: AuthedRequest, res: Response) => {
    const ownerId = req.user!.workspaceOwnerId;
    const id = cleanStr(req.params.id, 128);
    if (!SAFE_ID_REGEX.test(id)) {
      return res.status(400).json({ error: 'Invalid backup ID.' });
    }
    const row = (await db.get(
      'SELECT * FROM workspace_daily_backups WHERE id = ? AND owner_id = ?',
      id,
      ownerId
    )) as any;
    if (!row) {
      return res.status(404).json({ error: 'Backup snapshot not found.' });
    }
    let payload: any = null;
    try {
      payload = JSON.parse(row.payload_json);
    } catch {
      return res.status(500).json({ error: 'Stored backup payload is corrupted.' });
    }
    return res.json({
      snapshot: mapDailyBackupMetaRow(row),
      payload,
    });
  });

  app.post('/api/backups/:id/mark-synced', requireAuth, requireOwner, async (req: AuthedRequest, res: Response) => {
    const ownerId = req.user!.workspaceOwnerId;
    const id = cleanStr(req.params.id, 128);
    if (!SAFE_ID_REGEX.test(id)) {
      return res.status(400).json({ error: 'Invalid backup ID.' });
    }
    const row = (await db.get(
      'SELECT id, backup_date FROM workspace_daily_backups WHERE id = ? AND owner_id = ?',
      id,
      ownerId
    )) as { id: string; backup_date: string } | undefined;
    if (!row) {
      return res.status(404).json({ error: 'Backup snapshot not found.' });
    }

    const nowIso = new Date().toISOString();
    await db.run(
      'UPDATE workspace_daily_backups SET drive_synced_at = ? WHERE id = ? AND owner_id = ?',
      nowIso,
      id,
      ownerId
    );
    await db.run(
      `UPDATE users
       SET drive_last_backup_date = CASE WHEN drive_last_backup_date < ? THEN ? ELSE drive_last_backup_date END,
           drive_last_backup_at = ?,
           updated_at = datetime('now')
       WHERE id = ?`,
      row.backup_date,
      row.backup_date,
      nowIso,
      ownerId
    );

    const [updatedUserRow, updatedSnapshotRow] = await Promise.all([
      db.get(
        `SELECT drive_backup_enabled, drive_folder_id, drive_folder_name, drive_account_email, drive_last_backup_date, drive_last_backup_at
         FROM users WHERE id = ?`,
        ownerId
      ),
      db.get(
        `SELECT id, owner_id, backup_date, invoice_count, client_count, profile_count, item_count, drive_synced_at, created_at
         FROM workspace_daily_backups WHERE id = ? AND owner_id = ?`,
        id,
        ownerId
      ),
    ]);

    return res.json({
      ok: true,
      config: mapDriveBackupConfigRow(updatedUserRow),
      snapshot: mapDailyBackupMetaRow(updatedSnapshotRow),
    });
  });

  // Global Express error handler so async route errors return sanitized JSON without crashing
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const safeMsg = String(err?.message || 'Unexpected error').replace(
      /postgres(?:ql)?:\/\/[^\s'"]+/gi,
      'postgresql://***'
    );
    console.error('[Server Error]', safeMsg);
    if (res.headersSent) return;
    res.status(500).json({ error: 'Internal server error. Please try again.' });
  });

  // --- Vite Middleware / Static Serving ---
  const isProduction =
    process.env.NODE_ENV === 'production' ||
    process.env.RENDER === 'true' ||
    Boolean(process.env.RAILWAY_ENVIRONMENT || process.env.FLY_APP_NAME);

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      '/assets',
      express.static(path.join(distDir, 'assets'), {
        maxAge: '1y',
        immutable: true,
      })
    );
    app.use(
      express.static(distDir, {
        maxAge: '1h',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // --- Real-Time Workspace Presence WebSocket (/ws/presence) ---
  const wss = new WebSocketServer({ noServer: true });
  const socketToConn = new Map<WebSocket, PresenceConnection>();

  httpServer.on('upgrade', (req, socket, head) => {
    try {
      const host = req.headers.host || 'localhost';
      const url = new URL(req.url || '/', `http://${host}`);
      if (url.pathname !== '/ws/presence') {
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', async (ws: WebSocket, req: http.IncomingMessage) => {
    const bindAuthedUser = (user: AuthedUser, sessionTokenHash = '') => {
      const prev = socketToConn.get(ws);
      if (prev) {
        detachPresenceConnection(prev);
      }
      const conn: PresenceConnection = {
        ws,
        workspaceOwnerId: user.workspaceOwnerId,
        userId: user.id,
        name: user.name,
        role: user.role,
        sessionTokenHash,
        lastPongAt: Date.now(),
      };
      socketToConn.set(ws, conn);
      attachPresenceConnection(conn);
    };

    // Attempt immediate session cookie authentication on handshake
    const cookieToken = parseCookie(req.headers.cookie, SESSION_COOKIE_NAME);
    if (cookieToken) {
      const resolved = await resolveActiveUserBySessionToken(cookieToken.trim());
      if (resolved.status === 'ok') {
        bindAuthedUser(resolved.user, hashToken(cookieToken.trim()));
      }
    }

    ws.on('pong', () => {
      const conn = socketToConn.get(ws);
      if (conn) conn.lastPongAt = Date.now();
    });

    ws.on('message', async (rawData) => {
      const conn = socketToConn.get(ws);
      if (conn) conn.lastPongAt = Date.now();

      let msg: any;
      try {
        msg = JSON.parse(rawData.toString());
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'ping') {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'pong' }));
        }
        return;
      }

      if (msg.type === 'logout') {
        const current = socketToConn.get(ws);
        if (current) {
          socketToConn.delete(ws);
          detachPresenceConnection(current);
        }
        try {
          ws.close(1000, 'Signed out');
        } catch {
          // ignore
        }
        return;
      }

      if (msg.type === 'auth') {
        const token = typeof msg.token === 'string' ? msg.token.trim() : '';
        if (token) {
          const resolved = await resolveActiveUserBySessionToken(token);
          if (resolved.status === 'ok') {
            bindAuthedUser(resolved.user, hashToken(token));
            return;
          }
        }

        const accessToken =
          typeof msg.accessToken === 'string'
            ? msg.accessToken.trim()
            : typeof msg.idToken === 'string'
              ? msg.idToken.trim()
              : '';
        if (accessToken) {
          try {
            const verified = await verifySupabaseAccessToken(accessToken);
            if (!verified) return;
            const email = normalizeEmail(verified.email);
            const row = (await db.get(`SELECT u.*, o.name AS owner_name,
                        o.default_currency AS owner_default_currency,
                        o.default_template AS owner_default_template,
                        o.invoice_prefix AS owner_invoice_prefix,
                        o.default_tax_rate AS owner_default_tax_rate,
                        o.whatsapp_message_template AS owner_whatsapp_message_template
                 FROM users u
                 LEFT JOIN users o ON o.id = COALESCE(NULLIF(u.workspace_owner_id, ''), u.id)
                 WHERE (u.firebase_uid = ? AND u.firebase_uid != '')
                    OR (LOWER(u.email) = ? AND u.email != '')
                 ORDER BY CASE WHEN u.status = 'active' THEN 0 ELSE 1 END,
                          CASE WHEN u.role != 'owner' THEN 0 ELSE 1 END
                 LIMIT 1`, verified.uid, email)) as any;

            if (row && normalizeStatus(row.status) === 'active') {
              bindAuthedUser(mapUserAccountRow(row));
            }
          } catch {
            // Invalid Supabase token; ignore silently
          }
        }
      }
    });

    ws.on('close', () => {
      const current = socketToConn.get(ws);
      if (current) {
        socketToConn.delete(ws);
        detachPresenceConnection(current);
      }
    });

    ws.on('error', () => {
      const current = socketToConn.get(ws);
      if (current) {
        socketToConn.delete(ws);
        detachPresenceConnection(current);
      }
    });
  });

  const presenceSweepTimer = setInterval(() => {
    const now = Date.now();
    for (const [ws, conn] of socketToConn.entries()) {
      if (ws.readyState !== WebSocket.OPEN || now - conn.lastPongAt > 65_000) {
        socketToConn.delete(ws);
        detachPresenceConnection(conn);
        try {
          ws.terminate();
        } catch {
          // ignore
        }
      } else {
        try {
          ws.ping();
        } catch {
          // ignore
        }
      }
    }
  }, 25_000);
  presenceSweepTimer.unref();

  const startupBackupTimer = setTimeout(() => {
    void runDailyMidnightBackupSweep().catch(() => {});
  }, 10_000);
  startupBackupTimer.unref();

  const dailyBackupSweepTimer = setInterval(() => {
    void runDailyMidnightBackupSweep().catch(() => {});
  }, 15 * 60 * 1000);
  dailyBackupSweepTimer.unref();

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Invoice Maker server running on http://0.0.0.0:${PORT}`);
  });
}

process.on('unhandledRejection', (reason: unknown) => {
  const msg = String((reason as any)?.message || reason || 'Unhandled rejection').replace(
    /postgres(?:ql)?:\/\/[^\s'"]+/gi,
    'postgresql://***'
  );
  console.error('[Server UnhandledRejection]', msg);
});

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

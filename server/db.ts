import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const { Pool, types } = pg;

// Return PostgreSQL BIGINT (COUNT(*)) and NUMERIC values as JS numbers, matching SQLite behavior
types.setTypeParser(20, (val: string) => Number(val));
types.setTypeParser(1700, (val: string) => Number(val));

export interface DbClient {
  get<T = Record<string, any>>(sql: string, ...params: unknown[]): Promise<T | undefined>;
  all<T = Record<string, any>>(sql: string, ...params: unknown[]): Promise<T[]>;
  run(sql: string, ...params: unknown[]): Promise<{ changes: number }>;
  exec(sql: string): Promise<void>;
}

export interface UnifiedDb extends DbClient {
  readonly driver: 'postgres' | 'sqlite';
  transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T>;
}

export interface DatabaseStatus {
  driver: 'postgres' | 'sqlite';
  databaseUrlConfigured: boolean;
  postgresConnected: boolean;
  publicTablesReady: boolean;
  error: string;
}

const APP_TABLES = new Set([
  'users',
  'sessions',
  'business_profiles',
  'clients',
  'catalog_items',
  'invoices',
  'invoice_line_items',
  'invoice_payments',
  'inventory_movements',
  'accounting_entries',
  'sync_tombstones',
  'saas_plans',
  'store_subscriptions',
  'payment_requests',
  'super_admins',
  'platform_settings',
  'workspace_daily_backups',
]);

function sanitizeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Unknown database error');
  return raw.replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, 'postgresql://***').slice(0, 260);
}

/**
 * Translates portable SQL (with ? placeholders and datetime('now')) to PostgreSQL syntax
 * with $1..$N parameters and invoice_app.<table_name> qualification, safely skipping string literals.
 */
function translateSqlForPostgres(sql: string): string {
  // Split SQL into string-literal and non-literal segments so literals are never touched
  const segments: Array<{ isLiteral: boolean; text: string }> = [];
  let i = 0;
  let buf = '';
  while (i < sql.length) {
    if (sql[i] === "'") {
      if (buf) {
        segments.push({ isLiteral: false, text: buf });
        buf = '';
      }
      let lit = "'";
      i += 1;
      while (i < sql.length) {
        if (sql[i] === "'" && sql[i + 1] === "'") {
          lit += "''";
          i += 2;
        } else if (sql[i] === "'") {
          lit += "'";
          i += 1;
          break;
        } else {
          lit += sql[i];
          i += 1;
        }
      }
      segments.push({ isLiteral: true, text: lit });
    } else {
      buf += sql[i];
      i += 1;
    }
  }
  if (buf) {
    segments.push({ isLiteral: false, text: buf });
  }

  // First replace datetime('now') across adjacent non-literal + 'now' literal + )
  const merged: Array<{ isLiteral: boolean; text: string }> = [];
  for (let s = 0; s < segments.length; s += 1) {
    const cur = segments[s];
    const next = segments[s + 1];
    const after = segments[s + 2];
    if (
      !cur.isLiteral &&
      next?.isLiteral &&
      next.text.toLowerCase() === "'now'" &&
      after &&
      !after.isLiteral &&
      /datetime\s*\(\s*$/i.test(cur.text) &&
      /^\s*\)/.test(after.text)
    ) {
      merged.push({
        isLiteral: false,
        text: cur.text.replace(
          /datetime\s*\(\s*$/i,
          "to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')"
        ),
      });
      segments[s + 2] = {
        isLiteral: false,
        text: after.text.replace(/^\s*\)/, ''),
      };
      s += 1; // skip the 'now' literal
      continue;
    }
    merged.push(cur);
  }

  let paramIndex = 0;
  const tableRegex = new RegExp(
    `\\b(FROM|JOIN|INTO|UPDATE|REFERENCES)\\s+(${Array.from(APP_TABLES).join('|')})\\b`,
    'gi'
  );

  return merged
    .map((seg) => {
      if (seg.isLiteral) return seg.text;
      let out = seg.text.replace(tableRegex, (_m, kw: string, tbl: string) => {
        return `${kw} invoice_app.${tbl.toLowerCase()}`;
      });
      out = out.replace(/\?/g, () => {
        paramIndex += 1;
        return `$${paramIndex}`;
      });
      return out;
    })
    .join('');
}

let activeDriver: 'postgres' | 'sqlite' = 'sqlite';
let pgPool: pg.Pool | null = null;
let sqliteInstance: Database.Database | null = null;
let sqliteTxTail: Promise<void> = Promise.resolve();
let postgresError = '';
let publicTablesReady = false;

function getSqliteInstance(): Database.Database {
  if (sqliteInstance) return sqliteInstance;

  const dataDir = path.resolve(process.cwd(), 'data');
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  const dbPath = path.join(dataDir, 'invoice_maker.db');
  const inst = new Database(dbPath);
  try {
    inst.pragma('wal_checkpoint(TRUNCATE)');
  } catch {
    // Ignore if database is not currently in WAL mode
  }
  inst.pragma('journal_mode = DELETE');
  inst.pragma('synchronous = FULL');
  inst.pragma('foreign_keys = ON');
  inst.pragma('cache_size = -16000');
  inst.pragma('temp_store = MEMORY');

  bootstrapSqliteSchema(inst);
  sqliteInstance = inst;
  return inst;
}

function bootstrapSqliteSchema(sqlite: Database.Database) {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      mobile_number TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      default_currency TEXT NOT NULL DEFAULT 'BDT',
      default_template TEXT NOT NULL DEFAULT 'classic',
      invoice_prefix TEXT NOT NULL DEFAULT 'INV-',
      default_tax_rate REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS business_profiles (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      address TEXT NOT NULL DEFAULT '',
      phone_number TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      tax_id TEXT NOT NULL DEFAULT '',
      payment_notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS clients (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      address TEXT NOT NULL DEFAULT '',
      phone_number TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      portal_token TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS catalog_items (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      unit_price REAL NOT NULL DEFAULT 0,
      unit_label TEXT NOT NULL DEFAULT 'Unit',
      sku TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT '',
      cost_price REAL NOT NULL DEFAULT 0,
      stock_qty REAL NOT NULL DEFAULT 0,
      low_stock_alert REAL NOT NULL DEFAULT 5,
      track_stock INTEGER NOT NULL DEFAULT 0,
      show_in_invoice INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS invoices (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      invoice_number TEXT NOT NULL,
      doc_type TEXT NOT NULL DEFAULT 'invoice',
      client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
      client_name TEXT NOT NULL,
      profile_id TEXT NOT NULL REFERENCES business_profiles(id) ON DELETE RESTRICT,
      profile_name TEXT NOT NULL,
      issue_date TEXT NOT NULL,
      due_date TEXT NOT NULL,
      currency TEXT NOT NULL DEFAULT 'BDT',
      status TEXT NOT NULL DEFAULT 'unpaid',
      template_id TEXT NOT NULL DEFAULT 'classic',
      subtotal REAL NOT NULL DEFAULT 0,
      tax_rate REAL NOT NULL DEFAULT 0,
      tax_amount REAL NOT NULL DEFAULT 0,
      discount_amount REAL NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL DEFAULT 0,
      paid_amount REAL NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS invoice_line_items (
      id TEXT PRIMARY KEY,
      invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      item_id TEXT,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      quantity REAL NOT NULL DEFAULT 1,
      unit_price REAL NOT NULL DEFAULT 0,
      line_total REAL NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS invoice_payments (
      id TEXT PRIMARY KEY,
      invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      client_id TEXT NOT NULL DEFAULT '',
      receipt_number TEXT NOT NULL,
      amount REAL NOT NULL DEFAULT 0,
      payment_date TEXT NOT NULL,
      method TEXT NOT NULL DEFAULT 'cash',
      reference TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      created_by_user_id TEXT NOT NULL DEFAULT '',
      created_by_name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_profiles_user ON business_profiles(user_id);
    CREATE INDEX IF NOT EXISTS idx_clients_user ON clients(user_id);
    CREATE INDEX IF NOT EXISTS idx_items_user ON catalog_items(user_id);
    CREATE INDEX IF NOT EXISTS idx_invoices_user ON invoices(user_id);
    CREATE INDEX IF NOT EXISTS idx_line_items_invoice ON invoice_line_items(invoice_id);
    CREATE INDEX IF NOT EXISTS idx_invoice_payments_invoice ON invoice_payments(invoice_id, payment_date DESC, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_invoice_payments_user_client ON invoice_payments(user_id, client_id, payment_date DESC);
  `);

  const existingUserCols = new Set(
    (sqlite.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!existingUserCols.has('email')) {
    sqlite.exec(`ALTER TABLE users ADD COLUMN email TEXT NOT NULL DEFAULT ''`);
  }
  if (!existingUserCols.has('role')) {
    sqlite.exec(`ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'owner'`);
  }
  if (!existingUserCols.has('workspace_owner_id')) {
    sqlite.exec(`ALTER TABLE users ADD COLUMN workspace_owner_id TEXT NOT NULL DEFAULT ''`);
  }
  if (!existingUserCols.has('status')) {
    sqlite.exec(`ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'active'`);
  }
  if (!existingUserCols.has('firebase_uid')) {
    sqlite.exec(`ALTER TABLE users ADD COLUMN firebase_uid TEXT NOT NULL DEFAULT ''`);
  }
  if (!existingUserCols.has('data_scope')) {
    sqlite.exec(`ALTER TABLE users ADD COLUMN data_scope TEXT NOT NULL DEFAULT 'all'`);
  }
  if (!existingUserCols.has('whatsapp_message_template')) {
    sqlite.exec(`ALTER TABLE users ADD COLUMN whatsapp_message_template TEXT NOT NULL DEFAULT ''`);
  }
  if (!existingUserCols.has('drive_backup_enabled')) {
    sqlite.exec(`ALTER TABLE users ADD COLUMN drive_backup_enabled INTEGER NOT NULL DEFAULT 0`);
  }
  if (!existingUserCols.has('drive_folder_id')) {
    sqlite.exec(`ALTER TABLE users ADD COLUMN drive_folder_id TEXT NOT NULL DEFAULT ''`);
  }
  if (!existingUserCols.has('drive_folder_name')) {
    sqlite.exec(`ALTER TABLE users ADD COLUMN drive_folder_name TEXT NOT NULL DEFAULT ''`);
  }
  if (!existingUserCols.has('drive_account_email')) {
    sqlite.exec(`ALTER TABLE users ADD COLUMN drive_account_email TEXT NOT NULL DEFAULT ''`);
  }
  if (!existingUserCols.has('drive_last_backup_date')) {
    sqlite.exec(`ALTER TABLE users ADD COLUMN drive_last_backup_date TEXT NOT NULL DEFAULT ''`);
  }
  if (!existingUserCols.has('drive_last_backup_at')) {
    sqlite.exec(`ALTER TABLE users ADD COLUMN drive_last_backup_at TEXT NOT NULL DEFAULT ''`);
  }

  const existingInvoiceCols = new Set(
    (sqlite.prepare('PRAGMA table_info(invoices)').all() as Array<{ name: string }>).map(
      (c) => c.name
    )
  );
  if (!existingInvoiceCols.has('created_by_user_id')) {
    sqlite.exec(`ALTER TABLE invoices ADD COLUMN created_by_user_id TEXT NOT NULL DEFAULT ''`);
  }
  if (!existingInvoiceCols.has('created_by_email')) {
    sqlite.exec(`ALTER TABLE invoices ADD COLUMN created_by_email TEXT NOT NULL DEFAULT ''`);
  }
  if (!existingInvoiceCols.has('created_by_name')) {
    sqlite.exec(`ALTER TABLE invoices ADD COLUMN created_by_name TEXT NOT NULL DEFAULT ''`);
  }
  if (!existingInvoiceCols.has('share_token')) {
    sqlite.exec(`ALTER TABLE invoices ADD COLUMN share_token TEXT NOT NULL DEFAULT ''`);
  }
  if (!existingInvoiceCols.has('paid_amount')) {
    sqlite.exec(`ALTER TABLE invoices ADD COLUMN paid_amount REAL NOT NULL DEFAULT 0`);
  }
  sqlite.exec(`
    UPDATE invoices
    SET paid_amount = total_amount
    WHERE status = 'paid'
      AND paid_amount = 0
      AND total_amount > 0
      AND NOT EXISTS (SELECT 1 FROM invoice_payments p WHERE p.invoice_id = invoices.id);
  `);
  sqlite.exec(`CREATE INDEX IF NOT EXISTS idx_invoices_share_token ON invoices(share_token)`);
  const missingTokens = sqlite
    .prepare(`SELECT id FROM invoices WHERE share_token IS NULL OR share_token = ''`)
    .all() as Array<{ id: string }>;
  if (missingTokens.length > 0) {
    const updStmt = sqlite.prepare(`UPDATE invoices SET share_token = ? WHERE id = ?`);
    for (const row of missingTokens) {
      updStmt.run(generateShareToken(), row.id);
    }
  }

  const existingClientCols = new Set(
    (sqlite.prepare('PRAGMA table_info(clients)').all() as Array<{ name: string }>).map(
      (c) => c.name
    )
  );
  if (!existingClientCols.has('portal_token')) {
    sqlite.exec(`ALTER TABLE clients ADD COLUMN portal_token TEXT NOT NULL DEFAULT ''`);
  }
  sqlite.exec(`CREATE INDEX IF NOT EXISTS idx_clients_portal_token ON clients(portal_token)`);
  const missingClientTokens = sqlite
    .prepare(`SELECT id FROM clients WHERE portal_token IS NULL OR portal_token = ''`)
    .all() as Array<{ id: string }>;
  if (missingClientTokens.length > 0) {
    const updCliStmt = sqlite.prepare(`UPDATE clients SET portal_token = ? WHERE id = ?`);
    for (const row of missingClientTokens) {
      updCliStmt.run(generateShareToken(), row.id);
    }
  }

  const existingSessionCols = new Set(
    (sqlite.prepare('PRAGMA table_info(sessions)').all() as Array<{ name: string }>).map(
      (c) => c.name
    )
  );
  if (!existingSessionCols.has('impersonated_owner_id')) {
    sqlite.exec(`ALTER TABLE sessions ADD COLUMN impersonated_owner_id TEXT NOT NULL DEFAULT ''`);
  }

  const existingItemCols = new Set(
    (sqlite.prepare('PRAGMA table_info(catalog_items)').all() as Array<{ name: string }>).map(
      (c) => c.name
    )
  );
  if (!existingItemCols.has('sku')) {
    sqlite.exec(`ALTER TABLE catalog_items ADD COLUMN sku TEXT NOT NULL DEFAULT ''`);
  }
  if (!existingItemCols.has('category')) {
    sqlite.exec(`ALTER TABLE catalog_items ADD COLUMN category TEXT NOT NULL DEFAULT ''`);
  }
  if (!existingItemCols.has('cost_price')) {
    sqlite.exec(`ALTER TABLE catalog_items ADD COLUMN cost_price REAL NOT NULL DEFAULT 0`);
  }
  if (!existingItemCols.has('stock_qty')) {
    sqlite.exec(`ALTER TABLE catalog_items ADD COLUMN stock_qty REAL NOT NULL DEFAULT 0`);
  }
  if (!existingItemCols.has('low_stock_alert')) {
    sqlite.exec(`ALTER TABLE catalog_items ADD COLUMN low_stock_alert REAL NOT NULL DEFAULT 5`);
  }
  if (!existingItemCols.has('track_stock')) {
    sqlite.exec(`ALTER TABLE catalog_items ADD COLUMN track_stock INTEGER NOT NULL DEFAULT 0`);
  }
  if (!existingItemCols.has('show_in_invoice')) {
    sqlite.exec(`ALTER TABLE catalog_items ADD COLUMN show_in_invoice INTEGER NOT NULL DEFAULT 1`);
  }

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS inventory_movements (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      item_id TEXT NOT NULL,
      item_name TEXT NOT NULL DEFAULT '',
      movement_type TEXT NOT NULL DEFAULT 'adjustment',
      quantity_delta REAL NOT NULL DEFAULT 0,
      unit_cost REAL NOT NULL DEFAULT 0,
      total_cost REAL NOT NULL DEFAULT 0,
      balance_after REAL NOT NULL DEFAULT 0,
      reference_type TEXT NOT NULL DEFAULT 'manual',
      reference_id TEXT NOT NULL DEFAULT '',
      reference_label TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      movement_date TEXT NOT NULL,
      created_by_user_id TEXT NOT NULL DEFAULT '',
      created_by_name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_inventory_movements_user_date ON inventory_movements(user_id, movement_date DESC, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_inventory_movements_item ON inventory_movements(user_id, item_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_inventory_movements_ref ON inventory_movements(user_id, reference_type, reference_id);

    CREATE TABLE IF NOT EXISTS accounting_entries (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      entry_type TEXT NOT NULL DEFAULT 'expense',
      category TEXT NOT NULL DEFAULT 'General',
      title TEXT NOT NULL,
      amount REAL NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'BDT',
      payment_method TEXT NOT NULL DEFAULT 'cash',
      entry_date TEXT NOT NULL,
      reference TEXT NOT NULL DEFAULT '',
      party_name TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      linked_item_id TEXT NOT NULL DEFAULT '',
      linked_movement_id TEXT NOT NULL DEFAULT '',
      created_by_user_id TEXT NOT NULL DEFAULT '',
      created_by_name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_accounting_entries_user_date ON accounting_entries(user_id, entry_date DESC, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_accounting_entries_type ON accounting_entries(user_id, entry_type, entry_date DESC);
  `);

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS sync_tombstones (
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      deleted_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (owner_id, entity_type, entity_id)
    );

    CREATE TABLE IF NOT EXISTS saas_plans (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      price_bdt REAL NOT NULL DEFAULT 0,
      monthly_invoice_limit INTEGER NULL,
      staff_limit INTEGER NULL,
      profile_limit INTEGER NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS store_subscriptions (
      owner_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      plan_id TEXT NOT NULL DEFAULT 'free' REFERENCES saas_plans(id),
      requested_plan_id TEXT NOT NULL DEFAULT 'free',
      approval_status TEXT NOT NULL DEFAULT 'pending_approval',
      monthly_invoice_limit_override INTEGER NULL,
      staff_limit_override INTEGER NULL,
      billing_cycle_start TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT NOT NULL DEFAULT '',
      approved_by TEXT NOT NULL DEFAULT '',
      approved_at TEXT NOT NULL DEFAULT '',
      admin_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS payment_requests (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      owner_name TEXT NOT NULL DEFAULT '',
      owner_email TEXT NOT NULL DEFAULT '',
      owner_mobile TEXT NOT NULL DEFAULT '',
      requested_plan_id TEXT NOT NULL DEFAULT 'pro',
      payment_method TEXT NOT NULL DEFAULT 'bkash',
      sender_number TEXT NOT NULL DEFAULT '',
      transaction_id TEXT NOT NULL DEFAULT '',
      amount_bdt REAL NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      admin_note TEXT NOT NULL DEFAULT '',
      reviewed_by TEXT NOT NULL DEFAULT '',
      reviewed_at TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS super_admins (
      email TEXT PRIMARY KEY,
      mobile_number TEXT NOT NULL DEFAULT '',
      is_root INTEGER NOT NULL DEFAULT 0,
      added_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS platform_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS workspace_daily_backups (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      backup_date TEXT NOT NULL,
      invoice_count INTEGER NOT NULL DEFAULT 0,
      client_count INTEGER NOT NULL DEFAULT 0,
      profile_count INTEGER NOT NULL DEFAULT 0,
      item_count INTEGER NOT NULL DEFAULT 0,
      payload_json TEXT NOT NULL,
      drive_synced_at TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(owner_id, backup_date)
    );
    CREATE INDEX IF NOT EXISTS idx_daily_backups_owner_date ON workspace_daily_backups(owner_id, backup_date DESC);

    UPDATE users SET workspace_owner_id = id WHERE workspace_owner_id = '';
    UPDATE users SET data_scope = 'all' WHERE role = 'owner' OR data_scope NOT IN ('all', 'own');
    CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
    CREATE INDEX IF NOT EXISTS idx_users_workspace ON users(workspace_owner_id);
    CREATE INDEX IF NOT EXISTS idx_users_firebase_uid ON users(firebase_uid);
    CREATE INDEX IF NOT EXISTS idx_invoices_created_by_email ON invoices(created_by_email);
    CREATE INDEX IF NOT EXISTS idx_sync_tombstones_owner ON sync_tombstones(owner_id);
    CREATE INDEX IF NOT EXISTS idx_payment_requests_owner ON payment_requests(owner_id);
    CREATE INDEX IF NOT EXISTS idx_payment_requests_status ON payment_requests(status);
    CREATE INDEX IF NOT EXISTS idx_invoices_user_date ON invoices(user_id, issue_date DESC, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_invoices_user_client_date ON invoices(user_id, client_id, issue_date DESC);
    CREATE INDEX IF NOT EXISTS idx_invoices_user_status_date ON invoices(user_id, status, issue_date DESC);
    CREATE INDEX IF NOT EXISTS idx_invoices_user_updated ON invoices(user_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_invoices_user_created ON invoices(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_profiles_user_created ON business_profiles(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_profiles_user_updated ON business_profiles(user_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_clients_user_created ON clients(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_clients_user_updated ON clients(user_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_items_user_created ON catalog_items(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_items_user_updated ON catalog_items(user_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_accounting_entries_user_updated ON accounting_entries(user_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_inventory_movements_user_created ON inventory_movements(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_sync_tombstones_owner_deleted ON sync_tombstones(owner_id, deleted_at DESC);
    CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_line_items_invoice_sort ON invoice_line_items(invoice_id, sort_order);
    CREATE INDEX IF NOT EXISTS idx_invoice_payments_user_date ON invoice_payments(user_id, payment_date DESC, created_at DESC);

    INSERT OR IGNORE INTO platform_settings (key, value)
    VALUES
      ('bkash_number', '01700000000'),
      ('bkash_type', 'Personal (Send Money)'),
      ('nagad_number', '01800000000'),
      ('nagad_type', 'Personal (Send Money)'),
      ('payment_instructions', 'Send Money to the bKash or Nagad number below, then enter your sender number and Transaction ID (TrxID) for quick admin verification.');
  `);

  const superAdminCols = (sqlite.prepare('PRAGMA table_info(super_admins)').all() as Array<{ name: string }>).map(
    (c) => c.name
  );
  if (!superAdminCols.includes('mobile_number')) {
    sqlite.exec(`ALTER TABLE super_admins ADD COLUMN mobile_number TEXT NOT NULL DEFAULT ''`);
  }
}

async function bootstrapPostgresSchema(pool: pg.Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE SCHEMA IF NOT EXISTS invoice_app;

      CREATE TABLE IF NOT EXISTS invoice_app.users (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        mobile_number TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        email TEXT NOT NULL DEFAULT '',
        role TEXT NOT NULL DEFAULT 'owner',
        workspace_owner_id TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active',
        firebase_uid TEXT NOT NULL DEFAULT '',
        data_scope TEXT NOT NULL DEFAULT 'all',
        default_currency TEXT NOT NULL DEFAULT 'BDT',
        default_template TEXT NOT NULL DEFAULT 'classic',
        invoice_prefix TEXT NOT NULL DEFAULT 'INV-',
        default_tax_rate DOUBLE PRECISION NOT NULL DEFAULT 0,
        whatsapp_message_template TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
        updated_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
      );
      ALTER TABLE invoice_app.users ADD COLUMN IF NOT EXISTS whatsapp_message_template TEXT NOT NULL DEFAULT '';
      ALTER TABLE invoice_app.users ADD COLUMN IF NOT EXISTS drive_backup_enabled INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE invoice_app.users ADD COLUMN IF NOT EXISTS drive_folder_id TEXT NOT NULL DEFAULT '';
      ALTER TABLE invoice_app.users ADD COLUMN IF NOT EXISTS drive_folder_name TEXT NOT NULL DEFAULT '';
      ALTER TABLE invoice_app.users ADD COLUMN IF NOT EXISTS drive_account_email TEXT NOT NULL DEFAULT '';
      ALTER TABLE invoice_app.users ADD COLUMN IF NOT EXISTS drive_last_backup_date TEXT NOT NULL DEFAULT '';
      ALTER TABLE invoice_app.users ADD COLUMN IF NOT EXISTS drive_last_backup_at TEXT NOT NULL DEFAULT '';

      CREATE TABLE IF NOT EXISTS invoice_app.sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES invoice_app.users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        expires_at TEXT NOT NULL,
        impersonated_owner_id TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
      );

      CREATE TABLE IF NOT EXISTS invoice_app.business_profiles (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES invoice_app.users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        address TEXT NOT NULL DEFAULT '',
        phone_number TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        tax_id TEXT NOT NULL DEFAULT '',
        payment_notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
        updated_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
      );

      CREATE TABLE IF NOT EXISTS invoice_app.clients (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES invoice_app.users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        address TEXT NOT NULL DEFAULT '',
        phone_number TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        portal_token TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
        updated_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
      );
      ALTER TABLE invoice_app.clients ADD COLUMN IF NOT EXISTS portal_token TEXT NOT NULL DEFAULT '';

      CREATE TABLE IF NOT EXISTS invoice_app.catalog_items (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES invoice_app.users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        unit_price DOUBLE PRECISION NOT NULL DEFAULT 0,
        unit_label TEXT NOT NULL DEFAULT 'Unit',
        sku TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT '',
        cost_price DOUBLE PRECISION NOT NULL DEFAULT 0,
        stock_qty DOUBLE PRECISION NOT NULL DEFAULT 0,
        low_stock_alert DOUBLE PRECISION NOT NULL DEFAULT 5,
        track_stock INTEGER NOT NULL DEFAULT 0,
        show_in_invoice INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
        updated_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
      );
      ALTER TABLE invoice_app.catalog_items ADD COLUMN IF NOT EXISTS sku TEXT NOT NULL DEFAULT '';
      ALTER TABLE invoice_app.catalog_items ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT '';
      ALTER TABLE invoice_app.catalog_items ADD COLUMN IF NOT EXISTS cost_price DOUBLE PRECISION NOT NULL DEFAULT 0;
      ALTER TABLE invoice_app.catalog_items ADD COLUMN IF NOT EXISTS stock_qty DOUBLE PRECISION NOT NULL DEFAULT 0;
      ALTER TABLE invoice_app.catalog_items ADD COLUMN IF NOT EXISTS low_stock_alert DOUBLE PRECISION NOT NULL DEFAULT 5;
      ALTER TABLE invoice_app.catalog_items ADD COLUMN IF NOT EXISTS track_stock INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE invoice_app.catalog_items ADD COLUMN IF NOT EXISTS show_in_invoice INTEGER NOT NULL DEFAULT 1;

      CREATE TABLE IF NOT EXISTS invoice_app.invoices (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES invoice_app.users(id) ON DELETE CASCADE,
        invoice_number TEXT NOT NULL,
        doc_type TEXT NOT NULL DEFAULT 'invoice',
        client_id TEXT NOT NULL REFERENCES invoice_app.clients(id) ON DELETE RESTRICT,
        client_name TEXT NOT NULL,
        profile_id TEXT NOT NULL REFERENCES invoice_app.business_profiles(id) ON DELETE RESTRICT,
        profile_name TEXT NOT NULL,
        issue_date TEXT NOT NULL,
        due_date TEXT NOT NULL,
        currency TEXT NOT NULL DEFAULT 'BDT',
        status TEXT NOT NULL DEFAULT 'unpaid',
        template_id TEXT NOT NULL DEFAULT 'classic',
        subtotal DOUBLE PRECISION NOT NULL DEFAULT 0,
        tax_rate DOUBLE PRECISION NOT NULL DEFAULT 0,
        tax_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
        discount_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
        total_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
        paid_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
        notes TEXT NOT NULL DEFAULT '',
        share_token TEXT NOT NULL DEFAULT '',
        created_by_user_id TEXT NOT NULL DEFAULT '',
        created_by_email TEXT NOT NULL DEFAULT '',
        created_by_name TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
        updated_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
      );
      ALTER TABLE invoice_app.invoices ADD COLUMN IF NOT EXISTS share_token TEXT NOT NULL DEFAULT '';
      ALTER TABLE invoice_app.invoices ADD COLUMN IF NOT EXISTS paid_amount DOUBLE PRECISION NOT NULL DEFAULT 0;

      CREATE TABLE IF NOT EXISTS invoice_app.invoice_line_items (
        id TEXT PRIMARY KEY,
        invoice_id TEXT NOT NULL REFERENCES invoice_app.invoices(id) ON DELETE CASCADE,
        item_id TEXT,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        quantity DOUBLE PRECISION NOT NULL DEFAULT 1,
        unit_price DOUBLE PRECISION NOT NULL DEFAULT 0,
        line_total DOUBLE PRECISION NOT NULL DEFAULT 0,
        sort_order INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS invoice_app.invoice_payments (
        id TEXT PRIMARY KEY,
        invoice_id TEXT NOT NULL REFERENCES invoice_app.invoices(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES invoice_app.users(id) ON DELETE CASCADE,
        client_id TEXT NOT NULL DEFAULT '',
        receipt_number TEXT NOT NULL,
        amount DOUBLE PRECISION NOT NULL DEFAULT 0,
        payment_date TEXT NOT NULL,
        method TEXT NOT NULL DEFAULT 'cash',
        reference TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        created_by_user_id TEXT NOT NULL DEFAULT '',
        created_by_name TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
      );
      CREATE INDEX IF NOT EXISTS idx_invoice_payments_invoice ON invoice_app.invoice_payments(invoice_id, payment_date DESC, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_invoice_payments_user_client ON invoice_app.invoice_payments(user_id, client_id, payment_date DESC);
      CREATE INDEX IF NOT EXISTS idx_invoice_payments_user_date ON invoice_app.invoice_payments(user_id, payment_date DESC, created_at DESC);

      UPDATE invoice_app.invoices
      SET paid_amount = total_amount
      WHERE status = 'paid'
        AND paid_amount = 0
        AND total_amount > 0
        AND NOT EXISTS (SELECT 1 FROM invoice_app.invoice_payments p WHERE p.invoice_id = invoice_app.invoices.id);

      CREATE TABLE IF NOT EXISTS invoice_app.inventory_movements (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES invoice_app.users(id) ON DELETE CASCADE,
        item_id TEXT NOT NULL,
        item_name TEXT NOT NULL DEFAULT '',
        movement_type TEXT NOT NULL DEFAULT 'adjustment',
        quantity_delta DOUBLE PRECISION NOT NULL DEFAULT 0,
        unit_cost DOUBLE PRECISION NOT NULL DEFAULT 0,
        total_cost DOUBLE PRECISION NOT NULL DEFAULT 0,
        balance_after DOUBLE PRECISION NOT NULL DEFAULT 0,
        reference_type TEXT NOT NULL DEFAULT 'manual',
        reference_id TEXT NOT NULL DEFAULT '',
        reference_label TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        movement_date TEXT NOT NULL,
        created_by_user_id TEXT NOT NULL DEFAULT '',
        created_by_name TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
      );
      CREATE INDEX IF NOT EXISTS idx_inventory_movements_user_date ON invoice_app.inventory_movements(user_id, movement_date DESC, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_inventory_movements_item ON invoice_app.inventory_movements(user_id, item_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_inventory_movements_ref ON invoice_app.inventory_movements(user_id, reference_type, reference_id);

      CREATE TABLE IF NOT EXISTS invoice_app.accounting_entries (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES invoice_app.users(id) ON DELETE CASCADE,
        entry_type TEXT NOT NULL DEFAULT 'expense',
        category TEXT NOT NULL DEFAULT 'General',
        title TEXT NOT NULL,
        amount DOUBLE PRECISION NOT NULL DEFAULT 0,
        currency TEXT NOT NULL DEFAULT 'BDT',
        payment_method TEXT NOT NULL DEFAULT 'cash',
        entry_date TEXT NOT NULL,
        reference TEXT NOT NULL DEFAULT '',
        party_name TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        linked_item_id TEXT NOT NULL DEFAULT '',
        linked_movement_id TEXT NOT NULL DEFAULT '',
        created_by_user_id TEXT NOT NULL DEFAULT '',
        created_by_name TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
        updated_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
      );
      CREATE INDEX IF NOT EXISTS idx_accounting_entries_user_date ON invoice_app.accounting_entries(user_id, entry_date DESC, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_accounting_entries_type ON invoice_app.accounting_entries(user_id, entry_type, entry_date desc);

      CREATE TABLE IF NOT EXISTS invoice_app.sync_tombstones (
        owner_id TEXT NOT NULL REFERENCES invoice_app.users(id) ON DELETE CASCADE,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        deleted_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
        PRIMARY KEY (owner_id, entity_type, entity_id)
      );

      CREATE TABLE IF NOT EXISTS invoice_app.saas_plans (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        price_bdt DOUBLE PRECISION NOT NULL DEFAULT 0,
        monthly_invoice_limit INTEGER NULL,
        staff_limit INTEGER NULL,
        profile_limit INTEGER NULL,
        updated_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
      );

      CREATE TABLE IF NOT EXISTS invoice_app.store_subscriptions (
        owner_id TEXT PRIMARY KEY REFERENCES invoice_app.users(id) ON DELETE CASCADE,
        plan_id TEXT NOT NULL DEFAULT 'free' REFERENCES invoice_app.saas_plans(id),
        requested_plan_id TEXT NOT NULL DEFAULT 'free',
        approval_status TEXT NOT NULL DEFAULT 'pending_approval',
        monthly_invoice_limit_override INTEGER NULL,
        staff_limit_override INTEGER NULL,
        billing_cycle_start TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
        expires_at TEXT NOT NULL DEFAULT '',
        approved_by TEXT NOT NULL DEFAULT '',
        approved_at TEXT NOT NULL DEFAULT '',
        admin_note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
        updated_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
      );

      CREATE TABLE IF NOT EXISTS invoice_app.payment_requests (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL REFERENCES invoice_app.users(id) ON DELETE CASCADE,
        owner_name TEXT NOT NULL DEFAULT '',
        owner_email TEXT NOT NULL DEFAULT '',
        owner_mobile TEXT NOT NULL DEFAULT '',
        requested_plan_id TEXT NOT NULL DEFAULT 'pro',
        payment_method TEXT NOT NULL DEFAULT 'bkash',
        sender_number TEXT NOT NULL DEFAULT '',
        transaction_id TEXT NOT NULL DEFAULT '',
        amount_bdt DOUBLE PRECISION NOT NULL DEFAULT 0,
        notes TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending',
        admin_note TEXT NOT NULL DEFAULT '',
        reviewed_by TEXT NOT NULL DEFAULT '',
        reviewed_at TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
      );

      CREATE TABLE IF NOT EXISTS invoice_app.super_admins (
        email TEXT PRIMARY KEY,
        mobile_number TEXT NOT NULL DEFAULT '',
        is_root INTEGER NOT NULL DEFAULT 0,
        added_by TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
      );
      ALTER TABLE invoice_app.super_admins ADD COLUMN IF NOT EXISTS mobile_number TEXT NOT NULL DEFAULT '';

      CREATE TABLE IF NOT EXISTS invoice_app.platform_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
      );

      CREATE TABLE IF NOT EXISTS invoice_app.workspace_daily_backups (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL REFERENCES invoice_app.users(id) ON DELETE CASCADE,
        backup_date TEXT NOT NULL,
        invoice_count INTEGER NOT NULL DEFAULT 0,
        client_count INTEGER NOT NULL DEFAULT 0,
        profile_count INTEGER NOT NULL DEFAULT 0,
        item_count INTEGER NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL,
        drive_synced_at TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
        UNIQUE(owner_id, backup_date)
      );
      CREATE INDEX IF NOT EXISTS idx_daily_backups_owner_date ON invoice_app.workspace_daily_backups(owner_id, backup_date DESC);

      CREATE INDEX IF NOT EXISTS idx_profiles_user ON invoice_app.business_profiles(user_id);
      CREATE INDEX IF NOT EXISTS idx_clients_user ON invoice_app.clients(user_id);
      CREATE INDEX IF NOT EXISTS idx_items_user ON invoice_app.catalog_items(user_id);
      CREATE INDEX IF NOT EXISTS idx_invoices_user ON invoice_app.invoices(user_id);
      CREATE INDEX IF NOT EXISTS idx_line_items_invoice ON invoice_app.invoice_line_items(invoice_id);
      CREATE INDEX IF NOT EXISTS idx_users_email ON invoice_app.users(email);
      CREATE INDEX IF NOT EXISTS idx_users_workspace ON invoice_app.users(workspace_owner_id);
      CREATE INDEX IF NOT EXISTS idx_users_firebase_uid ON invoice_app.users(firebase_uid);
      CREATE INDEX IF NOT EXISTS idx_invoices_created_by_email ON invoice_app.invoices(created_by_email);
      CREATE INDEX IF NOT EXISTS idx_sync_tombstones_owner ON invoice_app.sync_tombstones(owner_id);
      CREATE INDEX IF NOT EXISTS idx_payment_requests_owner ON invoice_app.payment_requests(owner_id);
      CREATE INDEX IF NOT EXISTS idx_payment_requests_status ON invoice_app.payment_requests(status);
      CREATE INDEX IF NOT EXISTS idx_invoices_user_date ON invoice_app.invoices(user_id, issue_date DESC, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_invoices_user_client_date ON invoice_app.invoices(user_id, client_id, issue_date DESC);
      CREATE INDEX IF NOT EXISTS idx_invoices_user_status_date ON invoice_app.invoices(user_id, status, issue_date DESC);
      CREATE INDEX IF NOT EXISTS idx_invoices_user_updated ON invoice_app.invoices(user_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_invoices_share_token ON invoice_app.invoices(share_token);
      CREATE INDEX IF NOT EXISTS idx_invoices_user_created ON invoice_app.invoices(user_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_profiles_user_created ON invoice_app.business_profiles(user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_profiles_user_updated ON invoice_app.business_profiles(user_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_clients_user_created ON invoice_app.clients(user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_clients_user_updated ON invoice_app.clients(user_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_clients_portal_token ON invoice_app.clients(portal_token);
      CREATE INDEX IF NOT EXISTS idx_items_user_created ON invoice_app.catalog_items(user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_items_user_updated ON invoice_app.catalog_items(user_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_accounting_entries_user_updated ON invoice_app.accounting_entries(user_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_inventory_movements_user_created ON invoice_app.inventory_movements(user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_sync_tombstones_owner_deleted ON invoice_app.sync_tombstones(owner_id, deleted_at DESC);
      CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON invoice_app.sessions(user_id);
      CREATE INDEX IF NOT EXISTS idx_line_items_invoice_sort ON invoice_app.invoice_line_items(invoice_id, sort_order);

      INSERT INTO invoice_app.platform_settings (key, value)
      VALUES
        ('bkash_number', '01700000000'),
        ('bkash_type', 'Personal (Send Money)'),
        ('nagad_number', '01800000000'),
        ('nagad_type', 'Personal (Send Money)'),
        ('payment_instructions', 'Send Money to the bKash or Nagad number below, then enter your sender number and Transaction ID (TrxID) for quick admin verification.')
      ON CONFLICT (key) DO NOTHING;
    `);

    const missingPgTokens = await client.query<{ id: string }>(
      `SELECT id FROM invoice_app.invoices WHERE share_token IS NULL OR share_token = ''`
    );
    for (const row of missingPgTokens.rows) {
      await client.query(`UPDATE invoice_app.invoices SET share_token = $1 WHERE id = $2`, [
        generateShareToken(),
        row.id,
      ]);
    }
    const missingPgClientTokens = await client.query<{ id: string }>(
      `SELECT id FROM invoice_app.clients WHERE portal_token IS NULL OR portal_token = ''`
    );
    for (const row of missingPgClientTokens.rows) {
      await client.query(`UPDATE invoice_app.clients SET portal_token = $1 WHERE id = $2`, [
        generateShareToken(),
        row.id,
      ]);
    }

    // Automatically bootstrap Supabase public.* schema (for client SDK + Realtime) when running on Supabase Postgres
    try {
      const checkPub = await client.query<{ tbl: string | null }>(
        `SELECT to_regclass('public.workspace_users') AS tbl`
      );
      if (checkPub.rows[0]?.tbl) {
        publicTablesReady = true;
      } else {
        const hasAuthUsers = await client.query<{ tbl: string | null }>(
          `SELECT to_regclass('auth.users') AS tbl`
        );
        const schemaPath = path.resolve(process.cwd(), 'supabase', 'schema.sql');
        if (hasAuthUsers.rows[0]?.tbl && fs.existsSync(schemaPath)) {
          const schemaSql = fs.readFileSync(schemaPath, 'utf-8');
          await client.query(schemaSql);
          publicTablesReady = true;
          console.log('[DB] Auto-created Supabase public schema tables & RLS policies.');
        }
      }

      if (publicTablesReady) {
        await client.query(`
          ALTER TABLE IF EXISTS public.workspace_users ADD COLUMN IF NOT EXISTS whatsapp_message_template TEXT NOT NULL DEFAULT '';
          ALTER TABLE IF EXISTS public.items ADD COLUMN IF NOT EXISTS sku TEXT NOT NULL DEFAULT '';
          ALTER TABLE IF EXISTS public.items ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT '';
          ALTER TABLE IF EXISTS public.items ADD COLUMN IF NOT EXISTS cost_price NUMERIC NOT NULL DEFAULT 0;
          ALTER TABLE IF EXISTS public.items ADD COLUMN IF NOT EXISTS stock_qty NUMERIC NOT NULL DEFAULT 0;
          ALTER TABLE IF EXISTS public.items ADD COLUMN IF NOT EXISTS low_stock_alert NUMERIC NOT NULL DEFAULT 5;
          ALTER TABLE IF EXISTS public.items ADD COLUMN IF NOT EXISTS track_stock BOOLEAN NOT NULL DEFAULT FALSE;
          ALTER TABLE IF EXISTS public.items ADD COLUMN IF NOT EXISTS show_in_invoice BOOLEAN NOT NULL DEFAULT TRUE;
          ALTER TABLE IF EXISTS public.invoice_line_items ADD COLUMN IF NOT EXISTS item_id TEXT NULL;
          ALTER TABLE IF EXISTS public.invoices ADD COLUMN IF NOT EXISTS share_token TEXT NOT NULL DEFAULT '';
          ALTER TABLE IF EXISTS public.invoices ADD COLUMN IF NOT EXISTS paid_amount NUMERIC NOT NULL DEFAULT 0;
          ALTER TABLE IF EXISTS public.clients ADD COLUMN IF NOT EXISTS portal_token TEXT NOT NULL DEFAULT '';
          ALTER TABLE IF EXISTS public.invoices DROP CONSTRAINT IF EXISTS invoices_status_check;
          ALTER TABLE IF EXISTS public.invoices ADD CONSTRAINT invoices_status_check CHECK (status IN ('paid', 'partial', 'unpaid', 'draft'));
          CREATE INDEX IF NOT EXISTS idx_public_invoices_share_token ON public.invoices(share_token);
          CREATE INDEX IF NOT EXISTS idx_public_clients_portal_token ON public.clients(portal_token);

          CREATE TABLE IF NOT EXISTS public.invoice_payments (
            id TEXT PRIMARY KEY,
            user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
            invoice_id TEXT NOT NULL REFERENCES public.invoices(id) ON DELETE CASCADE,
            client_id TEXT NOT NULL DEFAULT '',
            receipt_number TEXT NOT NULL,
            amount NUMERIC NOT NULL DEFAULT 0 CHECK (amount > 0),
            payment_date TEXT NOT NULL,
            method TEXT NOT NULL DEFAULT 'cash',
            reference TEXT NOT NULL DEFAULT '',
            note TEXT NOT NULL DEFAULT '',
            created_by_uid UUID NULL,
            created_by_name TEXT NOT NULL DEFAULT '',
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          );
          CREATE INDEX IF NOT EXISTS idx_public_invoice_payments_invoice ON public.invoice_payments(invoice_id);
          CREATE INDEX IF NOT EXISTS idx_public_invoice_payments_invoice_date ON public.invoice_payments(invoice_id, payment_date DESC, created_at DESC);
          CREATE INDEX IF NOT EXISTS idx_public_invoice_payments_user ON public.invoice_payments(user_id);
          CREATE INDEX IF NOT EXISTS idx_public_invoice_payments_user_date ON public.invoice_payments(user_id, payment_date DESC, created_at DESC);
          CREATE INDEX IF NOT EXISTS idx_public_invoice_payments_user_client ON public.invoice_payments(user_id, client_id, payment_date DESC);
          CREATE INDEX IF NOT EXISTS idx_public_profiles_user_created ON public.profiles(user_id, created_at DESC);
          CREATE INDEX IF NOT EXISTS idx_public_profiles_user_updated ON public.profiles(user_id, updated_at DESC);
          CREATE INDEX IF NOT EXISTS idx_public_clients_user_created ON public.clients(user_id, created_at DESC);
          CREATE INDEX IF NOT EXISTS idx_public_clients_user_updated ON public.clients(user_id, updated_at DESC);
          CREATE INDEX IF NOT EXISTS idx_public_items_user_created ON public.items(user_id, created_at DESC);
          CREATE INDEX IF NOT EXISTS idx_public_items_user_updated ON public.items(user_id, updated_at DESC);
          CREATE INDEX IF NOT EXISTS idx_public_invoices_user_date ON public.invoices(user_id, issue_date DESC, created_at DESC);
          CREATE INDEX IF NOT EXISTS idx_public_invoices_user_client_date ON public.invoices(user_id, client_id, issue_date DESC);
          CREATE INDEX IF NOT EXISTS idx_public_invoices_user_status_date ON public.invoices(user_id, status, issue_date DESC);
          CREATE INDEX IF NOT EXISTS idx_public_invoices_user_updated ON public.invoices(user_id, updated_at DESC);
          CREATE INDEX IF NOT EXISTS idx_public_invoice_lines_invoice_sort ON public.invoice_line_items(invoice_id, sort_order ASC);
          CREATE INDEX IF NOT EXISTS idx_public_invoice_lines_user_sort ON public.invoice_line_items(user_id, sort_order ASC);
          ALTER TABLE public.invoice_payments ENABLE ROW LEVEL SECURITY;
          DROP POLICY IF EXISTS "invoice_payments_select" ON public.invoice_payments;
          CREATE POLICY "invoice_payments_select" ON public.invoice_payments
            FOR SELECT USING (public.is_active_workspace_member(user_id));
          DROP POLICY IF EXISTS "invoice_payments_insert" ON public.invoice_payments;
          CREATE POLICY "invoice_payments_insert" ON public.invoice_payments
            FOR INSERT WITH CHECK (public.is_active_workspace_member(user_id));
          DROP POLICY IF EXISTS "invoice_payments_update" ON public.invoice_payments;
          CREATE POLICY "invoice_payments_update" ON public.invoice_payments
            FOR UPDATE USING (public.is_active_workspace_member(user_id))
            WITH CHECK (public.is_active_workspace_member(user_id));
          DROP POLICY IF EXISTS "invoice_payments_delete" ON public.invoice_payments;
          CREATE POLICY "invoice_payments_delete" ON public.invoice_payments
            FOR DELETE USING (public.is_active_workspace_manager(user_id));

          CREATE TABLE IF NOT EXISTS public.inventory_movements (
            id TEXT PRIMARY KEY,
            user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
            item_id TEXT NOT NULL,
            item_name TEXT NOT NULL DEFAULT '',
            movement_type TEXT NOT NULL DEFAULT 'adjustment' CHECK (movement_type IN ('purchase', 'sale', 'adjustment', 'return')),
            quantity_delta NUMERIC NOT NULL DEFAULT 0,
            unit_cost NUMERIC NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
            total_cost NUMERIC NOT NULL DEFAULT 0 CHECK (total_cost >= 0),
            balance_after NUMERIC NOT NULL DEFAULT 0,
            reference_type TEXT NOT NULL DEFAULT 'manual' CHECK (reference_type IN ('manual', 'invoice', 'expense')),
            reference_id TEXT NOT NULL DEFAULT '',
            reference_label TEXT NOT NULL DEFAULT '',
            note TEXT NOT NULL DEFAULT '',
            movement_date TEXT NOT NULL,
            created_by_uid UUID NULL,
            created_by_name TEXT NOT NULL DEFAULT '',
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          );
          CREATE INDEX IF NOT EXISTS idx_public_inventory_movements_user_date ON public.inventory_movements(user_id, movement_date DESC, created_at DESC);
          CREATE INDEX IF NOT EXISTS idx_public_inventory_movements_item ON public.inventory_movements(user_id, item_id, created_at DESC);
          CREATE INDEX IF NOT EXISTS idx_public_inventory_movements_ref ON public.inventory_movements(user_id, reference_type, reference_id);
          ALTER TABLE public.inventory_movements ENABLE ROW LEVEL SECURITY;
          DROP POLICY IF EXISTS "inventory_movements_select" ON public.inventory_movements;
          CREATE POLICY "inventory_movements_select" ON public.inventory_movements
            FOR SELECT USING (public.is_active_workspace_member(user_id));
          DROP POLICY IF EXISTS "inventory_movements_insert" ON public.inventory_movements;
          CREATE POLICY "inventory_movements_insert" ON public.inventory_movements
            FOR INSERT WITH CHECK (
              public.is_active_workspace_manager(user_id)
              OR (public.is_active_workspace_member(user_id) AND reference_type = 'invoice')
            );
          DROP POLICY IF EXISTS "inventory_movements_update" ON public.inventory_movements;
          CREATE POLICY "inventory_movements_update" ON public.inventory_movements
            FOR UPDATE USING (public.is_active_workspace_manager(user_id))
            WITH CHECK (public.is_active_workspace_manager(user_id));
          DROP POLICY IF EXISTS "inventory_movements_delete" ON public.inventory_movements;
          CREATE POLICY "inventory_movements_delete" ON public.inventory_movements
            FOR DELETE USING (
              public.is_active_workspace_manager(user_id)
              OR (public.is_active_workspace_member(user_id) AND reference_type = 'invoice')
            );

          CREATE TABLE IF NOT EXISTS public.accounting_entries (
            id TEXT PRIMARY KEY,
            user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
            entry_type TEXT NOT NULL DEFAULT 'expense' CHECK (entry_type IN ('expense', 'income', 'capital', 'drawing')),
            category TEXT NOT NULL DEFAULT 'General',
            title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
            amount NUMERIC NOT NULL DEFAULT 0 CHECK (amount >= 0),
            currency TEXT NOT NULL DEFAULT 'BDT' CHECK (currency IN ('BDT', 'USD', 'EUR', 'GBP')),
            payment_method TEXT NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash', 'bkash', 'nagad', 'bank', 'card', 'other')),
            entry_date TEXT NOT NULL,
            reference TEXT NOT NULL DEFAULT '',
            party_name TEXT NOT NULL DEFAULT '',
            note TEXT NOT NULL DEFAULT '',
            linked_item_id TEXT NOT NULL DEFAULT '',
            linked_movement_id TEXT NOT NULL DEFAULT '',
            created_by_uid UUID NULL,
            created_by_name TEXT NOT NULL DEFAULT '',
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          );
          CREATE INDEX IF NOT EXISTS idx_public_accounting_entries_user_date ON public.accounting_entries(user_id, entry_date DESC, created_at DESC);
          CREATE INDEX IF NOT EXISTS idx_public_accounting_entries_user_updated ON public.accounting_entries(user_id, updated_at DESC);
          CREATE INDEX IF NOT EXISTS idx_public_accounting_entries_type ON public.accounting_entries(user_id, entry_type, entry_date DESC);
          ALTER TABLE public.accounting_entries ENABLE ROW LEVEL SECURITY;
          DROP POLICY IF EXISTS "accounting_entries_select" ON public.accounting_entries;
          CREATE POLICY "accounting_entries_select" ON public.accounting_entries
            FOR SELECT USING (public.is_active_workspace_manager(user_id));
          DROP POLICY IF EXISTS "accounting_entries_insert" ON public.accounting_entries;
          CREATE POLICY "accounting_entries_insert" ON public.accounting_entries
            FOR INSERT WITH CHECK (public.is_active_workspace_manager(user_id));
          DROP POLICY IF EXISTS "accounting_entries_update" ON public.accounting_entries;
          CREATE POLICY "accounting_entries_update" ON public.accounting_entries
            FOR UPDATE USING (public.is_active_workspace_manager(user_id))
            WITH CHECK (public.is_active_workspace_manager(user_id));
          DROP POLICY IF EXISTS "accounting_entries_delete" ON public.accounting_entries;
          CREATE POLICY "accounting_entries_delete" ON public.accounting_entries
            FOR DELETE USING (public.is_active_workspace_manager(user_id));

          UPDATE public.invoices
          SET paid_amount = total_amount
          WHERE status = 'paid'
            AND paid_amount = 0
            AND total_amount > 0
            AND NOT EXISTS (SELECT 1 FROM public.invoice_payments p WHERE p.invoice_id = public.invoices.id);

          CREATE OR REPLACE FUNCTION public.has_workspace_owner()
          RETURNS BOOLEAN
          LANGUAGE sql
          STABLE
          SECURITY DEFINER
          SET search_path = public
          AS $$
            SELECT EXISTS (SELECT 1 FROM public.workspace_users);
          $$;
          GRANT EXECUTE ON FUNCTION public.has_workspace_owner() TO anon, authenticated, service_role;

          DROP POLICY IF EXISTS "workspace_users_insert" ON public.workspace_users;
          CREATE POLICY "workspace_users_insert" ON public.workspace_users
            FOR INSERT WITH CHECK (auth.uid() = id AND NOT public.has_workspace_owner());

          NOTIFY pgrst, 'reload schema';
        `);
        const missingPubTokens = await client.query<{ id: string }>(
          `SELECT id FROM public.invoices WHERE share_token IS NULL OR share_token = ''`
        );
        for (const row of missingPubTokens.rows) {
          await client.query(`UPDATE public.invoices SET share_token = $1 WHERE id = $2`, [
            generateShareToken(),
            row.id,
          ]);
        }
        const missingPubClientTokens = await client.query<{ id: string }>(
          `SELECT id FROM public.clients WHERE portal_token IS NULL OR portal_token = ''`
        );
        for (const row of missingPubClientTokens.rows) {
          await client.query(`UPDATE public.clients SET portal_token = $1 WHERE id = $2`, [
            generateShareToken(),
            row.id,
          ]);
        }
      }
    } catch (pubErr) {
      publicTablesReady = false;
      console.warn('[DB] Skipped public Supabase schema bootstrap:', sanitizeErrorMessage(pubErr));
    }
  } finally {
    client.release();
  }
}

function shouldUseSsl(connectionString: string): boolean {
  if (/sslmode=disable/i.test(connectionString)) return false;
  if (/(localhost|127\.0\.0\.1|::1)/i.test(connectionString)) return false;
  return true;
}

export async function initDatabase(): Promise<DatabaseStatus> {
  const databaseUrl = (process.env.DATABASE_URL || '').trim();
  postgresError = '';
  publicTablesReady = false;

  if (!databaseUrl) {
    activeDriver = 'sqlite';
    getSqliteInstance();
    return getDatabaseStatus();
  }

  try {
    if (pgPool) {
      await pgPool.end().catch(() => {});
      pgPool = null;
    }

    const pool = new Pool({
      connectionString: databaseUrl,
      ssl: shouldUseSsl(databaseUrl) ? { rejectUnauthorized: false } : undefined,
      max: 5,
      connectionTimeoutMillis: 10_000,
      idleTimeoutMillis: 15_000,
      query_timeout: 30_000,
    });

    pool.on('error', (err) => {
      console.error('[DB] Unexpected PostgreSQL pool error:', sanitizeErrorMessage(err));
    });

    await pool.query('SELECT 1');
    await bootstrapPostgresSchema(pool);

    pgPool = pool;
    activeDriver = 'postgres';
    postgresError = '';
    console.log('[DB] Connected to PostgreSQL (DATABASE_URL) — schema auto-initialized.');
  } catch (err) {
    postgresError = sanitizeErrorMessage(err);
    console.error(
      '[DB] Failed to connect to DATABASE_URL, falling back to local SQLite:',
      postgresError
    );
    activeDriver = 'sqlite';
    getSqliteInstance();
  }

  return getDatabaseStatus();
}

export function getDatabaseStatus(): DatabaseStatus {
  const databaseUrlConfigured = Boolean((process.env.DATABASE_URL || '').trim());
  return {
    driver: activeDriver,
    databaseUrlConfigured,
    postgresConnected: activeDriver === 'postgres' && Boolean(pgPool),
    publicTablesReady,
    error: postgresError,
  };
}

function createPgClientAdapter(queryable: pg.Pool | pg.PoolClient): DbClient {
  return {
    async get<T = Record<string, any>>(sql: string, ...params: unknown[]): Promise<T | undefined> {
      const translated = translateSqlForPostgres(sql);
      const res = await queryable.query(translated, params);
      return (res.rows[0] as T | undefined) ?? undefined;
    },
    async all<T = Record<string, any>>(sql: string, ...params: unknown[]): Promise<T[]> {
      const translated = translateSqlForPostgres(sql);
      const res = await queryable.query(translated, params);
      return res.rows as T[];
    },
    async run(sql: string, ...params: unknown[]): Promise<{ changes: number }> {
      const translated = translateSqlForPostgres(sql);
      const res = await queryable.query(translated, params);
      return { changes: Number(res.rowCount ?? 0) };
    },
    async exec(sql: string): Promise<void> {
      const translated = translateSqlForPostgres(sql);
      await queryable.query(translated);
    },
  };
}

function createSqliteClientAdapter(inst: Database.Database): DbClient {
  return {
    async get<T = Record<string, any>>(sql: string, ...params: unknown[]): Promise<T | undefined> {
      return inst.prepare(sql).get(...params) as T | undefined;
    },
    async all<T = Record<string, any>>(sql: string, ...params: unknown[]): Promise<T[]> {
      return inst.prepare(sql).all(...params) as T[];
    },
    async run(sql: string, ...params: unknown[]): Promise<{ changes: number }> {
      const info = inst.prepare(sql).run(...params);
      return { changes: Number(info.changes ?? 0) };
    },
    async exec(sql: string): Promise<void> {
      inst.exec(sql);
    },
  };
}

export const db: UnifiedDb = {
  get driver() {
    return activeDriver;
  },
  async get<T = Record<string, any>>(sql: string, ...params: unknown[]): Promise<T | undefined> {
    if (activeDriver === 'postgres' && pgPool) {
      return createPgClientAdapter(pgPool).get<T>(sql, ...params);
    }
    return createSqliteClientAdapter(getSqliteInstance()).get<T>(sql, ...params);
  },
  async all<T = Record<string, any>>(sql: string, ...params: unknown[]): Promise<T[]> {
    if (activeDriver === 'postgres' && pgPool) {
      return createPgClientAdapter(pgPool).all<T>(sql, ...params);
    }
    return createSqliteClientAdapter(getSqliteInstance()).all<T>(sql, ...params);
  },
  async run(sql: string, ...params: unknown[]): Promise<{ changes: number }> {
    if (activeDriver === 'postgres' && pgPool) {
      return createPgClientAdapter(pgPool).run(sql, ...params);
    }
    return createSqliteClientAdapter(getSqliteInstance()).run(sql, ...params);
  },
  async exec(sql: string): Promise<void> {
    if (activeDriver === 'postgres' && pgPool) {
      return createPgClientAdapter(pgPool).exec(sql);
    }
    return createSqliteClientAdapter(getSqliteInstance()).exec(sql);
  },
  async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
    if (activeDriver === 'postgres' && pgPool) {
      const client = await pgPool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn(createPgClientAdapter(client));
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    }

    const inst = getSqliteInstance();
    const prev = sqliteTxTail;
    let releaseQueue!: () => void;
    sqliteTxTail = new Promise<void>((resolve) => {
      releaseQueue = resolve;
    });

    await prev;
    try {
      inst.exec('BEGIN IMMEDIATE');
      const result = await fn(createSqliteClientAdapter(inst));
      inst.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        inst.exec('ROLLBACK');
      } catch {
        // Ignore if already rolled back
      }
      throw err;
    } finally {
      releaseQueue();
    }
  },
};

export function generateId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

export function generateShareToken(): string {
  return crypto.randomBytes(12).toString('hex');
}

export async function findPublicSupabaseInvoiceByToken(token: string): Promise<{
  invoice: Record<string, any>;
  lineItems: Record<string, any>[];
  payments: Record<string, any>[];
  profile: Record<string, any> | null;
  client: Record<string, any> | null;
} | null> {
  if (activeDriver !== 'postgres' || !pgPool || !publicTablesReady) return null;
  try {
    const invRes = await pgPool.query(
      `SELECT * FROM public.invoices WHERE share_token = $1 LIMIT 1`,
      [token]
    );
    const inv = invRes.rows[0];
    if (!inv) return null;
    const [linesRes, payRes, profRes, cliRes] = await Promise.all([
      pgPool.query(
        `SELECT * FROM public.invoice_line_items WHERE invoice_id = $1 ORDER BY sort_order ASC`,
        [inv.id]
      ),
      pgPool
        .query(
          `SELECT * FROM public.invoice_payments WHERE invoice_id = $1 ORDER BY payment_date DESC, created_at DESC`,
          [inv.id]
        )
        .catch(() => ({ rows: [] as Record<string, any>[] })),
      pgPool.query(
        `SELECT id, name, address, phone_number, email, tax_id, payment_notes FROM public.profiles WHERE id = $1 LIMIT 1`,
        [inv.profile_id]
      ),
      pgPool.query(
        `SELECT id, name, address, phone_number, email FROM public.clients WHERE id = $1 LIMIT 1`,
        [inv.client_id]
      ),
    ]);
    return {
      invoice: inv,
      lineItems: linesRes.rows,
      payments: payRes.rows,
      profile: profRes.rows[0] || null,
      client: cliRes.rows[0] || null,
    };
  } catch {
    return null;
  }
}

export async function loadPublicSupabaseWorkspaceForOwner(supabaseUserId: string): Promise<{
  profiles: any[];
  clients: any[];
  items: any[];
  invoices: any[];
  inventoryMovements: any[];
  accountingEntries: any[];
} | null> {
  if (!supabaseUserId || activeDriver !== 'postgres' || !pgPool || !publicTablesReady) return null;
  try {
    const [pRes, cRes, iRes, invRes, lineRes, payRes, movRes, accRes] = await Promise.all([
      pgPool.query(`SELECT * FROM public.profiles WHERE user_id = $1 ORDER BY created_at DESC`, [supabaseUserId]),
      pgPool.query(`SELECT * FROM public.clients WHERE user_id = $1 ORDER BY created_at DESC`, [supabaseUserId]),
      pgPool.query(`SELECT * FROM public.items WHERE user_id = $1 ORDER BY created_at DESC`, [supabaseUserId]),
      pgPool.query(
        `SELECT * FROM public.invoices WHERE user_id = $1 ORDER BY issue_date DESC, created_at DESC`,
        [supabaseUserId]
      ),
      pgPool.query(
        `SELECT * FROM public.invoice_line_items WHERE user_id = $1 ORDER BY sort_order ASC`,
        [supabaseUserId]
      ),
      pgPool
        .query(
          `SELECT * FROM public.invoice_payments WHERE user_id = $1 ORDER BY payment_date DESC, created_at DESC`,
          [supabaseUserId]
        )
        .catch(() => ({ rows: [] as Record<string, any>[] })),
      pgPool
        .query(
          `SELECT * FROM public.inventory_movements WHERE user_id = $1 ORDER BY movement_date DESC, created_at DESC`,
          [supabaseUserId]
        )
        .catch(() => ({ rows: [] as Record<string, any>[] })),
      pgPool
        .query(
          `SELECT * FROM public.accounting_entries WHERE user_id = $1 ORDER BY entry_date DESC, created_at DESC`,
          [supabaseUserId]
        )
        .catch(() => ({ rows: [] as Record<string, any>[] })),
    ]);

    const paymentsByInv = new Map<string, any[]>();
    for (const py of payRes.rows) {
      const list = paymentsByInv.get(py.invoice_id) || [];
      list.push({
        id: py.id,
        invoiceId: py.invoice_id,
        receiptNumber: py.receipt_number || '',
        amount: Number(py.amount || 0),
        paymentDate: py.payment_date || '',
        method: py.method || 'cash',
        reference: py.reference || '',
        note: py.note || '',
        createdByUserId: py.created_by_uid || '',
        createdByName: py.created_by_name || '',
        createdAt: py.created_at || new Date().toISOString(),
      });
      paymentsByInv.set(py.invoice_id, list);
    }

    const linesByInv = new Map<string, any[]>();
    for (const ln of lineRes.rows) {
      const list = linesByInv.get(ln.invoice_id) || [];
      list.push({
        id: ln.id,
        itemId: ln.item_id || undefined,
        name: ln.name,
        description: ln.description || '',
        quantity: Number(ln.quantity || 1),
        unitPrice: Number(ln.unit_price || 0),
        lineTotal: Number(ln.line_total || 0),
      });
      linesByInv.set(ln.invoice_id, list);
    }

    return {
      profiles: pRes.rows.map((v: any) => ({
        id: v.id,
        name: v.name,
        address: v.address || '',
        phoneNumber: v.phone_number || '',
        email: v.email || '',
        taxId: v.tax_id || '',
        paymentNotes: v.payment_notes || '',
        createdAt: v.created_at || new Date().toISOString(),
        updatedAt: v.updated_at || v.created_at || new Date().toISOString(),
      })),
      clients: cRes.rows.map((v: any) => ({
        id: v.id,
        name: v.name,
        address: v.address || '',
        phoneNumber: v.phone_number || '',
        email: v.email || '',
        notes: v.notes || '',
        createdAt: v.created_at || new Date().toISOString(),
        updatedAt: v.updated_at || v.created_at || new Date().toISOString(),
      })),
      items: iRes.rows.map((v: any) => ({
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
        createdAt: v.created_at || new Date().toISOString(),
        updatedAt: v.updated_at || v.created_at || new Date().toISOString(),
      })),
      invoices: invRes.rows.map((v: any) => ({
        id: v.id,
        invoiceNumber: v.invoice_number,
        docType: v.doc_type,
        clientId: v.client_id,
        clientName: v.client_name,
        profileId: v.profile_id,
        profileName: v.profile_name,
        issueDate: v.issue_date,
        dueDate: v.due_date,
        currency: v.currency,
        status: v.status,
        templateId: v.template_id,
        subtotal: Number(v.subtotal || 0),
        taxRate: Number(v.tax_rate || 0),
        taxAmount: Number(v.tax_amount || 0),
        discountAmount: Number(v.discount_amount || 0),
        totalAmount: Number(v.total_amount || 0),
        paidAmount: Number(v.paid_amount ?? (v.status === 'paid' ? v.total_amount : 0)),
        payments: paymentsByInv.get(v.id) || [],
        notes: v.notes || '',
        shareToken: v.share_token || '',
        createdByUserId: v.created_by_uid || '',
        createdByEmail: v.created_by_email || '',
        createdByName: v.created_by_name || '',
        lineItems: linesByInv.get(v.id) || [],
        createdAt: v.created_at || new Date().toISOString(),
        updatedAt: v.updated_at || v.created_at || new Date().toISOString(),
      })),
      inventoryMovements: movRes.rows.map((m: any) => ({
        id: m.id,
        itemId: m.item_id,
        itemName: m.item_name || '',
        movementType: m.movement_type || 'adjustment',
        quantityDelta: Number(m.quantity_delta || 0),
        unitCost: Number(m.unit_cost || 0),
        totalCost: Number(m.total_cost || 0),
        balanceAfter: Number(m.balance_after || 0),
        referenceType: m.reference_type || 'manual',
        referenceId: m.reference_id || '',
        referenceLabel: m.reference_label || '',
        note: m.note || '',
        movementDate: m.movement_date || '',
        createdByUserId: m.created_by_uid || '',
        createdByName: m.created_by_name || '',
        createdAt: m.created_at || new Date().toISOString(),
      })),
      accountingEntries: accRes.rows.map((a: any) => ({
        id: a.id,
        entryType: a.entry_type || 'expense',
        category: a.category || 'General',
        title: a.title || '',
        amount: Number(a.amount || 0),
        currency: a.currency || 'BDT',
        paymentMethod: a.payment_method || 'cash',
        entryDate: a.entry_date || '',
        reference: a.reference || '',
        partyName: a.party_name || '',
        note: a.note || '',
        linkedItemId: a.linked_item_id || '',
        linkedMovementId: a.linked_movement_id || '',
        createdByUserId: a.created_by_uid || '',
        createdByName: a.created_by_name || '',
        createdAt: a.created_at || new Date().toISOString(),
        updatedAt: a.updated_at || a.created_at || new Date().toISOString(),
      })),
    };
  } catch {
    return null;
  }
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase().slice(0, 160);
}

export function normalizeMobileNumber(raw: string): string {
  const cleaned = raw.trim().replace(/[\s\-()]/g, '');
  if (cleaned.startsWith('+880')) {
    return '0' + cleaned.slice(4);
  }
  if (cleaned.startsWith('880') && cleaned.length === 13) {
    return '0' + cleaned.slice(3);
  }
  return cleaned;
}

export function normalizeClientPhoneForMatch(raw: string): string {
  let digits = String(raw || '').replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  if (digits.startsWith('8801') && digits.length === 13) {
    return '0' + digits.slice(3);
  }
  if (digits.length === 10 && digits.startsWith('1')) {
    return '0' + digits;
  }
  return digits;
}

export interface RawClientPortalMatch {
  source: 'local' | 'supabase_pg' | 'supabase_rest';
  ownerId: string;
  clientId: string;
  clientName: string;
  businessName: string;
  businessAddress: string;
  businessPhone: string;
}

export async function findSupabasePgClientPortalMatches(
  targetPhone: string
): Promise<RawClientPortalMatch[]> {
  if (!targetPhone || activeDriver !== 'postgres' || !pgPool || !publicTablesReady) return [];
  try {
    const cliRes = await pgPool.query(
      `SELECT id, user_id, name, address, phone_number FROM public.clients WHERE phone_number IS NOT NULL AND phone_number <> ''`
    );
    const matched = cliRes.rows.filter(
      (row: any) => normalizeClientPhoneForMatch(row.phone_number || '') === targetPhone
    );
    if (matched.length === 0) return [];

    const ownerIds = Array.from(
      new Set(matched.map((r: any) => String(r.user_id || '')).filter(Boolean))
    );
    const profRes = await pgPool.query(
      `SELECT user_id, name, address, phone_number FROM public.profiles WHERE user_id = ANY($1::text[]) ORDER BY created_at ASC`,
      [ownerIds]
    );
    const profByOwner = new Map<string, any>();
    for (const pr of profRes.rows) {
      const uid = String(pr.user_id || '');
      if (uid && !profByOwner.has(uid)) {
        profByOwner.set(uid, pr);
      }
    }

    return matched.map((row: any) => {
      const uid = String(row.user_id || '');
      const prof = profByOwner.get(uid);
      return {
        source: 'supabase_pg' as const,
        ownerId: uid,
        clientId: String(row.id),
        clientName: String(row.name || ''),
        businessName: String(prof?.name || 'Business'),
        businessAddress: String(prof?.address || ''),
        businessPhone: String(prof?.phone_number || ''),
      };
    });
  } catch {
    return [];
  }
}

export async function findSupabasePgClientByPortalToken(
  portalToken: string
): Promise<{ ownerId: string; clientId: string } | null> {
  if (!portalToken || activeDriver !== 'postgres' || !pgPool || !publicTablesReady) return null;
  try {
    const res = await pgPool.query(
      `SELECT id, user_id FROM public.clients WHERE portal_token = $1 LIMIT 1`,
      [portalToken]
    );
    const row = res.rows[0];
    if (!row) return null;
    return { ownerId: String(row.user_id || ''), clientId: String(row.id || '') };
  } catch {
    return null;
  }
}

export async function loadSupabasePgClientPortalStatement(
  ownerId: string,
  clientId: string
): Promise<{
  client: Record<string, any>;
  profiles: Record<string, any>[];
  invoices: Array<{ invoice: Record<string, any>; lineItems: Record<string, any>[]; payments: Record<string, any>[] }>;
} | null> {
  if (!ownerId || !clientId || activeDriver !== 'postgres' || !pgPool || !publicTablesReady) {
    return null;
  }
  try {
    const [cliRes, profRes, invRes, lineRes, payRes] = await Promise.all([
      pgPool.query(
        `SELECT id, name, address, phone_number, email, created_at FROM public.clients WHERE id = $1 AND user_id = $2 LIMIT 1`,
        [clientId, ownerId]
      ),
      pgPool.query(
        `SELECT id, name, address, phone_number, email, tax_id, payment_notes, created_at FROM public.profiles WHERE user_id = $1 ORDER BY created_at ASC`,
        [ownerId]
      ),
      pgPool.query(
        `SELECT * FROM public.invoices WHERE user_id = $1 AND client_id = $2 AND status <> 'draft' ORDER BY issue_date DESC, created_at DESC`,
        [ownerId, clientId]
      ),
      pgPool.query(
        `SELECT * FROM public.invoice_line_items WHERE user_id = $1 ORDER BY sort_order ASC`,
        [ownerId]
      ),
      pgPool
        .query(
          `SELECT * FROM public.invoice_payments WHERE user_id = $1 ORDER BY payment_date DESC, created_at DESC`,
          [ownerId]
        )
        .catch(() => ({ rows: [] as Record<string, any>[] })),
    ]);

    const cli = cliRes.rows[0];
    if (!cli) return null;

    const linesByInv = new Map<string, any[]>();
    for (const ln of lineRes.rows) {
      const list = linesByInv.get(ln.invoice_id) || [];
      list.push(ln);
      linesByInv.set(ln.invoice_id, list);
    }

    const paysByInv = new Map<string, any[]>();
    for (const py of payRes.rows) {
      const list = paysByInv.get(py.invoice_id) || [];
      list.push(py);
      paysByInv.set(py.invoice_id, list);
    }

    return {
      client: cli,
      profiles: profRes.rows,
      invoices: invRes.rows.map((inv: any) => ({
        invoice: inv,
        lineItems: linesByInv.get(inv.id) || [],
        payments: paysByInv.get(inv.id) || [],
      })),
    };
  } catch {
    return null;
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export async function createSessionToken(userId: string): Promise<string> {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  await db.run(
    'INSERT INTO sessions (id, user_id, token_hash, expires_at) VALUES (?, ?, ?, ?)',
    generateId('ses'),
    userId,
    tokenHash,
    expiresAt
  );
  return rawToken;
}

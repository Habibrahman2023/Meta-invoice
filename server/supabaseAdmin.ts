import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_PUBLIC_KEY, SUPABASE_URL } from '../src/supabaseClient.js';

let cachedAdminClient: SupabaseClient | null = null;
let cachedAdminKey = '';
let cachedAdminUrl = '';
let adminVerifiedCache: { verified: boolean; checkedAt: number; error: string } | null = null;

function resolveServerSupabaseUrl(): string {
  const fromEnv = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const fallback = (SUPABASE_URL || '').trim();
  return (fromEnv || fallback).replace(/\/+$/, '');
}

function resolveServerPublicKey(): string {
  const fromEnv = (
    process.env.SUPABASE_PUBLIC_KEY ||
    process.env.VITE_SUPABASE_PUBLIC_KEY ||
    ''
  ).trim();
  const fallback = (SUPABASE_PUBLIC_KEY || '').trim();
  return fromEnv || fallback;
}

function resolveServiceRoleKey(): string {
  return (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
}

export function getSupabaseEnvStatus() {
  const url = resolveServerSupabaseUrl();
  const publicKey = resolveServerPublicKey();
  const serviceRoleKey = resolveServiceRoleKey();
  const hasExplicitEnvUrl = Boolean(
    (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim()
  );
  const hasExplicitEnvPublicKey = Boolean(
    (process.env.SUPABASE_PUBLIC_KEY || process.env.VITE_SUPABASE_PUBLIC_KEY || '').trim()
  );

  return {
    supabaseUrlConfigured: Boolean(url && /^https?:\/\//i.test(url)),
    supabasePublicKeyConfigured: Boolean(publicKey && publicKey.length >= 16),
    supabaseServiceRoleKeyConfigured: Boolean(serviceRoleKey && serviceRoleKey.length >= 16),
    usingEnvUrl: hasExplicitEnvUrl,
    usingEnvPublicKey: hasExplicitEnvPublicKey,
  };
}

export function getSupabaseAdminClient(): SupabaseClient | null {
  const url = resolveServerSupabaseUrl();
  const serviceKey = resolveServiceRoleKey();
  if (!url || !serviceKey) return null;

  if (cachedAdminClient && cachedAdminUrl === url && cachedAdminKey === serviceKey) {
    return cachedAdminClient;
  }

  cachedAdminUrl = url;
  cachedAdminKey = serviceKey;
  cachedAdminClient = createClient(url, serviceKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
  return cachedAdminClient;
}

export async function verifySupabaseAdminConnection(
  forceRefresh = false
): Promise<{ verified: boolean; error: string }> {
  const client = getSupabaseAdminClient();
  if (!client) {
    return { verified: false, error: '' };
  }

  if (!forceRefresh && adminVerifiedCache && Date.now() - adminVerifiedCache.checkedAt < 30_000) {
    return { verified: adminVerifiedCache.verified, error: adminVerifiedCache.error };
  }

  try {
    const { error } = await client.auth.admin.listUsers({ page: 1, perPage: 1 });
    if (error) {
      const msg = error.message || 'Invalid Supabase service role key.';
      adminVerifiedCache = { verified: false, checkedAt: Date.now(), error: msg };
      return { verified: false, error: msg };
    }
    adminVerifiedCache = { verified: true, checkedAt: Date.now(), error: '' };
    return { verified: true, error: '' };
  } catch (err: any) {
    const msg = err?.message || 'Unable to reach Supabase Auth Admin API.';
    adminVerifiedCache = { verified: false, checkedAt: Date.now(), error: msg };
    return { verified: false, error: msg };
  }
}

function toE164BangladeshPhone(rawMobile?: string): string | undefined {
  if (!rawMobile) return undefined;
  const cleaned = rawMobile.trim().replace(/[\s\-()]/g, '');
  if (!cleaned || cleaned.startsWith('cloud_') || cleaned.startsWith('__nomobile_')) return undefined;
  if (/^\+8801[3-9]\d{8}$/.test(cleaned)) return cleaned;
  if (/^8801[3-9]\d{8}$/.test(cleaned)) return `+${cleaned}`;
  if (/^01[3-9]\d{8}$/.test(cleaned)) return `+88${cleaned}`;
  if (/^\+\d{10,15}$/.test(cleaned)) return cleaned;
  return undefined;
}

function isUuid(val?: string | null): boolean {
  return Boolean(
    val &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val.trim())
  );
}

async function findSupabaseAuthUserByEmail(
  client: SupabaseClient,
  email: string
): Promise<string | null> {
  const target = email.trim().toLowerCase();
  if (!target) return null;
  for (let page = 1; page <= 5; page += 1) {
    const { data, error } = await client.auth.admin.listUsers({ page, perPage: 200 });
    if (error || !data?.users?.length) return null;
    const match = data.users.find((u) => (u.email || '').trim().toLowerCase() === target);
    if (match?.id) return match.id;
    if (data.users.length < 200) return null;
  }
  return null;
}

export interface SyncSupabaseAuthParams {
  existingAuthUid?: string;
  email?: string;
  mobileNumber?: string;
  password?: string;
  name: string;
  appUserId: string;
  role: 'owner' | 'manager' | 'staff';
  defaultCurrency?: string;
  defaultTemplate?: string;
  invoicePrefix?: string;
  defaultTaxRate?: number;
  updatePasswordIfExisting?: boolean;
}

/**
 * Automatically creates or updates the user in Supabase Auth (auth.users)
 * and keeps public.workspace_users in sync when SUPABASE_SERVICE_ROLE_KEY is configured.
 * Never throws so core signup/settings mutations remain resilient even during transient outages.
 */
export async function syncUserToSupabaseAuth(
  params: SyncSupabaseAuthParams
): Promise<{ authUid: string | null; synced: boolean }> {
  const client = getSupabaseAdminClient();
  if (!client) {
    return { authUid: null, synced: false };
  }

  const email = (params.email || '').trim().toLowerCase();
  const hasValidEmail = Boolean(email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email));
  const e164Phone = toE164BangladeshPhone(params.mobileNumber);
  const metadata = {
    full_name: params.name,
    mobile_number: params.mobileNumber || '',
    app_user_id: params.appUserId,
    role: params.role,
  };

  let resolvedAuthUid: string | null = isUuid(params.existingAuthUid)
    ? params.existingAuthUid!.trim()
    : null;

  try {
    // 1. Update existing linked Supabase Auth user
    if (resolvedAuthUid) {
      const updatePayload: Record<string, unknown> = {
        user_metadata: metadata,
      };
      if (hasValidEmail) {
        updatePayload.email = email;
        updatePayload.email_confirm = true;
      }
      if (e164Phone) {
        updatePayload.phone = e164Phone;
        updatePayload.phone_confirm = true;
      }
      if (params.password && params.password.length >= 6 && params.updatePasswordIfExisting) {
        updatePayload.password = params.password;
      }
      const { error } = await client.auth.admin.updateUserById(resolvedAuthUid, updatePayload);
      if (error) {
        console.warn('[SupabaseAuthSync] updateUserById warning:', error.message);
      }
    } else if (hasValidEmail || e164Phone) {
      // 2. Check if an Auth user already exists for this email before creating
      if (hasValidEmail) {
        const existingByEmail = await findSupabaseAuthUserByEmail(client, email);
        if (existingByEmail) {
          resolvedAuthUid = existingByEmail;
          const updatePayload: Record<string, unknown> = { user_metadata: metadata };
          if (e164Phone) {
            updatePayload.phone = e164Phone;
            updatePayload.phone_confirm = true;
          }
          if (params.password && params.password.length >= 6 && params.updatePasswordIfExisting) {
            updatePayload.password = params.password;
          }
          await client.auth.admin.updateUserById(resolvedAuthUid, updatePayload).catch(() => {});
        }
      }

      // 3. Create new Supabase Auth user
      if (!resolvedAuthUid) {
        const createPayload: Record<string, unknown> = {
          user_metadata: metadata,
        };
        if (hasValidEmail) {
          createPayload.email = email;
          createPayload.email_confirm = true;
        }
        if (e164Phone) {
          createPayload.phone = e164Phone;
          createPayload.phone_confirm = true;
        }
        if (params.password && params.password.length >= 6) {
          createPayload.password = params.password;
        }

        const { data, error } = await client.auth.admin.createUser(createPayload);
        if (!error && data?.user?.id) {
          resolvedAuthUid = data.user.id;
        } else if (error) {
          console.warn('[SupabaseAuthSync] createUser warning:', error.message);
        }
      }
    }

    // 4. Keep public.workspace_users synced for owner accounts (best-effort)
    if (resolvedAuthUid && params.role === 'owner') {
      try {
        await client.from('workspace_users').upsert({
          id: resolvedAuthUid,
          name: params.name.slice(0, 120) || 'Workspace Owner',
          email: hasValidEmail ? email : '',
          mobile_number: (params.mobileNumber || '').slice(0, 30),
          default_currency: params.defaultCurrency || 'BDT',
          default_template: params.defaultTemplate || 'classic',
          invoice_prefix: params.invoicePrefix || 'INV-',
          default_tax_rate: Number(params.defaultTaxRate || 0),
          updated_at: new Date().toISOString(),
        });
      } catch {
        // Ignore if public.workspace_users has not been initialized yet
      }
    }

    return { authUid: resolvedAuthUid, synced: Boolean(resolvedAuthUid) };
  } catch (err: any) {
    console.warn('[SupabaseAuthSync] non-fatal sync error:', err?.message || err);
    return { authUid: resolvedAuthUid, synced: false };
  }
}

import { SUPABASE_PUBLIC_KEY, SUPABASE_URL } from '../src/supabaseClient.js';

export interface VerifiedSupabaseToken {
  uid: string;
  email: string;
  name: string;
}

export async function verifySupabaseAccessToken(
  accessToken: string
): Promise<VerifiedSupabaseToken | null> {
  if (typeof accessToken !== 'string') return null;
  const trimmed = accessToken.trim();
  if (!trimmed || trimmed.split('.').length !== 3) return null;

  const baseUrl = (
    process.env.SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    SUPABASE_URL ||
    ''
  ).replace(/\/+$/, '');
  const apiKey =
    process.env.SUPABASE_PUBLIC_KEY ||
    process.env.VITE_SUPABASE_PUBLIC_KEY ||
    SUPABASE_PUBLIC_KEY ||
    '';
  if (!baseUrl || !apiKey) return null;

  try {
    const res = await fetch(`${baseUrl}/auth/v1/user`, {
      method: 'GET',
      headers: {
        apikey: apiKey,
        Authorization: `Bearer ${trimmed}`,
      },
    });
    if (!res.ok) return null;

    const user = (await res.json()) as {
      id?: string;
      email?: string;
      user_metadata?: {
        full_name?: string;
        name?: string;
      };
    };

    const uid = typeof user?.id === 'string' ? user.id.trim() : '';
    const email = typeof user?.email === 'string' ? user.email.trim().toLowerCase() : '';
    if (!uid || uid.length > 128 || !email || !email.includes('@')) {
      return null;
    }

    const metaName =
      typeof user?.user_metadata?.full_name === 'string' && user.user_metadata.full_name.trim()
        ? user.user_metadata.full_name.trim()
        : typeof user?.user_metadata?.name === 'string' && user.user_metadata.name.trim()
          ? user.user_metadata.name.trim()
          : '';

    return {
      uid,
      email,
      name: metaName || email.split('@')[0],
    };
  } catch {
    return null;
  }
}

import { supabase } from '../supabaseClient.js';

export { supabase };

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface SupabaseErrorInfo {
  error: string;
  code?: string;
  operationType: OperationType;
  path: string | null;
}

export function isMissingSupabaseTableError(error: unknown): boolean {
  const anyErr = error as { code?: string; message?: string; details?: string } | null;
  const code = String(anyErr?.code || '').toUpperCase();
  const msg = `${anyErr?.message || ''} ${anyErr?.details || ''}`.toLowerCase();
  return (
    code === 'PGRST205' ||
    code === '42P01' ||
    msg.includes('could not find the table') ||
    msg.includes('relation') && msg.includes('does not exist')
  );
}

export function handleSupabaseError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  if (isMissingSupabaseTableError(error)) {
    throw new Error(
      'Supabase database tables are not created yet. Please run supabase/schema.sql in your Supabase SQL Editor first.'
    );
  }
  const anyErr = error as { code?: string; message?: string } | null;
  const message =
    anyErr?.message || (error instanceof Error ? error.message : String(error)) || 'Supabase error';
  const errInfo: SupabaseErrorInfo = {
    error: message,
    code: anyErr?.code,
    operationType,
    path,
  };
  console.error('Supabase Error:', JSON.stringify(errInfo));
  throw new Error(message);
}

export async function getSupabaseAccessToken(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token || '';
}

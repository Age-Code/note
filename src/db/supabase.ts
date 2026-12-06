/**
 * Supabase 연결. .env.local에 VITE_SUPABASE_URL과 VITE_SUPABASE_ANON_KEY(공개 키)를 넣으면 켜진다.
 * 없으면 로그인 없이 이 브라우저에만 저장하는 모드로 동작한다.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { RpcSyncServer } from '../core/rpcServer';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY) as string | undefined;

export const supabase: SupabaseClient | null = url && key ? createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } }) : null;

export function supabaseSyncServer(client: SupabaseClient) {
  return new RpcSyncServer(async (fn, args) => {
    const { data, error } = await client.rpc(fn, args);
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    return data;
  });
}

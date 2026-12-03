import { createClient } from '@supabase/supabase-js';
import { getSupabaseAuthStorageKey } from './offlineSupabaseSession';

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL || '').trim();
const supabaseAnonKey = (
  import.meta.env.VITE_SUPABASE_ANON_KEY ||
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  ''
).trim();

export const supabaseAuthStorageKey = supabaseUrl ? getSupabaseAuthStorageKey(supabaseUrl) : null;

export const supabase =
  supabaseUrl && supabaseAnonKey
    ? createClient(supabaseUrl, supabaseAnonKey, { auth: { storageKey: supabaseAuthStorageKey } })
    : null;

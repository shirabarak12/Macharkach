import { createClient } from '@supabase/supabase-js';
import type { Database } from './database.types';
import { env } from './env';

// The publishable key is public by design; Row Level Security protects the data (architecture §3).
export const supabase = createClient<Database>(env.supabaseUrl, env.supabaseKey, {
  auth: {
    flowType: 'pkce',
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});

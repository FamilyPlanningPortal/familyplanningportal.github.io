import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

export const isConfigured =
  !SUPABASE_URL.includes('YOUR-PROJECT') && !SUPABASE_ANON_KEY.includes('YOUR-ANON-KEY');

export const sb = isConfigured ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

/**
 * A throwaway client for creating barangay logins, so Admin stays signed in.
 * Requires "Confirm email" to be OFF in Supabase Authentication settings.
 */
export function tempClient() {
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'fp-temp-auth' },
  });
}

// Barangay accounts sign in with their BHS name. Supabase needs an email,
// so the BHS name is turned into one behind the scenes (no email is ever sent).
const USER_DOMAIN = 'users.familyplanningportal.github.io';

export function usernameToEmail(name) {
  const v = String(name || '').trim();
  if (v.includes('@')) return v.toLowerCase();
  const slug = v.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/ñ/g, 'n').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return `${slug}@${USER_DOMAIN}`;
}

export const isUsernameEmail = (email) => String(email || '').endsWith('@' + USER_DOMAIN);

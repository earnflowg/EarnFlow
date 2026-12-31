import { createClient } from '@supabase/supabase-js';
import { getDeviceHash } from './utils/device.js';

const TOKEN_KEY = 'earnflow_token';
const PENDING_REF_KEY = 'earnflow_pending_ref';
let supabaseClient = null;
let pendingSupabaseExchange = null;

export function getStoredToken() {
  return localStorage.getItem(TOKEN_KEY) || '';
}

export function setStoredToken(token) {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

export function getPendingReferral() {
  return (localStorage.getItem(PENDING_REF_KEY) || '').trim().toUpperCase();
}

export function setPendingReferral(code) {
  const cleaned = typeof code === 'string' ? code.trim().toUpperCase() : '';
  if (cleaned) {
    localStorage.setItem(PENDING_REF_KEY, cleaned);
  } else {
    localStorage.removeItem(PENDING_REF_KEY);
  }
}

export async function exchangeSupabaseSession(accessToken, explicitReferralCode = '') {
  if (!accessToken) {
    throw new Error('Missing Supabase session token.');
  }
  if (pendingSupabaseExchange) {
    return pendingSupabaseExchange;
  }

  pendingSupabaseExchange = (async () => {
    const exchanged = await apiRequest('/auth/supabase-session', {
      method: 'POST',
      body: JSON.stringify({ accessToken })
    });
    setStoredToken(exchanged.token);

    const pendingRef = (explicitReferralCode || getPendingReferral()).trim().toUpperCase();
    if (pendingRef) {
      try {
        await apiRequest('/earn/referral/apply', {
          method: 'POST',
          body: JSON.stringify({ referralCode: pendingRef })
        });
      } catch {
        // Ignore if account already had a referrer or self-referral was blocked
      } finally {
        setPendingReferral('');
      }
    }

    return exchanged;
  })().finally(() => {
    pendingSupabaseExchange = null;
  });

  return pendingSupabaseExchange;
}

export function getSupabaseClient(url, anonKey) {
  if (!url || !anonKey) return null;
  if (!supabaseClient) {
    supabaseClient = createClient(url, anonKey);
  }
  return supabaseClient;
}

export async function apiRequest(path, options = {}) {
  const token = getStoredToken();
  const deviceHash = await getDeviceHash();
  const headers = {
    'Content-Type': 'application/json',
    'X-Device-Hash': deviceHash,
    ...(options.headers || {})
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`/api/v1${path}`, {
    ...options,
    headers
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

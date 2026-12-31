import { useEffect, useState } from 'react';
import { Coins, KeyRound, Lock, ShieldCheck, Sparkles, UserCheck } from 'lucide-react';
import {
  apiRequest,
  exchangeSupabaseSession,
  getPendingReferral,
  getSupabaseClient,
  setPendingReferral,
  setStoredToken
} from '../api.js';

export default function AuthView({ config, onSuccess }) {
  const [mode, setMode] = useState('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [referralCode, setReferralCode] = useState(() => getPendingReferral());
  const [ownerOpen, setOwnerOpen] = useState(false);
  const [ownerEmail, setOwnerEmail] = useState('');
  const [ownerPassword, setOwnerPassword] = useState('');
  const [ownerPin, setOwnerPin] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const ref = params.get('ref');
    if (ref) {
      const normalizedRef = ref.trim().toUpperCase();
      setReferralCode(normalizedRef);
      setPendingReferral(normalizedRef);
      setMode('register');
    }
    if (params.get('owner') === '1' || window.location.hash === '#owner-admin') {
      setOwnerOpen(true);
    }
  }, []);

  async function handleDemoUser() {
    setError('');
    setInfo('');
    setLoading(true);
    try {
      const data = await apiRequest('/auth/google-demo', {
        method: 'POST',
        body: JSON.stringify({ preset: 'user' })
      });
      setStoredToken(data.token);
      await onSuccess(data.user, { adminVerified: false });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleSupabaseGoogle() {
    setError('');
    setInfo('');
    if (referralCode.trim()) {
      setPendingReferral(referralCode);
    }
    const client = getSupabaseClient(config.supabaseUrl, config.supabaseKey);
    if (!client) {
      return handleDemoUser();
    }
    setLoading(true);
    try {
      const { error: oauthErr } = await client.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: window.location.origin }
      });
      if (oauthErr) throw oauthErr;
    } catch (err) {
      setError(
        `${err.message}. Tip: Enable Google provider in Supabase Dashboard → Authentication → Providers → Google, or use Email / Demo User below.`
      );
      setLoading(false);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setInfo('');
    setLoading(true);
    try {
      const isLocalDemoEmail = email.trim().toLowerCase().endsWith('.local');
      const client = config.supabaseEnabled && !isLocalDemoEmail
        ? getSupabaseClient(config.supabaseUrl, config.supabaseKey)
        : null;

      if (client) {
        if (mode === 'register') {
          if (referralCode.trim()) {
            setPendingReferral(referralCode);
          }
          const { data: supaData, error: supaErr } = await client.auth.signUp({
            email,
            password,
            options: {
              emailRedirectTo: window.location.origin,
              data: { full_name: fullName }
            }
          });
          if (supaErr) throw supaErr;
          if (!supaData.session) {
            setInfo('Account created in Supabase! Check your email inbox on this device to confirm, then sign in.');
            setLoading(false);
            return;
          }
          const exchanged = await exchangeSupabaseSession(supaData.session.access_token, referralCode);
          await onSuccess(exchanged.user, { adminVerified: exchanged.adminVerified });
          return;
        } else {
          const { data: supaData, error: supaErr } = await client.auth.signInWithPassword({ email, password });
          if (supaErr) throw supaErr;
          const exchanged = await exchangeSupabaseSession(supaData.session.access_token, referralCode);
          await onSuccess(exchanged.user, { adminVerified: exchanged.adminVerified });
          return;
        }
      }

      const endpoint = mode === 'register' ? '/auth/register' : '/auth/login';
      const data = await apiRequest(endpoint, {
        method: 'POST',
        body: JSON.stringify({
          email,
          password,
          fullName,
          referralCode: mode === 'register' ? referralCode : undefined
        })
      });
      setStoredToken(data.token);
      await onSuccess(data.user, { adminVerified: false });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleOwnerLogin(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const data = await apiRequest('/auth/owner-login', {
        method: 'POST',
        body: JSON.stringify({
          email: ownerEmail,
          password: ownerPassword,
          adminPin: ownerPin
        })
      });
      setStoredToken(data.token);
      await onSuccess(data.user, { adminVerified: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={{ maxWidth: 480, margin: '40px auto 24px', padding: '0 16px' }}>
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
          <div className="brand-badge">
            <Coins size={20} />
          </div>
          <div>
            <h2 style={{ margin: 0 }}>{config.siteName}</h2>
            <p className="muted" style={{ margin: 0, fontSize: '0.88rem' }}>
              Watch videos, read articles, claim daily streaks &amp; spin ({config.coinsPerRupee} coins = ₹1)
            </p>
          </div>
        </div>

        {!ownerOpen ? (
          <>
            <button
              type="button"
              className="btn btn-primary"
              style={{ width: '100%', marginBottom: 10 }}
              onClick={handleSupabaseGoogle}
              disabled={loading}
            >
              <Sparkles size={18} />
              {config.supabaseEnabled ? 'Continue with Google (Supabase Auth)' : 'Continue with Google (Local Preview)'}
            </button>

            {config.demoAuthEnabled && (
              <button
                type="button"
                className="btn btn-secondary"
                style={{ width: '100%', marginBottom: 14 }}
                onClick={handleDemoUser}
                disabled={loading}
              >
                <UserCheck size={16} /> Preview as Demo User
              </button>
            )}

            <div className="tabs" style={{ marginTop: 10 }}>
              <button
                type="button"
                className={`tab-btn ${mode === 'login' ? 'active' : ''}`}
                onClick={() => setMode('login')}
              >
                Email Sign In
              </button>
              <button
                type="button"
                className={`tab-btn ${mode === 'register' ? 'active' : ''}`}
                onClick={() => setMode('register')}
              >
                Create Account
              </button>
            </div>

            <form onSubmit={handleSubmit}>
              {mode === 'register' && (
                <div className="field">
                  <label>Full Name</label>
                  <input
                    className="input"
                    type="text"
                    placeholder="Your name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    required
                  />
                </div>
              )}
              <div className="field">
                <label>Email</label>
                <input
                  className="input"
                  type="email"
                  placeholder="name@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>
              <div className="field">
                <label>Password</label>
                <input
                  className="input"
                  type="password"
                  placeholder="Minimum 6 characters"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </div>
              {mode === 'register' && (
                <div className="field">
                  <label>Referral Code (Optional)</label>
                  <input
                    className="input"
                    type="text"
                    placeholder="e.g. EFRAHUL1"
                    value={referralCode}
                    onChange={(e) => setReferralCode(e.target.value.toUpperCase())}
                  />
                </div>
              )}
              {error && <p style={{ color: '#fca5a5', fontSize: '0.88rem', marginBottom: 12 }}>{error}</p>}
              {info && <p style={{ color: '#6ee7b7', fontSize: '0.88rem', marginBottom: 12 }}>{info}</p>}
              <button className="btn btn-secondary" style={{ width: '100%' }} type="submit" disabled={loading}>
                {loading ? 'Please wait...' : mode === 'register' ? 'Sign Up with Email' : 'Sign In with Email'}
              </button>
            </form>
          </>
        ) : (
          <form onSubmit={handleOwnerLogin}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <span className="badge amber">
                <Lock size={13} /> Owner Admin Verification
              </span>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ padding: '5px 10px', fontSize: '0.8rem' }}
                onClick={() => {
                  setOwnerOpen(false);
                  setError('');
                }}
              >
                Back to User Login
              </button>
            </div>
            <div className="field">
              <label>Owner Email</label>
              <input
                className="input"
                type="email"
                placeholder="Owner email in ADMIN_EMAILS"
                value={ownerEmail}
                onChange={(e) => setOwnerEmail(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label>Owner Password</label>
              <input
                className="input"
                type="password"
                placeholder="Admin account password"
                value={ownerPassword}
                onChange={(e) => setOwnerPassword(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label>Admin Security PIN</label>
              <input
                className="input"
                type="password"
                placeholder="6-digit Owner Security PIN"
                value={ownerPin}
                onChange={(e) => setOwnerPin(e.target.value)}
                required
              />
            </div>
            {error && <p style={{ color: '#fca5a5', fontSize: '0.88rem', marginBottom: 12 }}>{error}</p>}
            <button className="btn btn-primary" style={{ width: '100%' }} type="submit" disabled={loading}>
              <KeyRound size={16} />
              {loading ? 'Verifying...' : 'Unlock Owner Admin Panel'}
            </button>
          </form>
        )}

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
            flexWrap: 'wrap',
            marginTop: 16,
            paddingTop: 12,
            borderTop: '1px solid var(--border)',
            fontSize: '0.78rem'
          }}
        >
          <span className="muted">
            <ShieldCheck size={13} style={{ verticalAlign: 'middle', marginRight: 4 }} />
            1-Device Lock &amp; Anti-Clone Active
          </span>
          {!ownerOpen && (
            <button
              type="button"
              onClick={() => {
                setOwnerOpen(true);
                setError('');
              }}
              style={{
                background: 'none',
                border: 'none',
                color: '#94a3b8',
                cursor: 'pointer',
                padding: 0,
                textDecoration: 'underline'
              }}
            >
              Owner Admin Access
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

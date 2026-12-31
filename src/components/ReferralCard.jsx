import { useState } from 'react';
import { Check, Copy, MessageCircle, ShieldCheck, Users } from 'lucide-react';
import { apiRequest } from '../api.js';

export default function ReferralCard({ referral, onApplied, notify }) {
  const [copied, setCopied] = useState(false);
  const [codeInput, setCodeInput] = useState('');
  const [applying, setApplying] = useState(false);

  if (!referral?.enabled) return null;

  const inviteUrl = `${window.location.origin}?ref=${referral.referralCode}`;
  const whatsappShareUrl = `https://wa.me/?text=${encodeURIComponent(
    `Earn coins daily on EarnFlow by watching videos, reading guides, playing quizzes & scratch cards! Join with my link to unlock +${referral.refereeBonusCoins} welcome bonus coins: ${inviteUrl}`
  )}`;

  async function copyInvite() {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      notify('Referral invite link copied!');
      setTimeout(() => setCopied(false), 2500);
    } catch {
      notify(`Share code: ${referral.referralCode}`);
    }
  }

  async function handleApply(e) {
    e.preventDefault();
    if (!codeInput.trim()) return;
    setApplying(true);
    try {
      const res = await apiRequest('/earn/referral/apply', {
        method: 'POST',
        body: JSON.stringify({ referralCode: codeInput.trim() })
      });
      notify(res.message);
      setCodeInput('');
      await onApplied();
    } catch (err) {
      notify(err.message, true);
    } finally {
      setApplying(false);
    }
  }

  return (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Users size={18} color="#34d399" /> Invite Friends &amp; Earn
          </h3>
          <p className="muted" style={{ margin: '4px 0 0', fontSize: '0.86rem' }}>
            You get +{referral.referrerBonusCoins} coins &amp; friend gets +{referral.refereeBonusCoins} coins after their 1st verified Video or Article.
          </p>
        </div>
        <span className="badge green">
          <ShieldCheck size={13} /> Anti-Clone Protected
        </span>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        <div
          style={{
            padding: '10px 14px',
            borderRadius: 12,
            background: '#0b1122',
            border: '1px dashed rgba(16, 185, 129, 0.5)',
            fontFamily: 'monospace',
            fontWeight: 800,
            letterSpacing: '0.1em',
            fontSize: '1.05rem',
            color: '#6ee7b7'
          }}
        >
          {referral.referralCode}
        </div>
        <button type="button" className="btn btn-primary" onClick={copyInvite}>
          {copied ? <Check size={16} /> : <Copy size={16} />}
          {copied ? 'Copied Link!' : 'Copy Invite Link'}
        </button>
        <a
          href={whatsappShareUrl}
          target="_blank"
          rel="noreferrer"
          className="btn btn-whatsapp"
        >
          <MessageCircle size={16} />
          Share on WhatsApp
        </a>
        <span className="badge">
          Invited: {referral.totalInvited} • Rewarded: {referral.totalRewarded} (+{referral.totalEarnedCoins} coins)
        </span>
      </div>

      {referral.canApplyCode && (
        <form onSubmit={handleApply} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', paddingTop: 6, borderTop: '1px solid var(--border)' }}>
          <input
            className="input"
            style={{ flex: '1 1 200px' }}
            placeholder="Have a friend's referral code? Enter here"
            value={codeInput}
            onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
          />
          <button className="btn btn-secondary" type="submit" disabled={applying}>
            {applying ? 'Applying...' : 'Apply Referral Code'}
          </button>
        </form>
      )}
    </div>
  );
}

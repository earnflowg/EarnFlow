import { useEffect, useState } from 'react';
import { ArrowUpRight, Lock, ShieldCheck, Wallet } from 'lucide-react';
import { apiRequest } from '../api.js';

export default function WalletView({ onBalanceChange, notify }) {
  const [data, setData] = useState(null);
  const [coins, setCoins] = useState('');
  const [payoutMethod, setPayoutMethod] = useState('upi');
  const [payoutDestination, setPayoutDestination] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function loadWallet() {
    try {
      const res = await apiRequest('/wallet');
      setData(res);
      if (!coins) {
        setCoins(String(res.minWithdrawalCoins));
      }
      if (res.boundUpiId) {
        setPayoutMethod('upi');
        setPayoutDestination(res.boundUpiId);
      }
      onBalanceChange(res.wallet);
    } catch (err) {
      notify(err.message, true);
    }
  }

  useEffect(() => {
    loadWallet();
  }, []);

  async function handleWithdraw(e) {
    e.preventDefault();
    setSubmitting(true);
    try {
      await apiRequest('/wallet/withdraw', {
        method: 'POST',
        body: JSON.stringify({
          coins: Number(coins),
          payoutMethod,
          payoutDestination
        })
      });
      notify('Withdrawal submitted! Coins are locked until manual admin verification.');
      await loadWallet();
    } catch (err) {
      notify(err.message, true);
    } finally {
      setSubmitting(false);
    }
  }

  if (!data) return <div className="card">Loading wallet...</div>;

  const previewInr = ((Number(coins) || 0) / data.coinsPerRupee).toFixed(2);
  const isUpiLocked = Boolean(data.boundUpiId && payoutMethod === 'upi');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div className="grid-3">
        <div className="card">
          <div className="muted">Available Balance</div>
          <div className="stat-value">{data.wallet.available_coins} coins</div>
          <span className="badge green">≈ ₹{data.availableInr} ({data.coinsPerRupee} coins = ₹1)</span>
        </div>
        <div className="card">
          <div className="muted">Locked for Manual Review</div>
          <div className="stat-value">{data.wallet.locked_coins} coins</div>
          <span className="badge amber">
            <Lock size={12} /> Held during verification
          </span>
        </div>
        <div className="card">
          <div className="muted">Lifetime Earned</div>
          <div className="stat-value">{data.wallet.lifetime_coins} coins</div>
          <span className="badge">Min withdrawal: ₹{data.minWithdrawalInr}</span>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <h3 style={{ margin: 0 }}>Request Manual Withdrawal</h3>
            {data.boundUpiId && (
              <span className="badge green">
                <ShieldCheck size={13} /> Linked UPI: {data.boundUpiId}
              </span>
            )}
          </div>
          <p className="muted" style={{ fontSize: '0.86rem', marginTop: 8 }}>
            Minimum ₹{data.minWithdrawalInr} ({data.minWithdrawalCoins} coins). Each UPI ID / mobile UPI number can only be linked to one account permanently.
          </p>
          <form onSubmit={handleWithdraw}>
            <div className="field">
              <label>Coins to Withdraw (≈ ₹{previewInr})</label>
              <input
                className="input"
                type="number"
                min={data.minWithdrawalCoins}
                value={coins}
                onChange={(e) => setCoins(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label>Payout Method</label>
              <select
                className="input"
                value={payoutMethod}
                onChange={(e) => {
                  const nextMethod = e.target.value;
                  setPayoutMethod(nextMethod);
                  if (nextMethod === 'upi' && data.boundUpiId) {
                    setPayoutDestination(data.boundUpiId);
                  } else if (nextMethod === 'bank') {
                    setPayoutDestination('');
                  }
                }}
              >
                <option value="upi">UPI ID (Manual Transfer)</option>
                <option value="bank">Bank Account + IFSC</option>
              </select>
            </div>
            <div className="field">
              <label>
                {payoutMethod === 'upi'
                  ? isUpiLocked
                    ? 'Bound UPI ID (Locked to this account)'
                    : 'Your UPI ID (Will be permanently linked)'
                  : 'Bank Account Number & IFSC'}
              </label>
              <input
                className="input"
                type="text"
                readOnly={isUpiLocked}
                placeholder={payoutMethod === 'upi' ? 'e.g. 9876543210@ybl or rahul@okicici' : 'Account No, IFSC, Holder Name'}
                value={payoutDestination}
                onChange={(e) => setPayoutDestination(e.target.value)}
                required
              />
            </div>
            <button
              className="btn btn-primary"
              type="submit"
              disabled={submitting || data.wallet.available_coins < data.minWithdrawalCoins}
            >
              <ArrowUpRight size={16} />
              {submitting ? 'Submitting...' : 'Submit Withdrawal Request'}
            </button>
          </form>
        </div>

        <div className="card">
          <h3>Withdrawal Requests</h3>
          {data.withdrawals.length === 0 ? (
            <p className="muted">No withdrawal requests yet.</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Amount</th>
                    <th>Destination</th>
                    <th>Status</th>
                    <th>UTR / Note</th>
                  </tr>
                </thead>
                <tbody>
                  {data.withdrawals.map((w) => (
                    <tr key={w.id}>
                      <td>
                        <strong>₹{w.amount_inr}</strong>
                        <div className="muted" style={{ fontSize: '0.78rem' }}>{w.coins_locked} coins</div>
                      </td>
                      <td>{w.payout_destination}</td>
                      <td>
                        <span className={`badge ${w.status === 'paid' ? 'green' : w.status === 'rejected' ? 'red' : 'amber'}`}>
                          {w.status}
                        </span>
                      </td>
                      <td style={{ fontSize: '0.82rem' }}>{w.utr_reference || w.admin_note || 'Pending review'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
          <Wallet size={18} />
          <h3 style={{ margin: 0 }}>Coin Ledger</h3>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Type</th>
                <th>Description</th>
                <th>Coins</th>
              </tr>
            </thead>
            <tbody>
              {data.transactions.map((tx) => (
                <tr key={tx.id}>
                  <td style={{ fontSize: '0.82rem' }}>{new Date(tx.created_at).toLocaleString()}</td>
                  <td><span className="badge">{tx.tx_type}</span></td>
                  <td>{tx.description}</td>
                  <td style={{ fontWeight: 700, color: tx.coins >= 0 ? '#6ee7b7' : '#fca5a5' }}>
                    {tx.coins > 0 ? `+${tx.coins}` : tx.coins}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

import { useEffect, useState } from 'react';
import { Check, Plus, Save, ShieldAlert, Trash2, X } from 'lucide-react';
import { apiRequest } from '../api.js';

export default function AdminView({ activeTab, onTabChange, onSettingsUpdated, notify }) {
  const [internalTab, setInternalTab] = useState('withdrawals');
  const tab = activeTab || internalTab;
  const setTab = onTabChange || setInternalTab;
  const [overview, setOverview] = useState(null);
  const [settings, setSettings] = useState(null);
  const [segmentsInput, setSegmentsInput] = useState('');
  const [streakInput, setStreakInput] = useState('');
  const [scratchInput, setScratchInput] = useState('');
  const [withdrawals, setWithdrawals] = useState([]);
  const [videos, setVideos] = useState([]);
  const [articles, setArticles] = useState([]);
  const [quizzes, setQuizzes] = useState([]);
  const [users, setUsers] = useState([]);
  const [securityLogs, setSecurityLogs] = useState([]);
  const [utrInputs, setUtrInputs] = useState({});
  const [noteInputs, setNoteInputs] = useState({});

  const [newVideo, setNewVideo] = useState({
    title: '',
    video_url: '',
    category: 'Featured',
    duration_seconds: 15,
    reward_coins: '',
    description: ''
  });
  const [newArticle, setNewArticle] = useState({
    title: '',
    category: 'Guides',
    summary: '',
    content: '',
    read_seconds: 12,
    reward_coins: ''
  });
  const [newQuiz, setNewQuiz] = useState({
    question: '',
    option0: '',
    option1: '',
    option2: '',
    option3: '',
    correct_index: 0,
    category: 'General',
    reward_coins: ''
  });

  async function loadAll() {
    try {
      const [ov, st, wr, vd, ar, qz, us, sl] = await Promise.all([
        apiRequest('/admin/overview'),
        apiRequest('/admin/settings'),
        apiRequest('/admin/withdrawals'),
        apiRequest('/admin/videos'),
        apiRequest('/admin/articles'),
        apiRequest('/admin/quizzes'),
        apiRequest('/admin/users'),
        apiRequest('/admin/security-logs')
      ]);
      setOverview(ov);
      setSettings(st.settings);
      setSegmentsInput(st.settings.spin_segments.join(', '));
      setStreakInput((st.settings.streak_rewards || [10, 15, 25, 35, 50, 75, 150]).join(', '));
      setScratchInput((st.settings.scratch_rewards || [5, 10, 15, 25, 35, 50]).join(', '));
      setWithdrawals(wr.requests);
      setVideos(vd.items);
      setArticles(ar.items);
      setQuizzes(qz.items || []);
      setUsers(us.users);
      setSecurityLogs(sl.logs || []);
    } catch (err) {
      notify(err.message, true);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function saveSettings(e) {
    e.preventDefault();
    try {
      const rawSegments = segmentsInput
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      const parsedSegments = rawSegments.map((s) => Math.floor(Number(s)));

      if (
        parsedSegments.length < 2 ||
        parsedSegments.length > 12 ||
        parsedSegments.some((n) => !Number.isFinite(n) || n < 0)
      ) {
        notify('Spin Wheel Segments must be 2 to 12 valid non-negative numbers.', true);
        return;
      }

      const rawStreak = streakInput
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      const parsedStreak = rawStreak.map((s) => Math.floor(Number(s)));

      if (parsedStreak.length !== 7 || parsedStreak.some((n) => !Number.isFinite(n) || n < 0)) {
        notify('Please enter exactly 7 valid non-negative coin values for Day 1 to Day 7 Streak.', true);
        return;
      }

      const rawScratch = scratchInput
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      const parsedScratch = rawScratch.map((s) => Math.floor(Number(s)));

      if (
        parsedScratch.length < 1 ||
        parsedScratch.length > 12 ||
        parsedScratch.some((n) => !Number.isFinite(n) || n < 0)
      ) {
        notify('Scratch Rewards must contain 1 to 12 non-negative coin values.', true);
        return;
      }

      const res = await apiRequest('/admin/settings', {
        method: 'PUT',
        body: JSON.stringify({
          ...settings,
          spin_segments: parsedSegments,
          streak_rewards: parsedStreak,
          scratch_rewards: parsedScratch
        })
      });
      setSettings(res.settings);
      setSegmentsInput(res.settings.spin_segments.join(', '));
      setStreakInput(res.settings.streak_rewards.join(', '));
      setScratchInput((res.settings.scratch_rewards || [5, 10, 15, 25, 35, 50]).join(', '));
      notify('Platform rules, streak & security settings updated!');
      onSettingsUpdated();
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function handleApproveWithdrawal(id) {
    try {
      await apiRequest(`/admin/withdrawals/${id}/approve`, {
        method: 'POST',
        body: JSON.stringify({
          utrReference: utrInputs[id] || '',
          adminNote: noteInputs[id] || ''
        })
      });
      notify('Withdrawal approved & marked paid!');
      await loadAll();
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function handleRejectWithdrawal(id) {
    try {
      await apiRequest(`/admin/withdrawals/${id}/reject`, {
        method: 'POST',
        body: JSON.stringify({
          adminNote: noteInputs[id] || 'Verification failed'
        })
      });
      notify('Withdrawal rejected & coins refunded to user.');
      await loadAll();
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function createVideo(e) {
    e.preventDefault();
    try {
      await apiRequest('/admin/videos', { method: 'POST', body: JSON.stringify(newVideo) });
      setNewVideo({ title: '', video_url: '', category: 'Featured', duration_seconds: 15, reward_coins: '', description: '' });
      notify('Video added!');
      await loadAll();
      onSettingsUpdated();
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function toggleVideo(item) {
    try {
      await apiRequest(`/admin/videos/${item.id}`, {
        method: 'PUT',
        body: JSON.stringify({ is_active: !item.is_active })
      });
      notify(item.is_active ? 'Video paused.' : 'Video activated.');
      await loadAll();
      onSettingsUpdated();
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function deleteVideo(id) {
    try {
      await apiRequest(`/admin/videos/${id}`, { method: 'DELETE' });
      notify('Video deleted.');
      await loadAll();
      onSettingsUpdated();
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function createArticle(e) {
    e.preventDefault();
    try {
      await apiRequest('/admin/articles', { method: 'POST', body: JSON.stringify(newArticle) });
      setNewArticle({ title: '', category: 'Guides', summary: '', content: '', read_seconds: 12, reward_coins: '' });
      notify('Article added!');
      await loadAll();
      onSettingsUpdated();
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function toggleArticle(item) {
    try {
      await apiRequest(`/admin/articles/${item.id}`, {
        method: 'PUT',
        body: JSON.stringify({ is_active: !item.is_active })
      });
      notify(item.is_active ? 'Article paused.' : 'Article activated.');
      await loadAll();
      onSettingsUpdated();
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function deleteArticle(id) {
    try {
      await apiRequest(`/admin/articles/${id}`, { method: 'DELETE' });
      notify('Article deleted.');
      await loadAll();
      onSettingsUpdated();
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function createQuiz(e) {
    e.preventDefault();
    try {
      await apiRequest('/admin/quizzes', {
        method: 'POST',
        body: JSON.stringify({
          question: newQuiz.question,
          options: [newQuiz.option0, newQuiz.option1, newQuiz.option2, newQuiz.option3],
          correct_index: Number(newQuiz.correct_index),
          category: newQuiz.category,
          reward_coins: newQuiz.reward_coins
        })
      });
      setNewQuiz({
        question: '',
        option0: '',
        option1: '',
        option2: '',
        option3: '',
        correct_index: 0,
        category: 'General',
        reward_coins: ''
      });
      notify('Quiz question added!');
      await loadAll();
      onSettingsUpdated();
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function toggleQuiz(item) {
    try {
      await apiRequest(`/admin/quizzes/${item.id}`, {
        method: 'PUT',
        body: JSON.stringify({ is_active: !item.is_active })
      });
      notify(item.is_active ? 'Quiz paused.' : 'Quiz activated.');
      await loadAll();
      onSettingsUpdated();
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function deleteQuiz(id) {
    try {
      await apiRequest(`/admin/quizzes/${id}`, { method: 'DELETE' });
      notify('Quiz deleted.');
      await loadAll();
      onSettingsUpdated();
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function toggleBan(user) {
    try {
      await apiRequest(`/admin/users/${user.id}/status`, {
        method: 'POST',
        body: JSON.stringify({ isBanned: !user.is_banned })
      });
      notify(user.is_banned ? 'User unbanned.' : 'User suspended.');
      await loadAll();
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function resetUserLock(userId, type) {
    try {
      await apiRequest(`/admin/users/${userId}/${type === 'device' ? 'reset-device' : 'reset-upi'}`, {
        method: 'POST'
      });
      notify(type === 'device' ? 'Device lock cleared.' : 'Linked UPI cleared.');
      await loadAll();
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function adjustCoins(userId, delta) {
    try {
      await apiRequest(`/admin/users/${userId}/adjust-coins`, {
        method: 'POST',
        body: JSON.stringify({ delta, reason: `Admin quick adjust (${delta > 0 ? '+' : ''}${delta})` })
      });
      notify(`Updated user coins (${delta > 0 ? '+' : ''}${delta}).`);
      await loadAll();
    } catch (err) {
      notify(err.message, true);
    }
  }

  if (!overview || !settings) return <div className="card">Loading admin controls...</div>;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div className="grid-3">
        <div className="card">
          <div className="muted">Pending Manual Payouts</div>
          <div className="stat-value">₹{overview.pendingWithdrawalsInr}</div>
          <span className="badge amber">{overview.pendingWithdrawalsCount} requests waiting</span>
        </div>
        <div className="card">
          <div className="muted">Total Paid Out</div>
          <div className="stat-value">₹{overview.paidWithdrawalsInr}</div>
          <span className="badge green">{overview.paidWithdrawalsCount} verified payouts</span>
        </div>
        <div className="card">
          <div className="muted">Users &amp; Security Events</div>
          <div className="stat-value">{overview.usersCount} users</div>
          <span className="badge">{overview.securityBlocked || 0} security blocks logged</span>
        </div>
      </div>

      <div className="tabs">
        {[
          ['withdrawals', 'Manual Withdrawals'],
          ['settings', 'Rules, Streak & Security'],
          ['videos', 'Manage Videos'],
          ['articles', 'Manage Articles'],
          ['quizzes', 'Manage Quizzes'],
          ['users', 'Users & Security Audit']
        ].map(([id, label]) => (
          <button
            key={id}
            className={`tab-btn ${tab === id ? 'active' : ''}`}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'withdrawals' && (
        <div className="card">
          <h3>Manual Withdrawal Verification Queue</h3>
          {withdrawals.length === 0 ? (
            <p className="muted">No withdrawal requests yet.</p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {withdrawals.map((w) => (
                <div key={w.id} style={{ border: '1px solid var(--border)', borderRadius: 12, padding: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                    <div>
                      <strong>{w.full_name}</strong> ({w.email}) •{' '}
                      <span className="badge green">₹{w.amount_inr} ({w.coins_locked} coins)</span>
                      <div className="muted" style={{ fontSize: '0.84rem', marginTop: 4 }}>
                        Destination ({w.payout_method.toUpperCase()}): <strong>{w.payout_destination}</strong>
                      </div>
                      <div className="muted" style={{ fontSize: '0.8rem', marginTop: 4 }}>
                        Activity audit: {w.activitySummary.videosCompleted} videos, {w.activitySummary.articlesCompleted} articles, {w.activitySummary.totalSpins} spins
                      </div>
                    </div>
                    <span className={`badge ${w.status === 'paid' ? 'green' : w.status === 'rejected' ? 'red' : 'amber'}`}>
                      {w.status}
                    </span>
                  </div>

                  {w.status === 'pending' ? (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
                      <input
                        className="input"
                        style={{ flex: '1 1 200px' }}
                        placeholder="Enter UTR / Payment Ref ID"
                        value={utrInputs[w.id] || ''}
                        onChange={(e) => setUtrInputs({ ...utrInputs, [w.id]: e.target.value })}
                      />
                      <input
                        className="input"
                        style={{ flex: '1 1 200px' }}
                        placeholder="Optional note / Rejection reason"
                        value={noteInputs[w.id] || ''}
                        onChange={(e) => setNoteInputs({ ...noteInputs, [w.id]: e.target.value })}
                      />
                      <button className="btn btn-primary" onClick={() => handleApproveWithdrawal(w.id)}>
                        <Check size={16} /> Mark Paid
                      </button>
                      <button className="btn btn-danger" onClick={() => handleRejectWithdrawal(w.id)}>
                        <X size={16} /> Reject &amp; Refund
                      </button>
                    </div>
                  ) : (
                    <div className="muted" style={{ fontSize: '0.82rem', marginTop: 8 }}>
                      Ref: {w.utr_reference || 'N/A'} • Note: {w.admin_note || '—'}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'settings' && (
        <form className="card" onSubmit={saveSettings}>
          <h3>Platform Rules, Streak, Referral &amp; Security</h3>
          <div className="grid-3">
            <div className="field">
              <label>Site Name</label>
              <input
                className="input"
                value={settings.site_name}
                onChange={(e) => setSettings({ ...settings, site_name: e.target.value })}
              />
            </div>
            <div className="field">
              <label>Coins per ₹1 (default 100)</label>
              <input
                className="input"
                type="number"
                min={1}
                value={settings.coins_per_rupee}
                onChange={(e) => setSettings({ ...settings, coins_per_rupee: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label>Minimum Withdrawal (₹ INR)</label>
              <input
                className="input"
                type="number"
                min={1}
                value={settings.min_withdrawal_inr}
                onChange={(e) => setSettings({ ...settings, min_withdrawal_inr: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label>Default Video Reward (Coins)</label>
              <input
                className="input"
                type="number"
                min={0}
                value={settings.video_reward_coins}
                onChange={(e) => setSettings({ ...settings, video_reward_coins: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label>Default Video Watch Time (Seconds)</label>
              <input
                className="input"
                type="number"
                min={5}
                value={settings.video_watch_seconds}
                onChange={(e) => setSettings({ ...settings, video_watch_seconds: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label>Daily Video Limit</label>
              <input
                className="input"
                type="number"
                min={0}
                value={settings.daily_video_limit}
                onChange={(e) => setSettings({ ...settings, daily_video_limit: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label>Default Article Reward (Coins)</label>
              <input
                className="input"
                type="number"
                min={0}
                value={settings.article_reward_coins}
                onChange={(e) => setSettings({ ...settings, article_reward_coins: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label>Default Article Read Time (Seconds)</label>
              <input
                className="input"
                type="number"
                min={5}
                value={settings.article_read_seconds}
                onChange={(e) => setSettings({ ...settings, article_read_seconds: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label>Daily Article Limit</label>
              <input
                className="input"
                type="number"
                min={0}
                value={settings.daily_article_limit}
                onChange={(e) => setSettings({ ...settings, daily_article_limit: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label>Daily Spin Limit</label>
              <input
                className="input"
                type="number"
                min={0}
                value={settings.daily_spin_limit}
                onChange={(e) => setSettings({ ...settings, daily_spin_limit: Number(e.target.value) })}
              />
            </div>
            <div className="field" style={{ gridColumn: 'span 2' }}>
              <label>Spin Wheel Segments (comma-separated coins, 2–12 slices)</label>
              <input
                className="input"
                value={segmentsInput}
                onChange={(e) => setSegmentsInput(e.target.value)}
              />
            </div>
            <div className="field" style={{ gridColumn: 'span 2' }}>
              <label>7-Day Streak Rewards (Day 1 to Day 7 coins, comma-separated)</label>
              <input
                className="input"
                value={streakInput}
                onChange={(e) => setStreakInput(e.target.value)}
              />
            </div>
            <div className="field">
              <label>Referrer Bonus Coins</label>
              <input
                className="input"
                type="number"
                min={0}
                value={settings.referrer_bonus_coins}
                onChange={(e) => setSettings({ ...settings, referrer_bonus_coins: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label>New Friend Bonus Coins</label>
              <input
                className="input"
                type="number"
                min={0}
                value={settings.referee_bonus_coins}
                onChange={(e) => setSettings({ ...settings, referee_bonus_coins: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label>Daily Scratch Card Limit</label>
              <input
                className="input"
                type="number"
                min={0}
                value={settings.daily_scratch_limit ?? 3}
                onChange={(e) => setSettings({ ...settings, daily_scratch_limit: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label>Scratch Card Rewards (comma-separated coins)</label>
              <input
                className="input"
                value={scratchInput}
                onChange={(e) => setScratchInput(e.target.value)}
              />
            </div>
            <div className="field">
              <label>Daily Quiz Limit</label>
              <input
                className="input"
                type="number"
                min={0}
                value={settings.daily_quiz_limit ?? 5}
                onChange={(e) => setSettings({ ...settings, daily_quiz_limit: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label>Default Quiz Reward (Coins)</label>
              <input
                className="input"
                type="number"
                min={0}
                value={settings.quiz_reward_coins ?? 10}
                onChange={(e) => setSettings({ ...settings, quiz_reward_coins: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label>Daily Mission 3/3 Bonus Coins</label>
              <input
                className="input"
                type="number"
                min={0}
                value={settings.daily_mission_bonus_coins ?? 30}
                onChange={(e) => setSettings({ ...settings, daily_mission_bonus_coins: Number(e.target.value) })}
              />
            </div>
            <div className="field" style={{ justifyContent: 'center' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={Boolean(settings.streak_enabled)}
                  onChange={(e) => setSettings({ ...settings, streak_enabled: e.target.checked })}
                />
                Enable 7-Day Streak Rewards
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', marginTop: 6 }}>
                <input
                  type="checkbox"
                  checked={Boolean(settings.referral_enabled)}
                  onChange={(e) => setSettings({ ...settings, referral_enabled: e.target.checked })}
                />
                Enable Referral System
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', marginTop: 6 }}>
                <input
                  type="checkbox"
                  checked={Boolean(settings.strict_device_binding)}
                  onChange={(e) => setSettings({ ...settings, strict_device_binding: e.target.checked })}
                />
                Strict 1-Device-1-Account Anti-Clone Lock
              </label>
            </div>
          </div>
          <button className="btn btn-primary" type="submit">
            <Save size={16} /> Save Settings
          </button>
        </form>
      )}

      {tab === 'videos' && (
        <div className="grid-2">
          <form className="card" onSubmit={createVideo}>
            <h3>Add New Video</h3>
            <div className="field">
              <label>Title</label>
              <input className="input" value={newVideo.title} onChange={(e) => setNewVideo({ ...newVideo, title: e.target.value })} required />
            </div>
            <div className="field">
              <label>Video URL (YouTube or MP4)</label>
              <input className="input" value={newVideo.video_url} onChange={(e) => setNewVideo({ ...newVideo, video_url: e.target.value })} required />
            </div>
            <div className="grid-2">
              <div className="field">
                <label>Category</label>
                <input className="input" value={newVideo.category} onChange={(e) => setNewVideo({ ...newVideo, category: e.target.value })} />
              </div>
              <div className="field">
                <label>Watch Seconds</label>
                <input className="input" type="number" min={5} value={newVideo.duration_seconds} onChange={(e) => setNewVideo({ ...newVideo, duration_seconds: Number(e.target.value) })} />
              </div>
            </div>
            <div className="field">
              <label>Custom Coin Reward (leave blank for default)</label>
              <input className="input" type="number" min={0} value={newVideo.reward_coins} onChange={(e) => setNewVideo({ ...newVideo, reward_coins: e.target.value })} />
            </div>
            <div className="field">
              <label>Short Description</label>
              <textarea className="input" rows={2} value={newVideo.description} onChange={(e) => setNewVideo({ ...newVideo, description: e.target.value })} />
            </div>
            <button className="btn btn-primary" type="submit"><Plus size={16} /> Add Video</button>
          </form>

          <div className="card">
            <h3>Existing Videos</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {videos.map((v) => (
                <div key={v.id} style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                  <div>
                    <strong>{v.title}</strong>
                    <div className="muted" style={{ fontSize: '0.8rem' }}>
                      {v.duration_seconds}s • {v.reward_coins ?? settings.video_reward_coins} coins
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button className="btn btn-secondary" onClick={() => toggleVideo(v)}>
                      {v.is_active ? 'Active' : 'Paused'}
                    </button>
                    <button className="btn btn-danger" onClick={() => deleteVideo(v.id)}>
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'articles' && (
        <div className="grid-2">
          <form className="card" onSubmit={createArticle}>
            <h3>Publish Original Article</h3>
            <div className="field">
              <label>Title</label>
              <input className="input" value={newArticle.title} onChange={(e) => setNewArticle({ ...newArticle, title: e.target.value })} required />
            </div>
            <div className="grid-2">
              <div className="field">
                <label>Category</label>
                <input className="input" value={newArticle.category} onChange={(e) => setNewArticle({ ...newArticle, category: e.target.value })} />
              </div>
              <div className="field">
                <label>Read Seconds</label>
                <input className="input" type="number" min={5} value={newArticle.read_seconds} onChange={(e) => setNewArticle({ ...newArticle, read_seconds: Number(e.target.value) })} />
              </div>
            </div>
            <div className="field">
              <label>Custom Coin Reward (leave blank for default)</label>
              <input className="input" type="number" min={0} value={newArticle.reward_coins} onChange={(e) => setNewArticle({ ...newArticle, reward_coins: e.target.value })} />
            </div>
            <div className="field">
              <label>Summary</label>
              <input className="input" value={newArticle.summary} onChange={(e) => setNewArticle({ ...newArticle, summary: e.target.value })} />
            </div>
            <div className="field">
              <label>Full Article Content</label>
              <textarea className="input" rows={4} value={newArticle.content} onChange={(e) => setNewArticle({ ...newArticle, content: e.target.value })} required />
            </div>
            <button className="btn btn-primary" type="submit"><Plus size={16} /> Publish Article</button>
          </form>

          <div className="card">
            <h3>Existing Articles</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {articles.map((a) => (
                <div key={a.id} style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                  <div>
                    <strong>{a.title}</strong>
                    <div className="muted" style={{ fontSize: '0.8rem' }}>
                      {a.read_seconds}s • {a.reward_coins ?? settings.article_reward_coins} coins
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button className="btn btn-secondary" onClick={() => toggleArticle(a)}>
                      {a.is_active ? 'Active' : 'Paused'}
                    </button>
                    <button className="btn btn-danger" onClick={() => deleteArticle(a.id)}>
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'quizzes' && (
        <div className="grid-2">
          <form className="card" onSubmit={createQuiz}>
            <h3>Add New Quiz Question</h3>
            <div className="field">
              <label>Question</label>
              <textarea className="input" rows={2} value={newQuiz.question} onChange={(e) => setNewQuiz({ ...newQuiz, question: e.target.value })} required />
            </div>
            <div className="grid-2">
              <div className="field">
                <label>Option A</label>
                <input className="input" value={newQuiz.option0} onChange={(e) => setNewQuiz({ ...newQuiz, option0: e.target.value })} required />
              </div>
              <div className="field">
                <label>Option B</label>
                <input className="input" value={newQuiz.option1} onChange={(e) => setNewQuiz({ ...newQuiz, option1: e.target.value })} required />
              </div>
              <div className="field">
                <label>Option C</label>
                <input className="input" value={newQuiz.option2} onChange={(e) => setNewQuiz({ ...newQuiz, option2: e.target.value })} required />
              </div>
              <div className="field">
                <label>Option D</label>
                <input className="input" value={newQuiz.option3} onChange={(e) => setNewQuiz({ ...newQuiz, option3: e.target.value })} required />
              </div>
            </div>
            <div className="grid-3">
              <div className="field">
                <label>Correct Option</label>
                <select className="input" value={newQuiz.correct_index} onChange={(e) => setNewQuiz({ ...newQuiz, correct_index: Number(e.target.value) })}>
                  <option value={0}>Option A</option>
                  <option value={1}>Option B</option>
                  <option value={2}>Option C</option>
                  <option value={3}>Option D</option>
                </select>
              </div>
              <div className="field">
                <label>Category</label>
                <input className="input" value={newQuiz.category} onChange={(e) => setNewQuiz({ ...newQuiz, category: e.target.value })} />
              </div>
              <div className="field">
                <label>Custom Coins</label>
                <input className="input" type="number" min={0} placeholder="Default" value={newQuiz.reward_coins} onChange={(e) => setNewQuiz({ ...newQuiz, reward_coins: e.target.value })} />
              </div>
            </div>
            <button className="btn btn-primary" type="submit"><Plus size={16} /> Add Quiz Question</button>
          </form>

          <div className="card">
            <h3>Existing Quiz Questions ({quizzes.length})</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {quizzes.map((q) => (
                <div key={q.id} style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                  <div style={{ minWidth: 0 }}>
                    <strong>{q.question}</strong>
                    <div className="muted" style={{ fontSize: '0.8rem', marginTop: 3 }}>
                      {q.category} • Answer: {String.fromCharCode(65 + Number(q.correct_index || 0))} • {q.reward_coins ?? settings.quiz_reward_coins ?? 10} coins
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
                    <button className="btn btn-secondary" onClick={() => toggleQuiz(q)}>
                      {q.is_active ? 'Active' : 'Paused'}
                    </button>
                    <button className="btn btn-danger" onClick={() => deleteQuiz(q.id)}>
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'users' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div className="card">
            <h3>User Management, Device Lock &amp; UPI Protection</h3>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>User</th>
                    <th>Coins / Streak</th>
                    <th>Device &amp; UPI Binding</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td>
                        <strong>{u.full_name}</strong> <span className="badge">{u.role}</span>
                        <div className="muted" style={{ fontSize: '0.78rem' }}>{u.email}</div>
                      </td>
                      <td>
                        <strong>{u.available_coins}</strong> <span className="muted">({u.locked_coins} locked)</span>
                        <div className="muted" style={{ fontSize: '0.76rem' }}>
                          Streak: {u.streak_count || 0}d • Refs: {u.referrals_count || 0}
                        </div>
                      </td>
                      <td style={{ fontSize: '0.78rem' }}>
                        <div>Device: {u.bound_device_hash ? `${u.bound_device_hash.slice(0, 10)}...` : 'Unbound'}</div>
                        <div>UPI: {u.bound_upi_id || 'None'}</div>
                      </td>
                      <td>
                        <span className={`badge ${u.is_banned ? 'red' : 'green'}`}>
                          {u.is_banned ? 'Banned' : 'Active'}
                        </span>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          <button className="btn btn-secondary" onClick={() => adjustCoins(u.id, 100)}>+100</button>
                          <button className="btn btn-secondary" onClick={() => adjustCoins(u.id, -100)}>-100</button>
                          {u.bound_device_hash && (
                            <button className="btn btn-secondary" onClick={() => resetUserLock(u.id, 'device')}>Reset Device</button>
                          )}
                          {u.bound_upi_id && (
                            <button className="btn btn-secondary" onClick={() => resetUserLock(u.id, 'upi')}>Clear UPI</button>
                          )}
                          {u.role !== 'admin' && (
                            <button className="btn btn-danger" onClick={() => toggleBan(u)}>
                              {u.is_banned ? 'Unban' : 'Ban'}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <ShieldAlert size={18} color="#fbbf24" /> Recent Security &amp; Anti-Clone Logs
            </h3>
            {securityLogs.length === 0 ? (
              <p className="muted">No suspicious attempts logged yet.</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Event</th>
                      <th>IP</th>
                      <th>Detail</th>
                    </tr>
                  </thead>
                  <tbody>
                    {securityLogs.map((log) => (
                      <tr key={log.id}>
                        <td style={{ fontSize: '0.8rem' }}>{new Date(log.created_at).toLocaleString()}</td>
                        <td><span className="badge red">{log.event_type}</span></td>
                        <td style={{ fontSize: '0.8rem' }}>{log.ip_address || '—'}</td>
                        <td style={{ fontSize: '0.82rem' }}>{log.detail}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

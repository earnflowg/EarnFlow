import { useEffect, useRef, useState } from 'react';
import {
  Banknote,
  BookOpen,
  Coins,
  Download,
  FileText,
  Film,
  HelpCircle,
  Home,
  LogOut,
  Play,
  Shield,
  Sliders,
  Sparkles,
  Users,
  Wallet
} from 'lucide-react';
import {
  apiRequest,
  exchangeSupabaseSession,
  getStoredToken,
  getSupabaseClient,
  setPendingReferral,
  setStoredToken
} from './api.js';
import AuthView from './components/AuthView.jsx';
import { ArticleEarnView, VideoEarnView } from './components/EarnModules.jsx';
import PlayHub from './components/PlayHub.jsx';
import { CommunityTrustSection, DailyMissionCard } from './components/CommunityHub.jsx';
import StreakWidget from './components/StreakWidget.jsx';
import ReferralCard from './components/ReferralCard.jsx';
import WalletView from './components/WalletView.jsx';
import AdminView from './components/AdminView.jsx';
import LegalPages from './components/LegalPages.jsx';

const LEGAL_PAGES = [
  { id: 'about', label: 'About Us' },
  { id: 'privacy', label: 'Privacy Policy' },
  { id: 'terms', label: 'Terms & Conditions' },
  { id: 'contact', label: 'Contact Us' }
];
const LEGAL_PAGE_IDS = new Set(LEGAL_PAGES.map((p) => p.id));

function getPathLegalPage() {
  if (typeof window === 'undefined') return '';
  const seg = window.location.pathname.replace(/^\/+|\/+$/g, '').toLowerCase();
  return LEGAL_PAGE_IDS.has(seg) ? seg : '';
}

export default function App() {
  const [config, setConfig] = useState({
    siteName: 'EarnFlow',
    coinsPerRupee: 100,
    minWithdrawalInr: 50,
    supabaseEnabled: false,
    supabaseUrl: '',
    supabaseKey: '',
    demoAuthEnabled: true,
    demoAdminEnabled: false
  });
  const [user, setUser] = useState(null);
  const [adminVerified, setAdminVerified] = useState(false);
  const [overview, setOverview] = useState(null);
  const [view, setView] = useState(() => getPathLegalPage() || 'dashboard');
  const [playTab, setPlayTab] = useState('spin');
  const [installPromptEvent, setInstallPromptEvent] = useState(null);
  const [adminTab, setAdminTab] = useState('withdrawals');
  const [booting, setBooting] = useState(true);
  const [toast, setToast] = useState(null);
  const toastTimerRef = useRef(null);

  function navigateView(nextView) {
    setView(nextView);
    if (typeof window !== 'undefined' && window.history?.pushState) {
      const targetPath = LEGAL_PAGE_IDS.has(nextView) ? `/${nextView}` : '/';
      if (window.location.pathname !== targetPath) {
        window.history.pushState({}, '', `${targetPath}${window.location.search}`);
      }
    }
  }

  useEffect(() => {
    function onPopState() {
      const legal = getPathLegalPage();
      setView(legal || 'dashboard');
    }
    function onBeforeInstallPrompt(e) {
      e.preventDefault();
      setInstallPromptEvent(e);
    }
    function onAppInstalled() {
      setInstallPromptEvent(null);
    }
    window.addEventListener('popstate', onPopState);
    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    window.addEventListener('appinstalled', onAppInstalled);
    return () => {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  async function handleInstallApp() {
    if (!installPromptEvent) return;
    try {
      await installPromptEvent.prompt();
      await installPromptEvent.userChoice;
    } catch {
      // ignore dismissed prompt
    } finally {
      setInstallPromptEvent(null);
    }
  }

  function notify(message, isError = false) {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ message, isError });
    toastTimerRef.current = setTimeout(() => setToast(null), 4200);
  }

  async function refreshOverview() {
    const data = await apiRequest('/earn/overview');
    setOverview(data);
    setConfig((prev) => ({
      ...prev,
      siteName: data.settings.site_name,
      coinsPerRupee: data.settings.coins_per_rupee,
      minWithdrawalInr: data.settings.min_withdrawal_inr
    }));
    const me = await apiRequest('/auth/me');
    setUser(me.user);
    const verifiedAdmin = Boolean(me.user?.role === 'admin' && me.adminVerified);
    setAdminVerified(verifiedAdmin);
    if (verifiedAdmin) {
      setView('admin');
    }
  }

  useEffect(() => {
    let subscription = null;

    async function boot() {
      try {
        const cfg = await apiRequest('/auth/config');
        setConfig(cfg);

        if (cfg.supabaseEnabled && cfg.supabaseUrl && cfg.supabaseKey) {
          const client = getSupabaseClient(cfg.supabaseUrl, cfg.supabaseKey);
          const { data: sessionData } = await client.auth.getSession();
          const accessToken = sessionData?.session?.access_token;
          if (accessToken && !getStoredToken()) {
            try {
              await exchangeSupabaseSession(accessToken);
            } catch (err) {
              setStoredToken('');
              await client.auth.signOut().catch(() => {});
              notify(err.message, true);
            }
          }

          const { data: listener } = client.auth.onAuthStateChange(async (event, session) => {
            if (event === 'SIGNED_IN' && session?.access_token && !getStoredToken()) {
              try {
                await exchangeSupabaseSession(session.access_token);
                await refreshOverview();
              } catch (err) {
                setStoredToken('');
                await client.auth.signOut().catch(() => {});
                notify(err.message, true);
              }
            }
          });
          subscription = listener?.subscription || null;
        }

        if (getStoredToken()) {
          await refreshOverview();
        }
      } catch (err) {
        setStoredToken('');
        setUser(null);
        setAdminVerified(false);
        if (err?.message && !String(err.message).includes('Authentication required')) {
          notify(err.message, true);
        }
      } finally {
        setBooting(false);
      }
    }

    boot();
    return () => {
      if (subscription) subscription.unsubscribe();
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  async function handleSignedIn(loggedInUser, meta = {}) {
    setUser(loggedInUser);
    const isVerifiedAdmin = Boolean(loggedInUser?.role === 'admin' && meta.adminVerified);
    setAdminVerified(isVerifiedAdmin);
    if (isVerifiedAdmin) {
      setView('admin');
      setAdminTab('withdrawals');
    } else {
      setView('dashboard');
    }
    await refreshOverview();
  }

  async function handleLogout() {
    setStoredToken('');
    setPendingReferral('');
    if (config.supabaseEnabled && config.supabaseUrl && config.supabaseKey) {
      const client = getSupabaseClient(config.supabaseUrl, config.supabaseKey);
      if (client) await client.auth.signOut().catch(() => {});
    }
    setUser(null);
    setAdminVerified(false);
    setOverview(null);
  }

  if (booting) {
    return <div style={{ padding: 40, textAlign: 'center' }}>Loading {config.siteName}...</div>;
  }

  if (!user || !overview) {
    const showingStandaloneLegal = LEGAL_PAGE_IDS.has(view);
    return (
      <div>
        {showingStandaloneLegal ? (
          <div style={{ maxWidth: 760, margin: '36px auto 24px', padding: '0 16px' }}>
            <div style={{ marginBottom: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
              <strong style={{ fontSize: '1.1rem' }}>{config.siteName}</strong>
              <a
                href="/"
                className="btn btn-secondary"
                onClick={(e) => {
                  e.preventDefault();
                  navigateView('dashboard');
                }}
              >
                ← Back to {config.siteName}
              </a>
            </div>
            <LegalPages
              page={view}
              siteName={config.siteName}
              coinsPerRupee={config.coinsPerRupee}
              minWithdrawalInr={config.minWithdrawalInr}
              supportEmail={config.supportEmail}
            />
          </div>
        ) : (
          <AuthView config={config} onSuccess={handleSignedIn} />
        )}
        <div className="footer" style={{ maxWidth: 960, margin: '0 auto' }}>
          <span>© {new Date().getFullYear()} {config.siteName}</span>
          <div className="footer-links">
            {LEGAL_PAGES.map((item) => (
              <a
                key={item.id}
                href={`/${item.id}`}
                onClick={(e) => {
                  e.preventDefault();
                  navigateView(item.id);
                }}
              >
                {item.label}
              </a>
            ))}
          </div>
        </div>
        {toast && (
          <div className={`toast ${toast.isError ? 'error' : ''}`}>
            {toast.message}
          </div>
        )}
      </div>
    );
  }

  const isAdmin = user.role === 'admin' && adminVerified;
  const adminNavItems = [
    { id: 'withdrawals', label: 'Payouts', icon: Banknote },
    { id: 'settings', label: 'Rules & Limits', icon: Sliders },
    { id: 'videos', label: 'Manage Videos', icon: Film },
    { id: 'articles', label: 'Manage Articles', icon: FileText },
    { id: 'quizzes', label: 'Manage Quizzes', icon: HelpCircle },
    { id: 'users', label: 'Users & Audit', icon: Users }
  ];
  const userNavItems = [
    { id: 'dashboard', label: 'Home', icon: Home },
    { id: 'videos', label: 'Videos', icon: Play },
    { id: 'articles', label: 'Articles', icon: BookOpen },
    { id: 'play', label: 'Play', icon: Sparkles },
    { id: 'wallet', label: 'Wallet', icon: Wallet }
  ];
  const navItems = isAdmin ? adminNavItems : userNavItems;
  const activeNavId = isAdmin ? adminTab : view;

  function handleNavSelect(id) {
    if (isAdmin) {
      setAdminTab(id);
      navigateView('admin');
    } else {
      navigateView(id);
    }
  }

  const availableInr = (user.available_coins / config.coinsPerRupee).toFixed(2);

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-badge">
            {isAdmin ? <Shield size={18} /> : <Coins size={18} />}
          </div>
          <span>{isAdmin ? `${config.siteName} Admin` : config.siteName}</span>
        </div>

        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              className={`nav-btn ${activeNavId === item.id ? 'active' : ''}`}
              onClick={() => handleNavSelect(item.id)}
            >
              <Icon size={18} />
              <span>{item.label}</span>
            </button>
          );
        })}

        <div style={{ marginTop: 'auto', paddingTop: 14, borderTop: '1px solid var(--border)' }}>
          <div style={{ fontSize: '0.84rem', marginBottom: 10 }}>
            <strong>{user.full_name}</strong>
            <div className="muted" style={{ fontSize: '0.76rem' }}>{user.email}</div>
          </div>
          <button className="nav-btn" onClick={handleLogout}>
            <LogOut size={16} /> Sign Out
          </button>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-title">
            <strong className="topbar-brand">
              {isAdmin ? `${config.siteName} Admin Console` : config.siteName}
            </strong>
            <span className="muted topbar-subtitle">
              {isAdmin ? 'Manual Payouts, Security & Content Management' : `${config.coinsPerRupee} coins = ₹1`}
            </span>
          </div>
          <div className="topbar-actions">
            {installPromptEvent && !isAdmin && (
              <button
                type="button"
                className="btn btn-primary topbar-install"
                onClick={handleInstallApp}
              >
                <Download size={15} />
                <span>Install App</span>
              </button>
            )}
            {isAdmin ? (
              <span className="badge" style={{ padding: '7px 14px', fontSize: '0.85rem' }}>
                <Shield size={15} /> OWNER ADMIN
              </span>
            ) : (
              <button className="wallet-pill" style={{ cursor: 'pointer' }} onClick={() => setView('wallet')}>
                <Coins size={16} />
                <span>{user.available_coins} coins</span>
                <span>(₹{availableInr})</span>
              </button>
            )}
            <button
              type="button"
              className="btn btn-secondary topbar-signout"
              onClick={handleLogout}
              title="Sign Out"
              aria-label="Sign Out"
            >
              <LogOut size={15} />
              <span>Sign Out</span>
            </button>
          </div>
        </header>

        <main className="content">
          {isAdmin ? (
            <AdminView
              activeTab={adminTab}
              onTabChange={setAdminTab}
              onSettingsUpdated={refreshOverview}
              notify={notify}
            />
          ) : (
            <>
              {view === 'dashboard' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                  <StreakWidget streak={overview.streak} onClaimed={refreshOverview} notify={notify} />

                  <div className="grid-3">
                    <div className="card">
                      <div className="muted">Available Wallet</div>
                      <div className="stat-value">{user.available_coins} coins</div>
                      <span className="badge green">≈ ₹{availableInr} (Min ₹{config.minWithdrawalInr})</span>
                    </div>
                    <div className="card">
                      <div className="muted">Today&apos;s Tasks</div>
                      <div className="stat-value">
                        {overview.progress.videosToday + overview.progress.articlesToday} done
                      </div>
                      <span className="badge">
                        Videos {overview.progress.videosToday}/{overview.settings.daily_video_limit} • Articles {overview.progress.articlesToday}/{overview.settings.daily_article_limit}
                      </span>
                    </div>
                    <div className="card">
                      <div className="muted">Spin &amp; Scratch Left</div>
                      <div className="stat-value">
                        {Math.max(0, overview.settings.daily_spin_limit - overview.progress.spinsToday) +
                          Math.max(0, (overview.settings.daily_scratch_limit ?? 3) - (overview.progress.scratchesToday || 0))}{' '}
                        left
                      </div>
                      <span className="badge amber">
                        Spin {overview.progress.spinsToday}/{overview.settings.daily_spin_limit} • Scratch {overview.progress.scratchesToday || 0}/{overview.settings.daily_scratch_limit ?? 3}
                      </span>
                    </div>
                  </div>

                  <DailyMissionCard
                    overview={overview}
                    onClaimed={refreshOverview}
                    onNavigatePlay={(tabName) => {
                      setPlayTab(tabName);
                      navigateView('play');
                    }}
                    notify={notify}
                  />

                  <div className="grid-3">
                    <div className="card">
                      <h3>Watch Videos</h3>
                      <p className="muted">Earn +{overview.settings.video_reward_coins} coins per video with verified watch timer.</p>
                      <button className="btn btn-primary" onClick={() => setView('videos')}>
                        <Play size={16} /> Open Videos
                      </button>
                    </div>
                    <div className="card">
                      <h3>Scratch &amp; Spin</h3>
                      <p className="muted">Rub lucky foil scratch cards or spin the wheel for instant coin prizes.</p>
                      <button
                        className="btn btn-primary"
                        onClick={() => {
                          setPlayTab('scratch');
                          setView('play');
                        }}
                      >
                        <Sparkles size={16} /> Open Scratch Card
                      </button>
                    </div>
                    <div className="card">
                      <h3>Daily Quiz</h3>
                      <p className="muted">Answer GK, safety &amp; finance questions for +{overview.settings.quiz_reward_coins ?? 10} coins each.</p>
                      <button
                        className="btn btn-primary"
                        onClick={() => {
                          setPlayTab('quiz');
                          setView('play');
                        }}
                      >
                        <HelpCircle size={16} /> Play Daily Quiz
                      </button>
                    </div>
                  </div>

                  <CommunityTrustSection community={overview.community} />
                  <ReferralCard referral={overview.referral} onApplied={refreshOverview} notify={notify} />
                </div>
              )}

              {view === 'videos' && <VideoEarnView overview={overview} onRefresh={refreshOverview} notify={notify} />}
              {view === 'articles' && <ArticleEarnView overview={overview} onRefresh={refreshOverview} notify={notify} />}
              {(view === 'play' || view === 'spin') && (
                <PlayHub initialTab={view === 'spin' ? 'spin' : playTab} overview={overview} onRefresh={refreshOverview} notify={notify} />
              )}
              {view === 'wallet' && (
                <WalletView
                  onBalanceChange={(w) => setUser((prev) => ({ ...prev, ...w }))}
                  notify={notify}
                />
              )}
              {LEGAL_PAGE_IDS.has(view) && (
                <LegalPages
                  page={view}
                  siteName={config.siteName}
                  coinsPerRupee={config.coinsPerRupee}
                  minWithdrawalInr={config.minWithdrawalInr}
                  supportEmail={config.supportEmail}
                />
              )}
            </>
          )}
        </main>

        <footer className="footer">
          <span>
            © {new Date().getFullYear()} {config.siteName}
            {isAdmin ? ' • Admin Control Console' : ''}
          </span>
          {!isAdmin && (
            <div className="footer-links">
              {LEGAL_PAGES.map((item) => (
                <a
                  key={item.id}
                  href={`/${item.id}`}
                  onClick={(e) => {
                    e.preventDefault();
                    navigateView(item.id);
                  }}
                >
                  {item.label}
                </a>
              ))}
            </div>
          )}
        </footer>
      </div>

      <nav className="mobile-nav">
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              className={activeNavId === item.id ? 'active' : ''}
              onClick={() => handleNavSelect(item.id)}
            >
              <Icon size={18} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {toast && (
        <div className={`toast ${toast.isError ? 'error' : ''}`}>
          {toast.message}
        </div>
      )}
    </div>
  );
}

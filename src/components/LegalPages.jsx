export default function LegalPages({ page, siteName, coinsPerRupee, minWithdrawalInr, supportEmail }) {
  const contactEmail = supportEmail || 'support@earnflow-app.example';
  if (page === 'about') {
    return (
      <div className="card">
        <h2>About {siteName}</h2>
        <p className="muted" style={{ lineHeight: 1.7 }}>
          {siteName} is an educational content and engagement platform where registered users read original guides, watch curated videos, and participate in daily spin rewards to collect platform coins.
        </p>
        <p className="muted" style={{ lineHeight: 1.7 }}>
          Coins earned on {siteName} accumulate inside each user&apos;s wallet ({coinsPerRupee} coins = ₹1 INR) and can be redeemed via manual UPI or bank transfer verification once the minimum ₹{minWithdrawalInr} threshold is reached.
        </p>
      </div>
    );
  }

  if (page === 'privacy') {
    return (
      <div className="card">
        <h2>Privacy Policy — {siteName}</h2>
        <p className="muted" style={{ fontSize: '0.84rem', marginTop: -4 }}>
          Last updated: December 31, 2026
        </p>
        <p className="muted" style={{ lineHeight: 1.7 }}>
          {siteName} respects your privacy. When you register or sign in (including via Google Sign-In and Supabase Authentication), we collect only the basic account details required to identify your profile (such as your name and email address), track verified content engagement, enforce one-account-per-device anti-fraud protection, and process manual withdrawal requests.
        </p>
        <h3 style={{ marginTop: 16 }}>Cookies, Local Storage &amp; Advertising (Google AdSense)</h3>
        <p className="muted" style={{ lineHeight: 1.7 }}>
          Essential browser local storage and session tokens are used to keep you securely signed in and bind a device identifier against duplicate accounts. When Google AdSense or other third-party display ads are shown on informational article pages, third-party vendors (including Google) may use cookies to serve ads based on your prior visits to this website or other websites.
        </p>
        <p className="muted" style={{ lineHeight: 1.7 }}>
          Google&apos;s use of advertising cookies enables it and its partners to serve relevant ads. Users may opt out of personalized advertising by visiting{' '}
          <a href="https://myadcenter.google.com/" target="_blank" rel="noreferrer">Google My Ad Center</a>{' '}
          or{' '}
          <a href="https://www.aboutads.info/choices/" target="_blank" rel="noreferrer">aboutads.info</a>.
          Users are never rewarded, paid, or incentivized to click or view advertisements.
        </p>
        <h3 style={{ marginTop: 16 }}>Data Security &amp; Retention</h3>
        <p className="muted" style={{ lineHeight: 1.7 }}>
          Your account records, coin ledger, and submitted UPI/bank payout details are used solely to operate {siteName} and verify payouts. We do not sell your personal information to third parties. To request account support or data deletion, contact us at <strong>{contactEmail}</strong>.
        </p>
      </div>
    );
  }

  if (page === 'terms') {
    return (
      <div className="card">
        <h2>Terms &amp; Conditions</h2>
        <p className="muted" style={{ lineHeight: 1.7 }}>
          One account per person is permitted. Automated scripts, bots, VPN abuse, or falsified engagement timers result in immediate suspension and forfeiture of fraudulent coin balances.
        </p>
        <p className="muted" style={{ lineHeight: 1.7 }}>
          All withdrawal requests undergo manual verification by an administrator. If a request is rejected due to invalid payout details or policy checks, locked coins are transparently handled according to review notes.
        </p>
      </div>
    );
  }

  return (
    <div className="card">
      <h2>Contact Us</h2>
      <p className="muted" style={{ lineHeight: 1.7 }}>
        For payout questions, account verification help, or partnership inquiries regarding {siteName}, please contact our support team at <strong>{contactEmail}</strong>.
      </p>
    </div>
  );
}

export default function LegalPages({ page, siteName, coinsPerRupee, minWithdrawalInr }) {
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
        <h2>Privacy Policy</h2>
        <p className="muted" style={{ lineHeight: 1.7 }}>
          We collect only the account information needed to authenticate your session (such as your name and email via Google Sign-In), track legitimate task completions, and process requested withdrawals.
        </p>
        <p className="muted" style={{ lineHeight: 1.7 }}>
          Cookies and local storage are used strictly for session security and user preferences. When display advertising (such as Google AdSense) is enabled on informational article pages, third-party vendors may use cookies to serve relevant ads in accordance with Google&apos;s Privacy &amp; Terms. Users are never rewarded or asked to click on advertisements.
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
        For payout questions, account support, or partnership inquiries regarding {siteName}, reach out to our support team at <strong>support@earnflow.local</strong> (update this contact email in Admin / code before launching).
      </p>
    </div>
  );
}

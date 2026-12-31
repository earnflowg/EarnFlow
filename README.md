# EarnFlow — Watch, Read & Spin Rewards Platform

Modular online earning website built with React + Vite, Express REST API (`/api/v1/*`), built-in SQLite (instant local mode), Supabase PostgreSQL & Google OAuth support, and Capacitor mobile-app readiness.

## Key Features
- **3 Coin-Earning Modules** (server-verified timers, daily limits, and server-side spin RNG):
  - **Watch & Earn (Videos)**
  - **Read & Earn (Articles)**
  - **Spin & Earn Wheel**
- **Coin Economy & Manual Withdrawals**:
  - Configurable coin-to-INR rate (default `100 coins = ₹1`).
  - Atomic balance locking when users submit UPI/Bank withdrawal requests.
  - Admin manual payout queue: enter UTR reference to mark Paid, or Reject to refund locked coins.
- **Admin Configuration Dashboard**:
  - Edit site name, coins per ₹1, minimum withdrawal, per-task coin rewards, watch/read timers, daily limits, and spin wheel segments anytime.
  - Add, pause, or delete videos and original articles.
  - Manage users, inspect activity, ban/unban accounts, and audit/adjust coins.
- **AdSense-Ready Pages**:
  - Includes About Us, Privacy Policy, Terms & Conditions, and Contact Us pages.
  - Keep AdSense exclusively on clean, non-incentivized informational article pages.

## Quick Local Start
```bash
npm install
npm run dev
```
- Web UI: `http://localhost:5173`
- API Server: `http://localhost:4000`
- Demo sign-in buttons (**Demo User** & **Demo Admin**) work out of the box using `data/earnflow.db`.

## Connecting Real Supabase + Google Sign-In
1. Create a project on Supabase and run `supabase/schema.sql` in the SQL Editor.
2. Enable **Google** under **Authentication → Providers** in Supabase with your Google Cloud OAuth Client ID & Secret.
3. Copy `.env.example` to `.env` and fill in `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `ADMIN_EMAILS`.
4. Restart `npm run dev`.

## Converting to Android / iOS App Later (Capacitor)
1. Run `npm run build` to generate `dist/`.
2. Install Capacitor (`npm install @capacitor/core @capacitor/cli @capacitor/android`) and run `npx cap sync` using `capacitor.config.json`.

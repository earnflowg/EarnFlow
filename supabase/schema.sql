-- EarnFlow PostgreSQL Schema for Supabase (Postgres 17 + RLS + Streak + Referrals + Anti-Clone + Unique UPI)

create extension if not exists "pgcrypto";
create schema if not exists private;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text unique not null,
  full_name text not null default 'User',
  avatar_url text,
  role text not null default 'user' check (role in ('user', 'admin')),
  is_banned boolean not null default false,
  available_coins integer not null default 0 check (available_coins >= 0),
  locked_coins integer not null default 0 check (locked_coins >= 0),
  lifetime_coins integer not null default 0 check (lifetime_coins >= 0),
  streak_count integer not null default 0 check (streak_count >= 0),
  last_checkin_day date,
  referral_code text,
  referred_by uuid references public.profiles(id) on delete set null,
  referral_rewarded boolean not null default false,
  bound_device_hash text,
  last_ip text,
  bound_upi_id text,
  bound_upi_mobile text,
  created_at timestamptz not null default now()
);

create table if not exists public.app_settings (
  id integer primary key default 1 check (id = 1),
  site_name text not null default 'EarnFlow',
  coins_per_rupee integer not null default 100 check (coins_per_rupee > 0),
  min_withdrawal_inr integer not null default 50 check (min_withdrawal_inr > 0),
  video_reward_coins integer not null default 15 check (video_reward_coins >= 0),
  video_watch_seconds integer not null default 15 check (video_watch_seconds >= 5),
  daily_video_limit integer not null default 10 check (daily_video_limit >= 0),
  article_reward_coins integer not null default 10 check (article_reward_coins >= 0),
  article_read_seconds integer not null default 12 check (article_read_seconds >= 5),
  daily_article_limit integer not null default 10 check (daily_article_limit >= 0),
  daily_spin_limit integer not null default 3 check (daily_spin_limit >= 0),
  spin_segments jsonb not null default '[5, 10, 15, 25, 0, 20, 50, 10]'::jsonb,
  streak_enabled boolean not null default true,
  streak_rewards jsonb not null default '[10, 15, 25, 35, 50, 75, 150]'::jsonb,
  referral_enabled boolean not null default true,
  referrer_bonus_coins integer not null default 50 check (referrer_bonus_coins >= 0),
  referee_bonus_coins integer not null default 25 check (referee_bonus_coins >= 0),
  strict_device_binding boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists public.videos (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text not null default '',
  video_url text not null,
  category text not null default 'Featured',
  duration_seconds integer not null default 15 check (duration_seconds >= 5),
  reward_coins integer check (reward_coins is null or reward_coins >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.articles (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  category text not null default 'Guides',
  summary text not null default '',
  content text not null,
  read_seconds integer not null default 12 check (read_seconds >= 5),
  reward_coins integer check (reward_coins is null or reward_coins >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.task_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  task_type text not null check (task_type in ('video', 'article')),
  item_id uuid not null,
  required_seconds integer not null check (required_seconds >= 5),
  started_at timestamptz not null default now(),
  completed_at timestamptz
);

create table if not exists public.task_completions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  task_type text not null check (task_type in ('video', 'article')),
  item_id uuid not null,
  reward_coins integer not null check (reward_coins >= 0),
  day_key date not null,
  created_at timestamptz not null default now(),
  unique (user_id, task_type, item_id, day_key)
);

create table if not exists public.spin_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  segment_index integer not null check (segment_index >= 0),
  reward_coins integer not null check (reward_coins >= 0),
  day_key date not null,
  created_at timestamptz not null default now()
);

create table if not exists public.streak_claims (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  day_number integer not null check (day_number between 1 and 7),
  reward_coins integer not null check (reward_coins >= 0),
  day_key date not null,
  created_at timestamptz not null default now(),
  unique (user_id, day_key)
);

create table if not exists public.referrals (
  id uuid primary key default gen_random_uuid(),
  referrer_id uuid not null references public.profiles(id) on delete cascade,
  referee_id uuid unique not null references public.profiles(id) on delete cascade,
  device_hash text,
  ip_address text,
  referrer_coins integer not null default 0,
  referee_coins integer not null default 0,
  status text not null default 'pending' check (status in ('pending', 'rewarded', 'blocked')),
  created_at timestamptz not null default now(),
  rewarded_at timestamptz
);

create table if not exists public.coin_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  tx_type text not null check (
    tx_type in ('video', 'article', 'spin', 'streak', 'referral', 'withdraw_lock', 'withdraw_paid', 'withdraw_refund', 'admin_adjust')
  ),
  coins integer not null,
  description text not null,
  reference_id text,
  created_at timestamptz not null default now()
);

create table if not exists public.withdrawal_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  coins_locked integer not null check (coins_locked > 0),
  amount_inr numeric(10, 2) not null check (amount_inr > 0),
  payout_method text not null check (payout_method in ('upi', 'bank')),
  payout_destination text not null,
  status text not null default 'pending' check (status in ('pending', 'paid', 'rejected')),
  utr_reference text,
  admin_note text,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references public.profiles(id) on delete set null
);

create table if not exists public.security_logs (
  id uuid primary key default gen_random_uuid(),
  event_type text not null,
  user_id uuid references public.profiles(id) on delete set null,
  ip_address text,
  device_hash text,
  detail text,
  created_at timestamptz not null default now()
);

create unique index if not exists idx_profiles_unique_referral_code on public.profiles (referral_code) where referral_code is not null;
create unique index if not exists idx_profiles_unique_device on public.profiles (bound_device_hash) where bound_device_hash is not null;
create unique index if not exists idx_profiles_unique_upi on public.profiles (lower(bound_upi_id)) where bound_upi_id is not null;
create unique index if not exists idx_profiles_unique_upi_mobile on public.profiles (bound_upi_mobile) where bound_upi_mobile is not null;
create index if not exists idx_profiles_referred_by on public.profiles (referred_by);
create index if not exists idx_videos_active_created on public.videos (is_active, created_at desc);
create index if not exists idx_articles_active_created on public.articles (is_active, created_at desc);
create index if not exists idx_task_sessions_user_item on public.task_sessions (user_id, task_type, item_id);
create index if not exists idx_task_completions_user_day on public.task_completions (user_id, task_type, day_key);
create index if not exists idx_spin_logs_user_day on public.spin_logs (user_id, day_key);
create index if not exists idx_streak_claims_user_day on public.streak_claims (user_id, day_key desc);
create index if not exists idx_referrals_referrer on public.referrals (referrer_id, created_at desc);
create index if not exists idx_coin_transactions_user_created on public.coin_transactions (user_id, created_at desc);
create index if not exists idx_withdrawal_requests_user_created on public.withdrawal_requests (user_id, created_at desc);
create index if not exists idx_withdrawal_requests_status_created on public.withdrawal_requests (status, created_at desc);
create index if not exists idx_withdrawal_requests_reviewed_by on public.withdrawal_requests (reviewed_by);
create index if not exists idx_security_logs_created on public.security_logs (created_at desc);
create index if not exists idx_security_logs_user on public.security_logs (user_id);

alter table public.profiles enable row level security;
alter table public.app_settings enable row level security;
alter table public.videos enable row level security;
alter table public.articles enable row level security;
alter table public.task_sessions enable row level security;
alter table public.task_completions enable row level security;
alter table public.spin_logs enable row level security;
alter table public.streak_claims enable row level security;
alter table public.referrals enable row level security;
alter table public.coin_transactions enable row level security;
alter table public.withdrawal_requests enable row level security;
alter table public.security_logs enable row level security;

create policy "profiles_select_own" on public.profiles
  for select to authenticated
  using ((select auth.uid()) = id);

create policy "app_settings_select_public" on public.app_settings
  for select to anon, authenticated
  using (true);

create policy "videos_select_active" on public.videos
  for select to anon, authenticated
  using (is_active = true);

create policy "articles_select_active" on public.articles
  for select to anon, authenticated
  using (is_active = true);

create policy "task_sessions_select_own" on public.task_sessions
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "task_completions_select_own" on public.task_completions
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "spin_logs_select_own" on public.spin_logs
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "streak_claims_select_own" on public.streak_claims
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "referrals_select_own" on public.referrals
  for select to authenticated
  using ((select auth.uid()) = referrer_id or (select auth.uid()) = referee_id);

create policy "coin_transactions_select_own" on public.coin_transactions
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "withdrawal_requests_select_own" on public.withdrawal_requests
  for select to authenticated
  using ((select auth.uid()) = user_id);

create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name, avatar_url)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', split_part(coalesce(new.email, 'user'), '@', 1)),
    new.raw_user_meta_data ->> 'avatar_url'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

revoke all on function private.handle_new_user() from public;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

insert into public.app_settings (id) values (1) on conflict (id) do nothing;

-- EarnFlow PostgreSQL Schema for Supabase (Postgres 17 + RLS + Streak + Referrals + Anti-Clone + Unique UPI)

create extension if not exists "pgcrypto";
create schema if not exists private;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text unique not null,
  full_name text not null default 'User',
  avatar_url text,
  auth_provider text not null default 'supabase',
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
  external_url text,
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

alter table public.profiles
  add column if not exists auth_provider text not null default 'supabase';

create or replace function private.generate_referral_code()
returns text
language plpgsql
set search_path = ''
as $$
declare
  chars constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  candidate text;
  i integer;
begin
  loop
    candidate := 'EF';
    for i in 1..6 loop
      candidate := candidate || substr(chars, 1 + floor(random() * length(chars))::int, 1);
    end loop;
    if not exists (select 1 from public.profiles where referral_code = candidate) then
      return candidate;
    end if;
  end loop;
end;
$$;

revoke all on function private.generate_referral_code() from public;

create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name, avatar_url, auth_provider, referral_code)
  values (
    new.id,
    lower(coalesce(new.email, '')),
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', split_part(coalesce(new.email, 'user'), '@', 1)),
    new.raw_user_meta_data ->> 'avatar_url',
    coalesce(new.raw_app_meta_data ->> 'provider', 'email'),
    private.generate_referral_code()
  )
  on conflict (id) do update
    set email = excluded.email,
        referral_code = coalesce(public.profiles.referral_code, excluded.referral_code);
  return new;
end;
$$;

revoke all on function private.handle_new_user() from public;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

insert into public.app_settings (id) values (1) on conflict (id) do nothing;

create or replace function public.ef_ist_day(offset_days integer default 0)
returns date
language sql
stable
set search_path = ''
as $$
  select ((now() at time zone 'Asia/Kolkata')::date + offset_days);
$$;

create or replace function public.ef_claim_streak(p_user_id uuid)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_settings public.app_settings%rowtype;
  v_user public.profiles%rowtype;
  v_today date := public.ef_ist_day(0);
  v_yesterday date := public.ef_ist_day(-1);
  v_active_streak integer;
  v_next_day integer;
  v_new_streak integer;
  v_reward integer;
  v_claim_id uuid := gen_random_uuid();
begin
  select * into v_settings from public.app_settings where id = 1;
  if not v_settings.streak_enabled then
    return jsonb_build_object('status', 403, 'body', jsonb_build_object('error', 'Daily streak rewards are currently paused by admin.'));
  end if;

  select * into v_user from public.profiles where id = p_user_id for update;
  if not found then
    return jsonb_build_object('status', 404, 'body', jsonb_build_object('error', 'Account not found.'));
  end if;

  if v_user.last_checkin_day = v_today then
    return jsonb_build_object('status', 409, 'body', jsonb_build_object('error', 'You already claimed today’s streak bonus. Come back tomorrow!'));
  end if;

  if v_user.last_checkin_day = v_yesterday then
    v_active_streak := coalesce(v_user.streak_count, 0);
  else
    v_active_streak := 0;
  end if;

  v_next_day := (v_active_streak % 7) + 1;
  v_new_streak := v_active_streak + 1;

  select greatest(0, coalesce((v_settings.streak_rewards ->> (v_next_day - 1))::int, 0)) into v_reward;

  insert into public.streak_claims (id, user_id, day_number, reward_coins, day_key, created_at)
  values (v_claim_id, p_user_id, v_next_day, v_reward, v_today, now());

  update public.profiles
  set available_coins = available_coins + v_reward,
      lifetime_coins = lifetime_coins + v_reward,
      streak_count = v_new_streak,
      last_checkin_day = v_today
  where id = p_user_id
  returning * into v_user;

  if v_reward > 0 then
    insert into public.coin_transactions (id, user_id, tx_type, coins, description, reference_id, created_at)
    values (
      gen_random_uuid(),
      p_user_id,
      'streak',
      v_reward,
      format('Daily Check-In Streak Day %s (+%s coins)', v_next_day, v_reward),
      v_claim_id::text,
      now()
    );
  end if;

  return jsonb_build_object(
    'status', 200,
    'body', jsonb_build_object(
      'dayClaimed', v_next_day,
      'newStreak', v_new_streak,
      'rewardCoins', v_reward,
      'wallet', jsonb_build_object(
        'available_coins', v_user.available_coins,
        'locked_coins', v_user.locked_coins,
        'lifetime_coins', v_user.lifetime_coins,
        'streak_count', v_user.streak_count,
        'last_checkin_day', v_user.last_checkin_day
      )
    )
  );
end;
$$;

create or replace function public.ef_play_spin(p_user_id uuid, p_segment_index integer)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_settings public.app_settings%rowtype;
  v_user public.profiles%rowtype;
  v_today date := public.ef_ist_day(0);
  v_spins_today integer;
  v_segments jsonb;
  v_len integer;
  v_idx integer;
  v_reward integer;
  v_spin_id uuid := gen_random_uuid();
begin
  select * into v_settings from public.app_settings where id = 1;
  select * into v_user from public.profiles where id = p_user_id for update;
  if not found then
    return jsonb_build_object('status', 404, 'body', jsonb_build_object('error', 'Account not found.'));
  end if;

  select count(*)::int into v_spins_today
  from public.spin_logs
  where user_id = p_user_id and day_key = v_today;

  if v_spins_today >= v_settings.daily_spin_limit then
    return jsonb_build_object('status', 429, 'body', jsonb_build_object('error', format('Daily spin limit (%s) reached. Try again tomorrow!', v_settings.daily_spin_limit)));
  end if;

  v_segments := case
    when jsonb_typeof(v_settings.spin_segments) = 'array' and jsonb_array_length(v_settings.spin_segments) >= 2
      then v_settings.spin_segments
    else '[5, 10, 15, 25, 0, 20, 50, 10]'::jsonb
  end;
  v_len := jsonb_array_length(v_segments);
  v_idx := ((p_segment_index % v_len) + v_len) % v_len;
  v_reward := greatest(0, coalesce((v_segments ->> v_idx)::int, 0));

  insert into public.spin_logs (id, user_id, segment_index, reward_coins, day_key, created_at)
  values (v_spin_id, p_user_id, v_idx, v_reward, v_today, now());

  if v_reward > 0 then
    update public.profiles
    set available_coins = available_coins + v_reward,
        lifetime_coins = lifetime_coins + v_reward
    where id = p_user_id
    returning * into v_user;

    insert into public.coin_transactions (id, user_id, tx_type, coins, description, reference_id, created_at)
    values (
      gen_random_uuid(),
      p_user_id,
      'spin',
      v_reward,
      format('Spin Wheel reward (+%s coins)', v_reward),
      v_spin_id::text,
      now()
    );
  end if;

  return jsonb_build_object(
    'status', 200,
    'body', jsonb_build_object(
      'spinId', v_spin_id,
      'segmentIndex', v_idx,
      'rewardCoins', v_reward,
      'spinsRemaining', greatest(0, v_settings.daily_spin_limit - (v_spins_today + 1)),
      'wallet', jsonb_build_object(
        'available_coins', v_user.available_coins,
        'locked_coins', v_user.locked_coins,
        'lifetime_coins', v_user.lifetime_coins
      )
    )
  );
end;
$$;

create or replace function public.ef_apply_referral(p_user_id uuid, p_code text, p_device_hash text, p_client_ip text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_settings public.app_settings%rowtype;
  v_me public.profiles%rowtype;
  v_ref public.profiles%rowtype;
begin
  select * into v_settings from public.app_settings where id = 1;
  if not v_settings.referral_enabled then
    return jsonb_build_object('status', 403, 'body', jsonb_build_object('error', 'Referral program is currently paused.'));
  end if;

  select * into v_me from public.profiles where id = p_user_id for update;
  if not found or v_me.referred_by is not null or v_me.referral_rewarded then
    return jsonb_build_object('status', 409, 'body', jsonb_build_object('error', 'Referral code has already been applied to this account.'));
  end if;

  select * into v_ref from public.profiles where referral_code = upper(trim(p_code));
  if not found or v_ref.id = v_me.id then
    return jsonb_build_object('status', 400, 'body', jsonb_build_object('error', 'Invalid referral code.'));
  end if;

  if coalesce(p_device_hash, '') <> '' and coalesce(v_ref.bound_device_hash, '') <> '' and v_ref.bound_device_hash = p_device_hash then
    insert into public.security_logs (id, event_type, user_id, ip_address, device_hash, detail, created_at)
    values (
      gen_random_uuid(),
      'self_referral_clone_blocked',
      p_user_id,
      coalesce(p_client_ip, ''),
      p_device_hash,
      format('Blocked referral apply from same device as %s', v_ref.email),
      now()
    );
    return jsonb_build_object('status', 403, 'body', jsonb_build_object('error', 'Referral cannot be applied from the same device as the inviter.'));
  end if;

  update public.profiles set referred_by = v_ref.id where id = p_user_id;

  insert into public.referrals (id, referrer_id, referee_id, device_hash, ip_address, referrer_coins, referee_coins, status, created_at)
  values (
    gen_random_uuid(),
    v_ref.id,
    p_user_id,
    coalesce(p_device_hash, ''),
    coalesce(p_client_ip, ''),
    v_settings.referrer_bonus_coins,
    v_settings.referee_bonus_coins,
    'pending',
    now()
  );

  return jsonb_build_object('status', 200, 'body', jsonb_build_object('message', 'Referral code linked! Complete your first Video or Article to unlock bonus coins for both of you.'));
end;
$$;

create or replace function public.ef_complete_timed_task(p_user_id uuid, p_task_type text, p_item_id uuid, p_session_id uuid, p_device_hash text, p_client_ip text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_settings public.app_settings%rowtype;
  v_today date := public.ef_ist_day(0);
  v_session public.task_sessions%rowtype;
  v_elapsed integer;
  v_remaining integer;
  v_used integer;
  v_limit integer;
  v_item_title text;
  v_item_reward integer;
  v_reward integer;
  v_user public.profiles%rowtype;
  v_referrer public.profiles%rowtype;
  v_ref public.referrals%rowtype;
  v_ref_coins integer := 0;
  v_referee_coins integer := 0;
  v_ref_bonus jsonb := null;
begin
  select * into v_settings from public.app_settings where id = 1;
  select * into v_user from public.profiles where id = p_user_id for update;
  if not found then
    return jsonb_build_object('status', 404, 'body', jsonb_build_object('error', 'Account not found.'));
  end if;

  select * into v_session
  from public.task_sessions
  where id = p_session_id and user_id = p_user_id and task_type = p_task_type and item_id = p_item_id
  for update;

  if not found then
    return jsonb_build_object('status', 404, 'body', jsonb_build_object('error', 'Task session not found.'));
  end if;
  if v_session.completed_at is not null then
    return jsonb_build_object('status', 409, 'body', jsonb_build_object('error', 'This task session has already been claimed.'));
  end if;

  v_elapsed := floor(extract(epoch from (now() - v_session.started_at)))::int;
  if v_elapsed < v_session.required_seconds then
    v_remaining := v_session.required_seconds - v_elapsed;
    return jsonb_build_object(
      'status', 400,
      'body', jsonb_build_object(
        'error', format('Please wait %s more second(s) before claiming coins.', v_remaining),
        'remainingSeconds', v_remaining
      )
    );
  end if;

  select count(*)::int into v_used
  from public.task_completions
  where user_id = p_user_id and task_type = p_task_type and day_key = v_today;

  v_limit := case when p_task_type = 'video' then v_settings.daily_video_limit else v_settings.daily_article_limit end;
  if v_used >= v_limit then
    return jsonb_build_object('status', 429, 'body', jsonb_build_object('error', format('Daily %s limit (%s) reached.', p_task_type, v_limit)));
  end if;

  if exists (
    select 1 from public.task_completions
    where user_id = p_user_id and task_type = p_task_type and item_id = p_item_id and day_key = v_today
  ) then
    return jsonb_build_object('status', 409, 'body', jsonb_build_object('error', format('Already claimed reward for this %s today.', p_task_type)));
  end if;

  if p_task_type = 'video' then
    select title, reward_coins into v_item_title, v_item_reward from public.videos where id = p_item_id and is_active = true;
    v_reward := coalesce(v_item_reward, v_settings.video_reward_coins);
  else
    select title, reward_coins into v_item_title, v_item_reward from public.articles where id = p_item_id and is_active = true;
    v_reward := coalesce(v_item_reward, v_settings.article_reward_coins);
  end if;

  if v_item_title is null then
    return jsonb_build_object('status', 404, 'body', jsonb_build_object('error', format('%s is no longer active.', p_task_type)));
  end if;

  update public.task_sessions set completed_at = now() where id = p_session_id;

  insert into public.task_completions (id, user_id, task_type, item_id, reward_coins, day_key, created_at)
  values (gen_random_uuid(), p_user_id, p_task_type, p_item_id, v_reward, v_today, now());

  update public.profiles
  set available_coins = available_coins + v_reward,
      lifetime_coins = lifetime_coins + v_reward
  where id = p_user_id
  returning * into v_user;

  insert into public.coin_transactions (id, user_id, tx_type, coins, description, reference_id, created_at)
  values (
    gen_random_uuid(),
    p_user_id,
    p_task_type,
    v_reward,
    format('%s: %s', case when p_task_type = 'video' then 'Watched video' else 'Read article' end, v_item_title),
    p_item_id::text,
    now()
  );

  if v_settings.referral_enabled and v_user.referred_by is not null and not v_user.referral_rewarded then
    select * into v_ref from public.referrals where referee_id = p_user_id and status = 'pending' for update;
    select * into v_referrer from public.profiles where id = v_user.referred_by for update;

    if v_ref.id is not null and v_referrer.id is not null and not v_referrer.is_banned then
      if coalesce(p_device_hash, '') <> '' and coalesce(v_referrer.bound_device_hash, '') <> '' and v_referrer.bound_device_hash = p_device_hash then
        update public.referrals set status = 'blocked' where id = v_ref.id;
        update public.profiles set referral_rewarded = true where id = p_user_id;
        insert into public.security_logs (id, event_type, user_id, ip_address, device_hash, detail, created_at)
        values (
          gen_random_uuid(),
          'referral_clone_blocked',
          p_user_id,
          coalesce(p_client_ip, ''),
          p_device_hash,
          format('Blocked referral payout because device matched referrer %s', v_referrer.id),
          now()
        );
      else
        v_ref_coins := greatest(0, v_settings.referrer_bonus_coins);
        v_referee_coins := greatest(0, v_settings.referee_bonus_coins);

        update public.profiles set referral_rewarded = true where id = p_user_id;
        update public.referrals
        set status = 'rewarded', referrer_coins = v_ref_coins, referee_coins = v_referee_coins, rewarded_at = now()
        where id = v_ref.id;

        if v_ref_coins > 0 then
          update public.profiles
          set available_coins = available_coins + v_ref_coins,
              lifetime_coins = lifetime_coins + v_ref_coins
          where id = v_referrer.id;

          insert into public.coin_transactions (id, user_id, tx_type, coins, description, reference_id, created_at)
          values (
            gen_random_uuid(),
            v_referrer.id,
            'referral',
            v_ref_coins,
            format('Referral bonus for inviting %s', v_user.full_name),
            v_ref.id::text,
            now()
          );
        end if;

        if v_referee_coins > 0 then
          update public.profiles
          set available_coins = available_coins + v_referee_coins,
              lifetime_coins = lifetime_coins + v_referee_coins
          where id = p_user_id
          returning * into v_user;

          insert into public.coin_transactions (id, user_id, tx_type, coins, description, reference_id, created_at)
          values (
            gen_random_uuid(),
            p_user_id,
            'referral',
            v_referee_coins,
            format('Welcome referral bonus (code %s)', v_referrer.referral_code),
            v_ref.id::text,
            now()
          );
        end if;

        v_ref_bonus := jsonb_build_object('referrerCoins', v_ref_coins, 'refereeCoins', v_referee_coins);
      end if;
    end if;
  end if;

  return jsonb_build_object(
    'status', 200,
    'body', jsonb_build_object(
      'rewardCoins', v_reward,
      'referralBonus', v_ref_bonus,
      'wallet', jsonb_build_object(
        'available_coins', v_user.available_coins,
        'locked_coins', v_user.locked_coins,
        'lifetime_coins', v_user.lifetime_coins
      )
    )
  );
end;
$$;

create or replace function public.ef_request_withdraw(p_user_id uuid, p_coins integer, p_method text, p_destination text, p_upi_id text, p_upi_mobile text, p_device_hash text, p_client_ip text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_settings public.app_settings%rowtype;
  v_user public.profiles%rowtype;
  v_min_coins integer;
  v_final_dest text := p_destination;
  v_amount_inr numeric(10, 2);
  v_req_id uuid := gen_random_uuid();
  v_req public.withdrawal_requests%rowtype;
begin
  select * into v_settings from public.app_settings where id = 1;
  v_min_coins := v_settings.min_withdrawal_inr * v_settings.coins_per_rupee;
  if p_coins < v_min_coins then
    return jsonb_build_object('status', 400, 'body', jsonb_build_object('error', format('Minimum withdrawal is ₹%s (%s coins).', v_settings.min_withdrawal_inr, v_min_coins)));
  end if;

  select * into v_user from public.profiles where id = p_user_id for update;
  if not found or v_user.available_coins < p_coins then
    return jsonb_build_object('status', 400, 'body', jsonb_build_object('error', 'Insufficient available coins for this withdrawal.'));
  end if;

  if p_method = 'upi' then
    v_final_dest := lower(trim(p_upi_id));
    if v_user.bound_upi_id is not null and lower(v_user.bound_upi_id) <> v_final_dest then
      return jsonb_build_object('status', 403, 'body', jsonb_build_object('error', format('Your account is locked to UPI %s. Contact Admin to update it.', v_user.bound_upi_id)));
    end if;

    if exists (select 1 from public.profiles where lower(bound_upi_id) = v_final_dest and id <> p_user_id)
       or (p_upi_mobile is not null and exists (select 1 from public.profiles where bound_upi_mobile = p_upi_mobile and id <> p_user_id))
       or exists (select 1 from public.withdrawal_requests where payout_method = 'upi' and lower(payout_destination) = v_final_dest and user_id <> p_user_id and status in ('pending', 'paid')) then
      insert into public.security_logs (id, event_type, user_id, ip_address, device_hash, detail, created_at)
      values (
        gen_random_uuid(),
        'duplicate_upi_blocked',
        p_user_id,
        coalesce(p_client_ip, ''),
        coalesce(p_device_hash, ''),
        format('Blocked reuse of UPI/mobile %s', v_final_dest),
        now()
      );
      return jsonb_build_object('status', 409, 'body', jsonb_build_object('error', 'This UPI ID or mobile UPI number is already linked to another account and cannot be reused.'));
    end if;

    if v_user.bound_upi_id is null then
      update public.profiles
      set bound_upi_id = v_final_dest,
          bound_upi_mobile = p_upi_mobile
      where id = p_user_id
      returning * into v_user;
    end if;
  end if;

  v_amount_inr := round((p_coins::numeric / v_settings.coins_per_rupee::numeric), 2);

  update public.profiles
  set available_coins = available_coins - p_coins,
      locked_coins = locked_coins + p_coins
  where id = p_user_id
  returning * into v_user;

  insert into public.withdrawal_requests (id, user_id, coins_locked, amount_inr, payout_method, payout_destination, status, created_at)
  values (v_req_id, p_user_id, p_coins, v_amount_inr, p_method, v_final_dest, 'pending', now())
  returning * into v_req;

  insert into public.coin_transactions (id, user_id, tx_type, coins, description, reference_id, created_at)
  values (
    gen_random_uuid(),
    p_user_id,
    'withdraw_lock',
    -p_coins,
    format('Locked %s coins (₹%s) for manual withdrawal review', p_coins, v_amount_inr),
    v_req_id::text,
    now()
  );

  return jsonb_build_object(
    'status', 201,
    'body', jsonb_build_object(
      'request', to_jsonb(v_req),
      'wallet', jsonb_build_object(
        'available_coins', v_user.available_coins,
        'locked_coins', v_user.locked_coins,
        'lifetime_coins', v_user.lifetime_coins,
        'bound_upi_id', v_user.bound_upi_id
      ),
      'boundUpiId', v_user.bound_upi_id
    )
  );
end;
$$;

create or replace function public.ef_review_withdrawal(p_admin_id uuid, p_withdrawal_id uuid, p_action text, p_utr text, p_note text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_wr public.withdrawal_requests%rowtype;
begin
  select * into v_wr from public.withdrawal_requests where id = p_withdrawal_id for update;
  if not found then
    return jsonb_build_object('status', 404, 'body', jsonb_build_object('error', 'Withdrawal request not found.'));
  end if;
  if v_wr.status <> 'pending' then
    return jsonb_build_object('status', 409, 'body', jsonb_build_object('error', 'Request already reviewed.'));
  end if;

  if p_action = 'approve' then
    update public.profiles
    set locked_coins = greatest(0, locked_coins - v_wr.coins_locked)
    where id = v_wr.user_id;

    update public.withdrawal_requests
    set status = 'paid',
        utr_reference = trim(p_utr),
        admin_note = coalesce(nullif(trim(p_note), ''), 'Manual payout completed'),
        reviewed_at = now(),
        reviewed_by = p_admin_id
    where id = p_withdrawal_id
    returning * into v_wr;

    insert into public.coin_transactions (id, user_id, tx_type, coins, description, reference_id, created_at)
    values (
      gen_random_uuid(),
      v_wr.user_id,
      'withdraw_paid',
      0,
      format('Withdrawal ₹%s paid manually (Ref: %s)', v_wr.amount_inr, trim(p_utr)),
      v_wr.id::text,
      now()
    );
  else
    update public.profiles
    set locked_coins = greatest(0, locked_coins - v_wr.coins_locked),
        available_coins = available_coins + v_wr.coins_locked
    where id = v_wr.user_id;

    update public.withdrawal_requests
    set status = 'rejected',
        admin_note = trim(p_note),
        reviewed_at = now(),
        reviewed_by = p_admin_id
    where id = p_withdrawal_id
    returning * into v_wr;

    insert into public.coin_transactions (id, user_id, tx_type, coins, description, reference_id, created_at)
    values (
      gen_random_uuid(),
      v_wr.user_id,
      'withdraw_refund',
      v_wr.coins_locked,
      format('Withdrawal rejected & refunded (%s)', trim(p_note)),
      v_wr.id::text,
      now()
    );
  end if;

  return jsonb_build_object('status', 200, 'body', jsonb_build_object('request', to_jsonb(v_wr)));
end;
$$;

create or replace function public.ef_adjust_coins(p_admin_id uuid, p_target_user_id uuid, p_delta integer, p_reason text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_user public.profiles%rowtype;
begin
  select * into v_user from public.profiles where id = p_target_user_id for update;
  if not found then
    return jsonb_build_object('status', 404, 'body', jsonb_build_object('error', 'User not found.'));
  end if;
  if v_user.available_coins + p_delta < 0 then
    return jsonb_build_object('status', 400, 'body', jsonb_build_object('error', 'Cannot reduce available coins below zero.'));
  end if;

  update public.profiles
  set available_coins = available_coins + p_delta,
      lifetime_coins = lifetime_coins + greatest(0, p_delta)
  where id = p_target_user_id
  returning * into v_user;

  insert into public.coin_transactions (id, user_id, tx_type, coins, description, reference_id, created_at)
  values (
    gen_random_uuid(),
    v_user.id,
    'admin_adjust',
    p_delta,
    coalesce(nullif(trim(p_reason), ''), 'Manual admin coin adjustment'),
    p_admin_id::text,
    now()
  );

  return jsonb_build_object('status', 200, 'body', jsonb_build_object('user', to_jsonb(v_user)));
end;
$$;

revoke all on function public.ef_ist_day(integer) from public, anon, authenticated;
grant execute on function public.ef_ist_day(integer) to service_role;

revoke all on function public.ef_claim_streak(uuid) from public, anon, authenticated;
grant execute on function public.ef_claim_streak(uuid) to service_role;

revoke all on function public.ef_play_spin(uuid, integer) from public, anon, authenticated;
grant execute on function public.ef_play_spin(uuid, integer) to service_role;

revoke all on function public.ef_apply_referral(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.ef_apply_referral(uuid, text, text, text) to service_role;

revoke all on function public.ef_complete_timed_task(uuid, text, uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.ef_complete_timed_task(uuid, text, uuid, uuid, text, text) to service_role;

revoke all on function public.ef_request_withdraw(uuid, integer, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.ef_request_withdraw(uuid, integer, text, text, text, text, text, text) to service_role;

revoke all on function public.ef_review_withdrawal(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.ef_review_withdrawal(uuid, uuid, text, text, text) to service_role;

revoke all on function public.ef_adjust_coins(uuid, uuid, integer, text) from public, anon, authenticated;
grant execute on function public.ef_adjust_coins(uuid, uuid, integer, text) to service_role;

-- Scratch Cards, Daily Quiz, Daily Missions & Leaderboard Indexes
alter table public.app_settings
  add column if not exists daily_scratch_limit integer not null default 3 check (daily_scratch_limit >= 0),
  add column if not exists scratch_rewards jsonb not null default '[5, 10, 15, 25, 35, 50]'::jsonb,
  add column if not exists daily_quiz_limit integer not null default 5 check (daily_quiz_limit >= 0),
  add column if not exists quiz_reward_coins integer not null default 10 check (quiz_reward_coins >= 0),
  add column if not exists daily_mission_bonus_coins integer not null default 30 check (daily_mission_bonus_coins >= 0);

alter table public.coin_transactions
  drop constraint if exists coin_transactions_tx_type_check;

alter table public.coin_transactions
  add constraint coin_transactions_tx_type_check
  check (
    tx_type in (
      'video', 'article', 'spin', 'streak', 'referral',
      'scratch', 'quiz', 'mission',
      'withdraw_lock', 'withdraw_paid', 'withdraw_refund', 'admin_adjust'
    )
  );

create table if not exists public.scratch_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  reward_coins integer not null check (reward_coins >= 0),
  day_key date not null,
  created_at timestamptz not null default now()
);

create table if not exists public.quiz_questions (
  id uuid primary key default gen_random_uuid(),
  question text not null,
  options jsonb not null,
  correct_index integer not null check (correct_index between 0 and 3),
  category text not null default 'General',
  reward_coins integer check (reward_coins is null or reward_coins >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.quiz_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  question_id uuid not null references public.quiz_questions(id) on delete cascade,
  selected_index integer not null check (selected_index between 0 and 3),
  is_correct boolean not null,
  reward_coins integer not null default 0 check (reward_coins >= 0),
  day_key date not null,
  created_at timestamptz not null default now(),
  unique (user_id, question_id, day_key)
);

create table if not exists public.daily_mission_claims (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  day_key date not null,
  bonus_coins integer not null check (bonus_coins >= 0),
  created_at timestamptz not null default now(),
  unique (user_id, day_key)
);

create index if not exists idx_scratch_logs_user_day on public.scratch_logs (user_id, day_key);
create index if not exists idx_quiz_questions_active_created on public.quiz_questions (is_active, created_at desc);
create index if not exists idx_quiz_attempts_user_day on public.quiz_attempts (user_id, day_key);
create index if not exists idx_quiz_attempts_question on public.quiz_attempts (question_id);
create index if not exists idx_profiles_leaderboard on public.profiles (role, is_banned, lifetime_coins desc);

alter table public.scratch_logs enable row level security;
alter table public.quiz_questions enable row level security;
alter table public.quiz_attempts enable row level security;
alter table public.daily_mission_claims enable row level security;

drop policy if exists "scratch_logs_select_own" on public.scratch_logs;
create policy "scratch_logs_select_own" on public.scratch_logs
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "quiz_questions_deny_client" on public.quiz_questions;
create policy "quiz_questions_deny_client" on public.quiz_questions
  for select to anon, authenticated
  using (false);

drop policy if exists "quiz_attempts_select_own" on public.quiz_attempts;
create policy "quiz_attempts_select_own" on public.quiz_attempts
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "daily_mission_claims_select_own" on public.daily_mission_claims;
create policy "daily_mission_claims_select_own" on public.daily_mission_claims
  for select to authenticated
  using ((select auth.uid()) = user_id);

create or replace function public.ef_scratch_card(p_user_id uuid, p_option_index integer)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_settings public.app_settings%rowtype;
  v_user public.profiles%rowtype;
  v_today date := public.ef_ist_day(0);
  v_scratches_today integer;
  v_pool jsonb;
  v_len integer;
  v_idx integer;
  v_reward integer;
  v_scratch_id uuid := gen_random_uuid();
begin
  select * into v_settings from public.app_settings where id = 1;
  select * into v_user from public.profiles where id = p_user_id for update;
  if not found then
    return jsonb_build_object('status', 404, 'body', jsonb_build_object('error', 'Account not found.'));
  end if;

  select count(*)::int into v_scratches_today
  from public.scratch_logs
  where user_id = p_user_id and day_key = v_today;

  if v_scratches_today >= v_settings.daily_scratch_limit then
    return jsonb_build_object('status', 429, 'body', jsonb_build_object('error', format('Daily scratch card limit (%s) reached. Come back tomorrow!', v_settings.daily_scratch_limit)));
  end if;

  v_pool := case
    when jsonb_typeof(v_settings.scratch_rewards) = 'array' and jsonb_array_length(v_settings.scratch_rewards) >= 1
      then v_settings.scratch_rewards
    else '[5, 10, 15, 25, 35, 50]'::jsonb
  end;
  v_len := jsonb_array_length(v_pool);
  v_idx := ((p_option_index % v_len) + v_len) % v_len;
  v_reward := greatest(0, coalesce((v_pool ->> v_idx)::int, 0));

  insert into public.scratch_logs (id, user_id, reward_coins, day_key, created_at)
  values (v_scratch_id, p_user_id, v_reward, v_today, now());

  if v_reward > 0 then
    update public.profiles
    set available_coins = available_coins + v_reward,
        lifetime_coins = lifetime_coins + v_reward
    where id = p_user_id
    returning * into v_user;

    insert into public.coin_transactions (id, user_id, tx_type, coins, description, reference_id, created_at)
    values (
      gen_random_uuid(),
      p_user_id,
      'scratch',
      v_reward,
      format('Scratch & Win surprise (+%s coins)', v_reward),
      v_scratch_id::text,
      now()
    );
  end if;

  return jsonb_build_object(
    'status', 200,
    'body', jsonb_build_object(
      'scratchId', v_scratch_id,
      'rewardCoins', v_reward,
      'scratchesRemaining', greatest(0, v_settings.daily_scratch_limit - (v_scratches_today + 1)),
      'wallet', jsonb_build_object(
        'available_coins', v_user.available_coins,
        'locked_coins', v_user.locked_coins,
        'lifetime_coins', v_user.lifetime_coins
      )
    )
  );
end;
$$;

create or replace function public.ef_answer_quiz(p_user_id uuid, p_question_id uuid, p_selected_index integer)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_settings public.app_settings%rowtype;
  v_user public.profiles%rowtype;
  v_q public.quiz_questions%rowtype;
  v_today date := public.ef_ist_day(0);
  v_used integer;
  v_correct boolean;
  v_reward integer;
  v_attempt_id uuid := gen_random_uuid();
begin
  if p_selected_index < 0 or p_selected_index > 3 then
    return jsonb_build_object('status', 400, 'body', jsonb_build_object('error', 'Choose a valid answer option (0-3).'));
  end if;

  select * into v_settings from public.app_settings where id = 1;
  select * into v_user from public.profiles where id = p_user_id for update;
  if not found then
    return jsonb_build_object('status', 404, 'body', jsonb_build_object('error', 'Account not found.'));
  end if;

  select count(*)::int into v_used
  from public.quiz_attempts
  where user_id = p_user_id and day_key = v_today;

  if v_used >= v_settings.daily_quiz_limit then
    return jsonb_build_object('status', 429, 'body', jsonb_build_object('error', format('Daily quiz limit (%s) reached. Come back tomorrow!', v_settings.daily_quiz_limit)));
  end if;

  if exists (
    select 1 from public.quiz_attempts
    where user_id = p_user_id and question_id = p_question_id and day_key = v_today
  ) then
    return jsonb_build_object('status', 409, 'body', jsonb_build_object('error', 'You already answered this question today.'));
  end if;

  select * into v_q from public.quiz_questions where id = p_question_id and is_active = true;
  if not found then
    return jsonb_build_object('status', 404, 'body', jsonb_build_object('error', 'Quiz question not found or inactive.'));
  end if;

  v_correct := (p_selected_index = v_q.correct_index);
  v_reward := case when v_correct then greatest(0, coalesce(v_q.reward_coins, v_settings.quiz_reward_coins)) else 0 end;

  insert into public.quiz_attempts (id, user_id, question_id, selected_index, is_correct, reward_coins, day_key, created_at)
  values (v_attempt_id, p_user_id, p_question_id, p_selected_index, v_correct, v_reward, v_today, now());

  if v_reward > 0 then
    update public.profiles
    set available_coins = available_coins + v_reward,
        lifetime_coins = lifetime_coins + v_reward
    where id = p_user_id
    returning * into v_user;

    insert into public.coin_transactions (id, user_id, tx_type, coins, description, reference_id, created_at)
    values (
      gen_random_uuid(),
      p_user_id,
      'quiz',
      v_reward,
      format('Daily Quiz correct answer (+%s coins)', v_reward),
      v_attempt_id::text,
      now()
    );
  end if;

  return jsonb_build_object(
    'status', 200,
    'body', jsonb_build_object(
      'attemptId', v_attempt_id,
      'isCorrect', v_correct,
      'correctIndex', v_q.correct_index,
      'rewardCoins', v_reward,
      'quizzesRemaining', greatest(0, v_settings.daily_quiz_limit - (v_used + 1)),
      'wallet', jsonb_build_object(
        'available_coins', v_user.available_coins,
        'locked_coins', v_user.locked_coins,
        'lifetime_coins', v_user.lifetime_coins
      )
    )
  );
end;
$$;

create or replace function public.ef_claim_daily_mission(p_user_id uuid)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_settings public.app_settings%rowtype;
  v_user public.profiles%rowtype;
  v_today date := public.ef_ist_day(0);
  v_tasks integer;
  v_games integer;
  v_quizzes integer;
  v_bonus integer;
  v_claim_id uuid := gen_random_uuid();
begin
  select * into v_settings from public.app_settings where id = 1;
  select * into v_user from public.profiles where id = p_user_id for update;
  if not found then
    return jsonb_build_object('status', 404, 'body', jsonb_build_object('error', 'Account not found.'));
  end if;

  if exists (select 1 from public.daily_mission_claims where user_id = p_user_id and day_key = v_today) then
    return jsonb_build_object('status', 409, 'body', jsonb_build_object('error', 'Today’s Daily Mission bonus has already been claimed!'));
  end if;

  select count(*)::int into v_tasks from public.task_completions where user_id = p_user_id and day_key = v_today;
  select (
    (select count(*) from public.spin_logs where user_id = p_user_id and day_key = v_today) +
    (select count(*) from public.scratch_logs where user_id = p_user_id and day_key = v_today)
  )::int into v_games;
  select count(*)::int into v_quizzes from public.quiz_attempts where user_id = p_user_id and day_key = v_today;

  if v_tasks < 1 or v_games < 1 or v_quizzes < 1 then
    return jsonb_build_object('status', 400, 'body', jsonb_build_object('error', 'Complete 1 Video/Article, 1 Spin or Scratch Card, and 1 Quiz first to unlock the Mission Bonus.'));
  end if;

  v_bonus := greatest(0, v_settings.daily_mission_bonus_coins);

  insert into public.daily_mission_claims (id, user_id, day_key, bonus_coins, created_at)
  values (v_claim_id, p_user_id, v_today, v_bonus, now());

  if v_bonus > 0 then
    update public.profiles
    set available_coins = available_coins + v_bonus,
        lifetime_coins = lifetime_coins + v_bonus
    where id = p_user_id
    returning * into v_user;

    insert into public.coin_transactions (id, user_id, tx_type, coins, description, reference_id, created_at)
    values (
      gen_random_uuid(),
      p_user_id,
      'mission',
      v_bonus,
      format('Daily Mission 3/3 completed (+%s bonus coins)', v_bonus),
      v_claim_id::text,
      now()
    );
  end if;

  return jsonb_build_object(
    'status', 200,
    'body', jsonb_build_object(
      'claimId', v_claim_id,
      'bonusCoins', v_bonus,
      'wallet', jsonb_build_object(
        'available_coins', v_user.available_coins,
        'locked_coins', v_user.locked_coins,
        'lifetime_coins', v_user.lifetime_coins
      )
    )
  );
end;
$$;

revoke all on function public.ef_scratch_card(uuid, integer) from public, anon, authenticated;
grant execute on function public.ef_scratch_card(uuid, integer) to service_role;

revoke all on function public.ef_answer_quiz(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.ef_answer_quiz(uuid, uuid, integer) to service_role;

revoke all on function public.ef_claim_daily_mission(uuid) from public, anon, authenticated;
grant execute on function public.ef_claim_daily_mission(uuid) to service_role;

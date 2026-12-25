-- Company logins: Nexo creates one username and password per company, replacing the open company link.
-- Only adds three new tables; nothing existing is changed. Safe to run more than once.
-- Requires 20261017_company_portal.sql.

create table if not exists public.sourcing_company_accounts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null unique references public.sourcing_companies(id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9][a-z0-9._-]{2,39}$'),
  password_hash text not null check (password_hash like 'scrypt$%'),
  active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_login_at timestamptz
);

-- Signed-in browsers. Only a hash of the cookie is stored; deleting a row signs that browser out at once.
create table if not exists public.sourcing_company_sessions (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.sourcing_company_accounts(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists sourcing_company_sessions_account on public.sourcing_company_sessions(account_id);

-- Recent sign-in attempts, to slow down password guessing (rows older than a day are removed by the app).
create table if not exists public.sourcing_company_login_attempts (
  id bigint generated always as identity primary key,
  username text not null,
  ip_hash text not null,
  created_at timestamptz not null default now()
);
create index if not exists sourcing_company_login_attempts_username on public.sourcing_company_login_attempts(username, created_at);
create index if not exists sourcing_company_login_attempts_ip on public.sourcing_company_login_attempts(ip_hash, created_at);

-- Closed to browser clients: only the server (service role) reads and writes these tables.
alter table public.sourcing_company_accounts enable row level security;
alter table public.sourcing_company_sessions enable row level security;
alter table public.sourcing_company_login_attempts enable row level security;
revoke all on public.sourcing_company_accounts, public.sourcing_company_sessions, public.sourcing_company_login_attempts from anon, authenticated;
grant all on public.sourcing_company_accounts, public.sourcing_company_sessions, public.sourcing_company_login_attempts to service_role;

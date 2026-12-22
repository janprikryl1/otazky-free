-- =====================================================================
--  Uživatelské účty – každý moderátor má vlastní kvízy
--  Spusť v Supabase → SQL Editor AŽ PO migraci 0001_init.sql.
--
--  Kvízy, které vznikly před touto migrací, nemají vlastníka. Převezme
--  je první uživatel, který se zaregistruje.
-- =====================================================================

-- ---------------------------------------------------------- uživatelé
create table if not exists public.users (
  id            uuid primary key default gen_random_uuid(),
  -- ukládá se už normalizovaný (malá písmena, bez mezer kolem)
  email         text        not null,
  name          text        not null,
  -- scrypt$N$r$p$sůl$hash – heslo samo se nikde neukládá
  password_hash text        not null,
  created_at    timestamptz not null default now(),
  constraint users_email_normalized check (
    email = lower(btrim(email)) and char_length(email) between 3 and 254
  ),
  constraint users_name_len check (char_length(btrim(name)) between 1 and 60)
);

create unique index if not exists users_email_uniq on public.users (email);

-- ------------------------------------------------- přihlášená zařízení
create table if not exists public.user_sessions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid        not null references public.users (id) on delete cascade,
  -- SHA-256 tokenu z cookie; samotný token zná jen prohlížeč
  token_hash text        not null unique,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists user_sessions_user_idx
  on public.user_sessions (user_id);

-- ------------------------------------------------- vlastník kvízu
alter table public.quizzes
  add column if not exists owner_id uuid references public.users (id) on delete cascade;

create index if not exists quizzes_owner_idx
  on public.quizzes (owner_id, created_at desc);

-- =====================================================================
--  Přístup – účty čte a zapisuje výhradně server (service-role klíč)
-- =====================================================================

alter table public.users         enable row level security;
alter table public.user_sessions enable row level security;

revoke all on public.users, public.user_sessions from anon, authenticated;

grant select, insert, update, delete on
  public.users,
  public.user_sessions
  to service_role;

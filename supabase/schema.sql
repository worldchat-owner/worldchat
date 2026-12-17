-- Run this in Supabase SQL Editor. Enable Google provider in Authentication > Providers.
create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text unique not null check (char_length(username) between 3 and 20),
  display_name text not null default 'Traveler',
  gender text not null default 'Prefer not to say'
    check (gender in ('Woman','Man','Non-binary','Prefer not to say')),
  country text not null default 'Japan',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.friendships (
  id uuid primary key default gen_random_uuid(),
  requester uuid not null references public.profiles(id) on delete cascade,
  addressee uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','accepted','declined','blocked')),
  created_at timestamptz not null default now(),
  unique(requester, addressee),
  check (requester <> addressee)
);

create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter uuid not null references public.profiles(id) on delete cascade,
  reported_user uuid,
  reason text not null check (char_length(reason) between 1 and 1000),
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
alter table public.friendships enable row level security;
alter table public.reports enable row level security;

create policy "Profiles are searchable by signed-in users"
on public.profiles for select to authenticated using (true);
create policy "Users create their own profile"
on public.profiles for insert to authenticated with check (auth.uid() = id);
create policy "Users update their own profile"
on public.profiles for update to authenticated using (auth.uid() = id) with check (auth.uid() = id);

create policy "Participants can view friendships"
on public.friendships for select to authenticated
using (auth.uid() = requester or auth.uid() = addressee);
create policy "Users can send friend requests"
on public.friendships for insert to authenticated
with check (auth.uid() = requester);
create policy "Recipients can respond to requests"
on public.friendships for update to authenticated
using (auth.uid() = addressee)
with check (auth.uid() = addressee);

create policy "Users can submit reports"
on public.reports for insert to authenticated
with check (auth.uid() = reporter);
create policy "Users can view their own reports"
on public.reports for select to authenticated
using (auth.uid() = reporter);

-- Production note: restrict profile search fields via a server-side RPC/view,
-- add moderation review tooling, and validate friend request rate limits.

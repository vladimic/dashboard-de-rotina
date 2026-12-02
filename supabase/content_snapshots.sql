-- Daily photo of the Notion "Conteúdo Digital" database: how many ideas sit in
-- each Status, by Responsável (Notion keeps no status history). One row per
-- status and owner per São Paulo day; the day's last photo replaces earlier ones.
-- Written and read by /api/notion-tasks?scope=content with the service role.
--
-- Run once in Supabase → SQL Editor.

create table if not exists public.content_snapshots (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  status text not null,
  owner text not null,
  n integer not null default 0,
  taken_at timestamptz not null default now(),
  primary key (user_id, day, status, owner)
);

create index if not exists content_snapshots_user_day_idx on public.content_snapshots (user_id, day);

alter table public.content_snapshots enable row level security;

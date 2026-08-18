create table if not exists public.app_event_logs (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid references public.app_users(id) on delete set null,
  event_type text not null,
  entity_type text,
  entity_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists app_event_logs_created_at_idx on public.app_event_logs (created_at desc);
create index if not exists app_event_logs_actor_created_idx on public.app_event_logs (actor_user_id, created_at desc);
create index if not exists app_event_logs_event_created_idx on public.app_event_logs (event_type, created_at desc);

create table if not exists public.admin_backup_runs (
  id uuid primary key default gen_random_uuid(),
  provider text,
  storage_region text,
  status text not null default 'unknown',
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  details jsonb not null default '{}'::jsonb
);

create index if not exists admin_backup_runs_started_at_idx on public.admin_backup_runs (started_at desc);

create table if not exists public.trial_feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.app_users(id) on delete set null,
  kind text not null check (kind in ('satisfaction', 'suggestion')),
  rating int check (rating between 1 and 5),
  message text,
  status text not null default 'new',
  created_at timestamptz not null default now()
);

create index if not exists trial_feedback_kind_created_idx on public.trial_feedback (kind, created_at desc);

alter table public.app_users
  add column if not exists admin_permissions jsonb not null default '{}'::jsonb,
  add column if not exists badge_label text;

alter table public.app_users
  drop constraint if exists app_users_role_check;

alter table public.app_users
  add constraint app_users_role_check check (role in ('broker', 'admin', 'support'));

alter table public.admin_backup_runs
  add column if not exists artifact_path text,
  add column if not exists size_bytes bigint;

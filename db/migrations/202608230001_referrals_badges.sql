alter table public.app_users
  add column if not exists badge_label text;

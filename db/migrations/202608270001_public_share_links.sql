alter table public.share_snapshots
  add column if not exists public_token text;

create unique index if not exists share_snapshots_public_token_idx
  on public.share_snapshots (public_token)
  where public_token is not null;

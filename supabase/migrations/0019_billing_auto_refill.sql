create table public.billing_auto_refill (
  pharmacy_id uuid primary key references public.pharmacy(id) on delete cascade,
  enabled boolean not null default false,
  last_attempt_at timestamptz
);

alter table public.billing_auto_refill enable row level security;
revoke all on public.billing_auto_refill from anon, authenticated;

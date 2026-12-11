-- Where we read each product's availability page (Pharmaca Fennica), found via Keenable search.
create table if not exists source_page (
  product_key text primary key,        -- upper(name) || '|' || form
  url         text not null,
  title       text,
  found_at    timestamptz not null default now()
);
alter table source_page enable row level security;
drop policy if exists read_signed_in on source_page;
create policy read_signed_in on source_page for select to authenticated using (true);

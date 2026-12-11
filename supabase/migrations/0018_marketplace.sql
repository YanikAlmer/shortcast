create table marketplace_grant (
  id text primary key,
  test boolean not null,
  provision_operation text,
  key_hash text unique,
  revoked boolean not null default false
);

create table marketplace_order (
  grant_id text not null references marketplace_grant(id),
  order_id text not null,
  remaining integer not null check (remaining >= 0),
  primary key (grant_id, order_id)
);

alter table marketplace_grant enable row level security;
alter table marketplace_order enable row level security;
revoke all on marketplace_grant, marketplace_order from anon, authenticated;

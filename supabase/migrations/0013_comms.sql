-- Patient ↔ pharmacy conversations: Heads-up over voice or WhatsApp with an agent
-- answering questions (rule R13), and the inbound line ("is X in stock?").
-- Applies on top of 0002_heads_up.sql.

-- The pharmacy's own lines. Inbound calls and messages find their pharmacy by the
-- number they were sent to.
alter table pharmacy
  add column if not exists voice_line    text unique,            -- E.164; patients call it, Heads-up calls come from it
  add column if not exists whatsapp_line text unique,            -- E.164 WhatsApp sender
  add column if not exists opening_hours text;                   -- read out as written, e.g. 'Mon–Fri 8–20, Sat 9–17'

-- Packs on the shelf. null = not tracked, so the agent says it can't tell.
-- The team's 0006_demand_surge adds the same column; whichever runs first creates it.
alter table watchlist_item
  add column if not exists on_hand integer check (on_hand >= 0);

-- "What the customer likes more": asked at the counter together with the opt-in.
alter table patient_optin
  add column if not exists channel_pref text not null default 'voice'
    check (channel_pref in ('voice', 'whatsapp'));

alter table heads_up drop constraint if exists heads_up_channel_check;
alter table heads_up add constraint heads_up_channel_check
  check (channel in ('voice', 'whatsapp', 'sms'));

alter table credit_ledger drop constraint if exists credit_ledger_reason_check;
alter table credit_ledger add constraint credit_ledger_reason_check
  check (reason in ('subscription_grant', 'renewal_grant', 'credit_pack', 'action_plan',
                    'refund_no_answer', 'sensor_bonus', 'manual', 'heads_up', 'stock_inquiry'));

alter table webhook_event drop constraint if exists webhook_event_provider_check;
alter table webhook_event add constraint webhook_event_provider_check
  check (provider in ('creem', 'keenable', 'twilio', 'elevenlabs'));

-- One row per conversation with a patient or caller, on either channel.
-- Outbound rows belong to a heads_up; inbound rows stand alone.
-- No transcript is kept: `turns` is the WhatsApp agent's working memory while the
-- conversation is open and is cleared when it closes. The other party's number is
-- stored only as a keyed hash, except when they ask to be called back.
create table if not exists conversation (
  id             uuid primary key default gen_random_uuid(),
  pharmacy_id    uuid not null references pharmacy on delete cascade,
  channel        text not null check (channel in ('voice', 'whatsapp')),
  direction      text not null check (direction in ('outbound', 'inbound')),
  heads_up_id    bigint references heads_up on delete set null,
  peer_hash      text,                             -- HMAC of the other party's number
  provider_ref   text,                             -- ElevenLabs conversation id or Twilio message sid
  status         text not null default 'open' check (status in ('open', 'closed')),
  outcome        jsonb,                            -- {kind, ...}: stock_answer, callback, pickup, remind, opt_out, no_request
  callback_phone text,                             -- inbound only, set when the caller asks for a call back
  turns          jsonb,                            -- [{role, text}], WhatsApp only, null once closed
  rule_checks    jsonb not null default '[]',      -- R13 badges
  started_at     timestamptz not null default now(),
  closed_at      timestamptz
);
create index if not exists conversation_pharmacy on conversation (pharmacy_id, started_at desc);
create index if not exists conversation_peer on conversation (pharmacy_id, channel, peer_hash) where status = 'open';
create unique index if not exists conversation_provider_ref on conversation (provider_ref) where provider_ref is not null;

alter table conversation enable row level security;
drop policy if exists own_rows on conversation;
create policy own_rows on conversation for select to authenticated
  using (pharmacy_id in (select id from pharmacy where owner = auth.uid()));
grant select on conversation to authenticated;
grant all on conversation to service_role;

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'conversation') then
    alter publication supabase_realtime add table conversation;
  end if;
end $$;

-- Stock lookup for the agent: fuzzy match on the product name, limited to what
-- this pharmacy has on its watchlist. Strength and form in the query break ties.
create or replace function find_stock(p_pharmacy uuid, p_query text, p_limit integer default 6)
returns table (
  vnr text, name text, strength text, form text, size_text text, narcotic boolean,
  on_hand integer, short boolean, official_end date, predicted_end date, score real
)
language sql stable
set search_path = public
as $$
  select k.vnr, p.name, p.strength, p.form, k.size_text,
         p.narcotic is not null and p.narcotic <> '',
         w.on_hand,
         coalesce(s.active, false),
         s.end_date,
         f.predicted_end,
         (word_similarity(p.name, p_query)
           + case when p.strength is not null
                   and p_query ~* ('(^|[^0-9])' || split_part(p.strength, ' ', 1) || '([^0-9]|$)')
                  then 0.3 else 0 end
           + case when p_query ~* 'depot|prolong|retard|\mxr\M|\msr\M'
                   and p.form ~* 'depot' then 0.2 else 0 end)::real
  from watchlist_item w
  join pack k on k.vnr = w.vnr
  join product p on p.id = k.product_id
  left join shortage_current s on s.vnr = k.vnr
  left join lateral (
    select fc.predicted_end from forecast fc
    where fc.vnr = k.vnr and fc.kind = 'slip' and not fc.abstained
    order by fc.run_id desc limit 1
  ) f on true
  where w.pharmacy_id = p_pharmacy
    and word_similarity(p.name, p_query) >= 0.45
  order by 11 desc, k.vnr
  limit p_limit
$$;

-- Which of these lowercase words are medicine names (a product's first word or a
-- substance's first word)? Rule R13 uses it to catch a reply that names a medicine
-- it was not asked about.
create or replace function known_medicine_names(p_words text[])
returns setof text
language sql stable
set search_path = public
as $$
  select distinct lower(split_part(name, ' ', 1)) from product
   where lower(split_part(name, ' ', 1)) = any (p_words)
  union
  select distinct lower(split_part(name_en, ' ', 1)) from substance
   where lower(split_part(name_en, ' ', 1)) = any (p_words)
$$;

-- One credit, once. Returns 'ok', 'duplicate' (this idem_key was already debited)
-- or 'insufficient'. The advisory lock makes check-then-insert safe when two
-- contacts for the same pharmacy are placed at once.
create or replace function debit_credit(p_pharmacy uuid, p_reason text, p_idem text, p_ref text default null)
returns text
language plpgsql
set search_path = public
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_pharmacy::text, 0));
  if exists (select 1 from credit_ledger where idem_key = p_idem) then
    return 'duplicate';
  end if;
  if coalesce((select sum(delta) from credit_ledger where pharmacy_id = p_pharmacy), 0) < 1 then
    return 'insufficient';
  end if;
  insert into credit_ledger (pharmacy_id, delta, reason, idem_key, ref)
  values (p_pharmacy, -1, p_reason, p_idem, p_ref);
  return 'ok';
end
$$;

-- Daily clean-up. Closes conversations left open and clears their working memory,
-- drops call-back numbers after a week, and deletes an opt-in once its
-- "back in stock" message has gone out (R12: the number goes when the shortage ends).
create or replace function comms_purge()
returns void
language sql
set search_path = public
as $$
  update conversation
     set status = 'closed', turns = null, closed_at = coalesce(closed_at, now())
   where status = 'open' and started_at < now() - interval '24 hours';
  update conversation set turns = null
   where status = 'closed' and turns is not null;
  update conversation set callback_phone = null
   where callback_phone is not null and started_at < now() - interval '7 days';
  delete from patient_optin o
   where exists (
     select 1 from heads_up h
      where h.optin_id = o.id and h.script = 'back_in_stock'
        and h.status in ('placed', 'answered', 'no_answer')
        and h.created_at < now() - interval '24 hours');
$$;

revoke execute on function find_stock(uuid, text, integer) from public, anon, authenticated;
revoke execute on function known_medicine_names(text[]) from public, anon, authenticated;
revoke execute on function debit_credit(uuid, text, text, text) from public, anon, authenticated;
revoke execute on function comms_purge() from public, anon, authenticated;
grant execute on function find_stock(uuid, text, integer) to service_role;
grant execute on function known_medicine_names(text[]) to service_role;
grant execute on function debit_credit(uuid, text, text, text) to service_role;
grant execute on function comms_purge() to service_role;

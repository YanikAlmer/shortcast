-- Swiss rules assistant (transition plan 5.2; Linear ARC-62): official Swiss documents, cut into chunks, with
-- an embedding and a full-text index per chunk. Read by rag/ (Python) and later by the app's question box.
--
-- New ch_ tables only. Nothing that exists is altered, dropped or written: the Finnish app reads the same
-- Supabase project (decided 6 Dec 2026, ARC-55), and the migration 0007 trigger is not touched.
--
-- Safe to rerun (migrate.py applies every file each time): the extension, tables and indexes use
-- "if not exists", and each policy is created only when it is missing. Nothing in this file drops anything.
--
-- Written by `python -m rag.build load` (it replaces the rows of these two tables in one transaction).

-- pgvector, in Supabase's schema for extensions (already on the search path of every role).
create extension if not exists vector with schema extensions;

-- One row per document and language, copied from rag/corpus.csv.
create table if not exists ch_rag_document (
  id         text primary key,                 -- '<family>.<lang>', e.g. 'kvg.de'
  family     text not null,                    -- the same document across languages, e.g. 'kvg'
  lang       text not null check (lang in ('de', 'fr', 'it')),
  kind       text not null check (kind in ('fedlex_html', 'page_html', 'pdf')),
  title      text not null,
  publisher  text not null,                    -- Fedlex, BAG, BWL
  url        text not null,                    -- where the raw copy was downloaded
  doc_date   date,                             -- the document's own date (consolidation, issue or publication)
  fetched    date not null,
  sha256     text not null,                    -- of the raw copy the chunks were cut from
  terms      text not null,                    -- key into rag/README.md, "Sources and terms"
  loaded_at  timestamptz not null default now()
);

-- One row per chunk. `context` is the line that places the text ("KVG ... > Art. 52a Substitutionsrecht");
-- it is embedded and indexed together with `text`. `ref` is the same place in every language.
create table if not exists ch_rag_chunk (
  id              text primary key,            -- '<doc id>:<section key>#<part>', e.g. 'kvg.de:art_52_a#0'
  doc_id          text not null references ch_rag_document (id) on delete cascade,
  ref             text not null,               -- '<family>:<section key>', e.g. 'kvg:art_52_a'
  lang            text not null check (lang in ('de', 'fr', 'it')),
  section_key     text not null,
  part            integer not null check (part >= 0),
  label           text not null default '',    -- 'Art. 52a', 'Ziff. 3.2'
  heading         text not null default '',
  path            jsonb not null default '[]', -- the headings above it, outermost first
  context         text not null default '',
  text            text not null,
  tsv             tsvector not null,           -- context (weight A) and text (weight B), in the chunk's language
  embedding       vector(384) not null,        -- intfloat/multilingual-e5-small, L2-normalised
  embedding_model text not null
);
create index if not exists ch_rag_chunk_doc on ch_rag_chunk (doc_id);
create index if not exists ch_rag_chunk_ref on ch_rag_chunk (ref);
create index if not exists ch_rag_chunk_tsv on ch_rag_chunk using gin (tsv);
create index if not exists ch_rag_chunk_embedding on ch_rag_chunk using hnsw (embedding vector_cosine_ops);

-- Row-level security. The pipeline and the app's server read through their own connection; these policies
-- cover the Supabase API keys. The texts are public official documents: signed-in users may read them,
-- nobody writes through the API.
alter table ch_rag_document enable row level security;
alter table ch_rag_chunk    enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = current_schema() and tablename = 'ch_rag_document' and policyname = 'read_signed_in') then
    create policy read_signed_in on ch_rag_document for select to authenticated using (true);
  end if;
  if not exists (select 1 from pg_policies where schemaname = current_schema() and tablename = 'ch_rag_chunk' and policyname = 'read_signed_in') then
    create policy read_signed_in on ch_rag_chunk for select to authenticated using (true);
  end if;
end $$;

grant select on ch_rag_document, ch_rag_chunk to authenticated;
grant all on ch_rag_document, ch_rag_chunk to service_role;

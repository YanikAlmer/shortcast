-- One row per pack that has a VNR, with everything the app and the models need. Refreshed after each Fimea load.
drop materialized view if exists pack_index cascade;
create materialized view pack_index as
with subs as (
  select composition_id, array_agg(distinct substance_id order by substance_id) as substance_ids,
         string_agg(distinct s.name_en, ' + ') as substance_names
  from composition_ingredient ci join substance s on s.id = ci.substance_id
  group by composition_id
)
select pk.vnr, pk.product_id, pk.pack_no, pr.name, pr.strength, pr.form, pr.route, pk.size_text, pk.rx_status,
       pr.atc, pr.atc_name, pr.substitution_group, coalesce(su.substance_ids, '{}') as substance_ids, su.substance_names,
       pr.narcotic, pr.pkv, pr.special_permit, pr.human, pr.eu_critical, pr.mandatory_reserve, pr.parallel_import,
       pr.mah, pr.eu_number, pr.biological, pk.on_market, pk.market_start, pk.market_end,
       sc.active as shortage_active, sc.start_date as shortage_start, sc.end_date as shortage_end,
       sc.notified_date as shortage_notified
from pack pk
join product pr on pr.id = pk.product_id
left join subs su on su.composition_id = pk.composition_id
left join shortage_current sc on sc.vnr = pk.vnr
where pk.vnr is not null;

create unique index pack_index_vnr on pack_index (vnr);
create index pack_index_subs on pack_index using gin (substance_ids);
create index pack_index_group on pack_index (substitution_group);
create index pack_index_name_trgm on pack_index using gin (name gin_trgm_ops);
revoke all on pack_index from anon;
grant select on pack_index to authenticated;

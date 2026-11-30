-- tests/markets/fixture_load.sql
-- Loads the copy of the live studio data (business data only, no customer rows)
-- into the throwaway database built by schema_pre.sql. Run by
-- tests/markets_db_check.sh with -v fixture=<dir>. The directory holds:
--   partners_pub.json    partners rows the public (publishable) key can read
--   partners_hidden.json the suspended/archived rows (read with SELECT on the
--                        live DB; description reduced to the search words that
--                        dispatch_candidates matches on)
--   services_pub.json    partner_services rows
--   rd_groups.tsv        request_dispatch history per studio, grouped and
--                        stripped of text: prefix, sent, replied, minutes to
--                        reply, outcome, offer flag, count. Every live row was
--                        older than 30 hours when read, so the 12/24 hour
--                        windows are empty here as they were live.
--   booking_email.txt    partner id prefixes whose booking_email is a valid
--                        address (the column is not readable with the public key)
--   confirmed.tsv        confirmed requests per studio: prefix, count, seconds
--                        until the start when it was inside the next 48 hours
\set ON_ERROR_STOP 1
set client_min_messages = warning;
set session_replication_role = replica;  -- no triggers while loading

\set pj `cat :'fixture'/partners_pub.json`
\set hj `cat :'fixture'/partners_hidden.json`
\set sj `cat :'fixture'/services_pub.json`
\set rd `cat :'fixture'/rd_groups.tsv`
\set be `cat :'fixture'/booking_email.txt`
\set cf `cat :'fixture'/confirmed.tsv`

insert into public.partners (id, business_name, neighbourhood, city, country, timezone, currency, preferred_language,
  whatsapp, phone, google_rating, google_reviews, venue_type, match_boost, outreach_status, status, description,
  latitude, longitude, opted_out_at, slug, email, mc_discount_pct, booking_mode, address)
select r.id, r.business_name, r.neighbourhood, r.city, r.country, r.timezone, r.currency, r.preferred_language,
  r.whatsapp, r.phone, r.google_rating, r.google_reviews, r.venue_type, r.match_boost, r.outreach_status, r.status, r.description,
  r.latitude, r.longitude, r.opted_out_at, r.slug, r.email, r.mc_discount_pct, r.booking_mode, r.address
from (select * from json_populate_recordset(null::public.partners, :'pj')
      union all
      select * from json_populate_recordset(null::public.partners, :'hj')) r;

update public.partners p set booking_email = 'bookings@studio-fixture.es'
 where left(p.id::text, 8) in (select btrim(x) from regexp_split_to_table(:'be', E'\n') x where btrim(x) <> '');

insert into public.partner_services (id, partner_id, name, type, name_en, duration, price, is_active)
select r.id, r.partner_id, r.name, r.type, r.name_en, r.duration, r.price, r.is_active
from json_populate_recordset(null::public.partner_services, :'sj') r;

create temp table rdg as
select row_number() over () as g, f[1] as pfx, f[2]::int as sent, f[3]::int as replied,
       nullif(f[4], '\N')::numeric as dm, f[5] as outcome, f[6]::int as o, f[7]::int as n
from (select string_to_array(l, E'\t') f from regexp_split_to_table(:'rd', E'\n') l where btrim(l) <> '') s;

create temp table rdx as
select g, pfx, sent, replied, dm, outcome, o, row_number() over (order by g, k) as k
from rdg, generate_series(1, n) k;

insert into public.whatsapp_requests (id, studio_name, stage, created_at)
select 900000 + k, 'fixture', 'expired', now() - interval '12 days' from rdx;

insert into public.request_dispatch (request_id, partner_id, phone, sent_at, replied_at, outcome, offered_time)
select 900000 + x.k, p.id, '0',
       case when x.sent = 1 then now() - interval '10 days' end,
       case when x.replied = 1 and x.sent = 1 and x.dm is not null then now() - interval '10 days' + x.dm * interval '1 minute'
            when x.replied = 1 then now() - interval '9 days' end,
       x.outcome, case when x.o = 1 then 'fixture' end
from rdx x join public.partners p on left(p.id::text, 8) = x.pfx;

insert into public.whatsapp_requests (id, partner_id, studio_name, stage, confirmed_start, created_at)
select 950000 + row_number() over (), p.id, 'fixture', 'confirmed',
       case when nullif(f[3], '') is not null then now() + f[3]::int * interval '1 second' else now() - interval '30 days' end,
       now() - interval '40 days'
from (select string_to_array(l, E'\t') f from regexp_split_to_table(:'cf', E'\n') l where btrim(l) <> '') s
join public.partners p on left(p.id::text, 8) = s.f[1], generate_series(1, s.f[2]::int);

set session_replication_role = origin;

do $$
declare v_missing int;
begin
  select count(*) into v_missing from rdx x where not exists (select 1 from public.partners p where left(p.id::text, 8) = x.pfx);
  if v_missing > 0 then raise exception 'fixture: % request_dispatch rows have no partner', v_missing; end if;
  if (select count(*) from public.partners) <> (select count(distinct left(id::text, 8)) from public.partners) then
    raise exception 'fixture: partner id prefixes are not unique';
  end if;
end $$;

select 'fixture loaded: partners=' || (select count(*) from public.partners)
    || ' services=' || (select count(*) from public.partner_services)
    || ' request_dispatch=' || (select count(*) from public.request_dispatch)
    || ' confirmed=' || (select count(*) from public.whatsapp_requests where stage = 'confirmed') as fixture;

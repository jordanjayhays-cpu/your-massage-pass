-- tests/markets/capture_pre.sql
-- Runs BEFORE migration 20261201_markets.sql on the throwaway database: adds
-- synthetic rows the regression needs (no real customer data), then saves the
-- 30 Nov functions' answers into schema t so checks_post.sql can compare the
-- new functions with them row by row.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

create schema t;
create table t.results (id serial primary key, phase text, name text, ok boolean, detail text);

-- Inputs -------------------------------------------------------------------------
create table t.areas as
select row_number() over (order by a nulls first) as o, a from (
  select distinct a from (
    select neighbourhood as a from public.partners
    union select city from public.partners
    union select unnest(array[null, '', 'anywhere', 'Madrid', 'madrid', 'Makati', 'Manila', 'Metro Manila', 'BGC', 'Sol',
      'Chueca', 'Lavapiés', 'Argüelles', 'Moncloa', 'Getafe', 'Pozuelo', 'Centro / Sol', 'surprise me', 'any', 'no importa',
      'Malasana', 'chamberi', 'Atocha', 'Gran Via'])) s) d;

create table t.wants as
select row_number() over (order by w nulls first) as o, w from (
  select distinct w from unnest(array[null, '', 'thai', 'deep tissue', 'relax', 'couples massage', 'sports massage', 'hot stone',
    'shiatsu', 'balinese', 'reflexology', 'lymphatic drainage', 'swedish', 'pregnancy massage', 'aromatherapy', 'masaje relajante']) w) d;

create table t.grid as
select row_number() over (order by la, lo) as o, la::float8 as lat, lo::float8 as lng
from generate_series(0, 50) i, generate_series(0, 70) j,
     lateral (select 40.30 + i * 0.005 as la, -3.90 + j * 0.005 as lo) x
union all select 100001, 14.5547, 121.0244
union all select 100002, 14.55, 121.02;

-- Synthetic released times for released_offers (studios with email and number).
insert into public.released_slots (partner_id, start_at, end_at, seat, service, price_eur, status, expires_at, held_until, is_test)
select p.id,
       date_trunc('hour', now()) + interval '1 day' + (k || ' hours')::interval,
       date_trunc('hour', now()) + interval '1 day' + (k || ' hours')::interval + case when k % 4 = 3 then interval '90 minutes' else interval '60 minutes' end,
       1,
       case k % 5 when 0 then null when 1 then 'thai' when 2 then 'relax' when 3 then 'deep' else 'pareja' end,
       case when k % 3 = 0 then null else 40 + k end,
       case when k % 7 = 6 then 'held' else 'released' end,
       now() + interval '3 days',
       case when k % 7 = 6 then now() - interval '1 hour' end,
       (k % 11 = 10)
from (select p.id, row_number() over (order by p.id) as rn
        from public.partners p
       where coalesce(p.booking_email, p.email, '') like '%_@_%.%'
         and public.mc_wa_number(coalesce(p.whatsapp, p.phone)) is not null) p
cross join generate_series(0, 3) k0
cross join lateral (select (p.rn * 4 + k0)::int as k) kk
where p.rn <= 24;

create table t.params as select date_trunc('hour', now()) + interval '20 hours' as p_from, date_trunc('hour', now()) + interval '5 days' as p_to;

-- Synthetic Madrid bookings for the ledger and the invoice run (fake people).
set session_replication_role = replica;
insert into public.bookings (client_name, client_email, client_phone, spa_name, massage_type, booking_date, booking_time, status,
  booking_ref, partner_id, start_at, price, completed_at, no_show_at, is_test)
select 'Cliente ' || k, case when k % 5 = 4 then null else 'cliente' || (k % 6) || '@correo-fixture.es' end,
       case when k % 5 = 4 then '6' || lpad((10000000 + k)::text, 8, '0') end,
       p.business_name, 'Relax 60', to_char(d, 'YYYY-MM-DD'), '18:00',
       case when k % 9 = 8 then 'cancelled' else 'confirmed' end,
       'fixture-' || k, p.id, d + time '17:00', 50 + k,
       case when k % 4 <> 3 then d + time '18:30' end,
       case when k % 13 = 12 then d + time '19:00' end,
       false
from (select p.id, p.business_name, row_number() over (order by p.id) as rn
        from public.partners p where public.mc_wa_number(coalesce(p.whatsapp, p.phone)) is not null) p
cross join generate_series(1, 3) j
cross join lateral (select (p.rn * 3 + j)::int as k, (date '2026-12-20' + ((p.rn * 7 + j * 5) % 40)::int)::timestamptz as d) x
where p.rn <= 8;
set session_replication_role = origin;
-- Two Madrid bookings inside the reminder windows (24 h and 3 h from now).
set session_replication_role = replica;
insert into public.bookings (client_name, client_email, spa_name, booking_date, booking_time, status, booking_ref, partner_id, created_at)
select 'Recordatorio ' || x.k, 'recordatorio' || x.k || '@correo-fixture.es', 'x',
       to_char((now() + x.ahead) at time zone 'Europe/Madrid', 'YYYY-MM-DD'), to_char((now() + x.ahead) at time zone 'Europe/Madrid', 'HH24:MI'),
       'confirmed', 'reminder-' || x.k, (select id from public.partners where status = 'active' order by id limit 1), now() - interval '1 day'
from (values (1, interval '24 hours'), (2, interval '3 hours')) x(k, ahead);
set session_replication_role = origin;
create table t.reminders_pre as select r.booking_id, r.kind from public.bookings_needing_reminders() r;
create table t.bookings_before as select id, invoice_id, commission from public.bookings;

-- Answers of the 30 Nov functions ----------------------------------------------------
create table t.dc as
select a.o as ao, w.o as wo, r.ordinality as ord,
       (r.id, r.business_name, r.area, r.wa, r.km, r.fit, r.rank, r.widened, r.score, r.registered)::text as row_txt
from t.areas a cross join t.wants w
cross join lateral public.dispatch_candidates(a.a, w.w, 12) with ordinality r;

create table t.dc5 as
select a.o as ao, r.ordinality as ord, r::text as row_txt
from t.areas a cross join lateral public.dispatch_candidates(a.a) with ordinality r;

create table t.ms as
select a.o as ao, w.o as wo, r.ordinality as ord,
       (r.id, r.business_name, r.slug, r.area, r.google_rating, r.google_reviews, r.venue_type, r.wa, r.registered, r.discount_pct)::text as row_txt,
       (r.svc, r.duration, r.price)::text as svc_txt
from t.areas a cross join t.wants w
cross join lateral public.match_studios(a.a, w.w, null, 12) with ordinality r;

create table t.ms_ex as
select a.o as ao, r.ordinality as ord, (r.id, r.area, r.wa, r.registered)::text as row_txt
from t.areas a cross join lateral public.match_studios(a.a, null, (select id from public.partners where status = 'active' order by id limit 1), 3) with ordinality r;

create table t.os as
select a.o as ao, w.o as wo, r.ordinality as ord,
       (r.id, r.business_name, r.slug, r.area, r.registered, r.score, r.km)::text as row_txt
from t.areas a cross join t.wants w
cross join lateral public.offer_studios(a.a, w.w, 5) with ordinality r;

create table t.cc as
select l.lim, r.ordinality as ord, r::text as row_txt
from (values (1), (5), (10)) l(lim) cross join lateral public.cheapest_candidates(l.lim) with ordinality r;

create table t.na as select g.o, public.nearest_area(g.lat, g.lng) as v from t.grid g;

create table t.ac as select a.o, (select r::text from public.mc_area_centre(a.a) r) as v from t.areas a;

create table t.ro as
select a.o as ao, w.o as wo, m.minutes, r.ordinality as ord, r::text as row_txt
from t.areas a cross join t.wants w cross join (values (60), (90)) m(minutes) cross join t.params pr
cross join lateral public.released_offers(pr.p_from, pr.p_to, a.a, w.w, false, m.minutes, null, 6) with ordinality r;

-- mc_wa_number: every live studio number, and 30000 made-up strings.
create table t.wa_partners as
select p.id, public.mc_wa_number(p.whatsapp) as w1, public.mc_wa_number(p.phone) as w2,
       public.mc_wa_number(coalesce(p.whatsapp, p.phone)) as w3,
       nullif(btrim(coalesce(p.whatsapp, p.phone, '')), '') is not null as has_number
from public.partners p;

select setseed(0.4242);
create table t.wa_strings as
select k, s, public.mc_wa_number(s) as w
from (
  select k,
         case when k % 97 = 0 then null
              when k % 89 = 0 then ''
              else (array['', '+', '00', '+34 ', '0034', '34', '+63 ', '63', '0', '(', ' '])[1 + (random() * 10)::int]
                   || (array['6', '7', '8', '9', '1', '0', '2'])[1 + (random() * 6)::int]
                   || (select string_agg((array['0','1','2','3','4','5','6','7','8','9',' ','-','.','(',')','/'])[1 + (random() * 15)::int], '')
                         from generate_series(1, (random() * 13)::int + k * 0))
         end as s
  from generate_series(1, 30000) k) x
union all
-- Phone-shaped strings, most of them valid Spanish mobiles, written the ways
-- people write them.
select 30000 + k, s, public.mc_wa_number(s)
from (
  select k, (array['', '+34 ', '0034 ', '34', '(+34) ', '+34-', '0'])[1 + (k % 7)]
            || (array['6', '7', '9', '8', '5'])[1 + ((k / 7) % 5)]
            || (select string_agg(substr('0123456789', 1 + (random() * 9)::int, 1)
                                  || case when random() < 0.25 then (array[' ', '-', '.'])[1 + (random() * 2)::int] else '' end, '')
                  from generate_series(1, 8 + (k % 3) - 1 + k * 0)) as s
  from generate_series(1, 6000) k) y;

-- mc_parse_when: days x times x reference instants (both Madrid offsets,
-- around midnights and the two DST changes).
create table t.pw_days as select row_number() over () as o, d from unnest(array[
  'today', 'hoy', 'Today', 'tomorrow', 'mañana', 'manana', 'monday', 'lunes', 'fri', 'Friday 5', 'sábado', 'next week tuesday',
  '2026-12-03', '3 dec', 'dec 3', '3 de diciembre', '12/12', '31/02', 'evening (18-21)', 'flexible', '', null,
  'sunday 30', 'wed 2', 'Thursday', 'domingo', '1 jan', 'feb 29']) d;
create table t.pw_times as select row_number() over () as o, t from unnest(array[
  '18:00', '6pm', '10am', '12am', '12pm', '9.30', '21h', '7:45 pm', 'evening (18-21)', '', null, '25:00', '18', '00:30']) t;
create table t.pw_refs as select row_number() over (order by r) as o, r from (
  select generate_series(timestamptz '2026-03-27 00:00+00', timestamptz '2026-03-30 23:00+00', interval '5 hours') as r
  union all select generate_series(timestamptz '2026-10-23 00:00+00', timestamptz '2026-10-26 23:00+00', interval '5 hours')
  union all select generate_series(timestamptz '2026-11-29 20:00+00', timestamptz '2026-12-01 20:00+00', interval '110 minutes')
  union all select timestamptz '2026-12-31 22:59+00'
  union all select timestamptz '2026-12-31 23:01+00'
  union all select timestamptz '2027-02-28 23:30+00'
  union all select timestamptz '2026-07-01 22:30+00') x;
create table t.pw as
select d.o as do_, tt.o as to_, r.o as ro, public.mc_parse_when(d.d, tt.t, r.r) as v
from t.pw_days d cross join t.pw_times tt cross join t.pw_refs r;

-- mc_set_confirmed_start on a Madrid row with a fixed date.
insert into public.whatsapp_requests (id, studio_name, stage, day1, time1, contact_email, created_at)
values (990001, 'fixture', 'confirmed', '2026-12-03', '18:00', 'cliente@correo-fixture.es', now());
create table t.confirmed_pre as select confirmed_start from public.whatsapp_requests where id = 990001;

-- HTTP trigger calls for a Madrid insert, as anon (the homepage form).
delete from supabase_functions.calls;
set role anon;
insert into public.whatsapp_requests (studio_name, first_name, day1, time1, contact_email, message_text)
values ('fixture', 'Ana', 'tomorrow', '18:00', 'ana@correo-fixture.es', 'pre');
reset role;
create table t.calls_pre as select tbl, url from supabase_functions.calls;
delete from supabase_functions.calls;

-- What anon gets from match_studios (src/pages/MatchFlow.tsx).
grant usage on schema t to anon;
grant select on t.areas to anon;
set role anon;
create temp table anon_ms as
select a.o as ao, r.ordinality as ord, (r.id, r.area, r.wa, r.svc, r.price, r.registered)::text as row_txt
from (select o, a from t.areas where o % 3 = 0) a cross join lateral public.match_studios(a.a, 'thai', null, 12) with ordinality r;
reset role;
create table t.anon_ms as select * from anon_ms;

-- CHECK constraints: which candidate rows pass today.
create function t.try_optin(p_source text, p_channel text, p_email text, p_phone text, p_user uuid, p_action text)
returns boolean language plpgsql as $$
begin
  begin
    insert into public.marketing_optins (source, channel, email, phone, user_id, action, wording)
    values (p_source, p_channel, p_email, p_phone, p_user, p_action, 'Notice text');
    raise exception 'mc_undo';
  exception when others then
    return sqlerrm = 'mc_undo';
  end;
end $$;

create function t.try_request(p_email text, p_text text, p_first text, p_day text)
returns boolean language plpgsql as $$
begin
  perform set_config('session_replication_role', 'replica', true);
  begin
    insert into public.whatsapp_requests (studio_name, contact_email, message_text, first_name, day1)
    values ('fixture', p_email, p_text, p_first, p_day);
    raise exception 'mc_undo';
  exception when others then
    perform set_config('session_replication_role', 'origin', true);
    return sqlerrm = 'mc_undo';
  end;
end $$;

create function t.try_dispatch(p_via text) returns boolean language plpgsql as $$
begin
  begin
    insert into public.request_dispatch (request_id, partner_id, phone, customer_offer_via)
    values (990001, (select id from public.partners order by id limit 1), '0', p_via);
    raise exception 'mc_undo';
  exception when others then
    return sqlerrm = 'mc_undo';
  end;
end $$;

create table t.optin_cases as
select row_number() over () as k, s.source, c.channel, w.email, w.phone, w.uid, a.action
from unnest(array['go_page', 'studio_booking', 'studio_request', 'payment', 'review_page', 'profile', 'bot', 'quiz', 'unsubscribe', 'messenger', 'whatsapp', 'x']) s(source)
cross join unnest(array['email+whatsapp', 'email', 'email+messenger', 'whatsapp']) c(channel)
cross join (values ('ana@correo-fixture.es', null::text, null::uuid), (null, '34612345678', null), (null, null, '00000000-0000-0000-0000-000000000001'::uuid),
                   (null, null, null), ('Ana@Correo.es', null, null), ('', '', null), (null, '+34 612', null)) w(email, phone, uid)
cross join unnest(array['yes', 'withdraw', 'maybe']) a(action);
alter table t.optin_cases add column ok_pre boolean;
update t.optin_cases set ok_pre = t.try_optin(source, channel, email, phone, uid, action);

create table t.request_cases as
select row_number() over () as k, e.email, m.txt, f.first_name, d.day1
from (values ('ana@correo-fixture.es'), (null)) e(email)
cross join (values (null::text), ('Origen: whatsapp-bot'), ('Origen: concierge sin email (Jordan)'), ('x'), ('Origen: messenger'), ('Origen: web')) m(txt)
cross join (values ('Ana'), (null)) f(first_name)
cross join (values ('today'), (null)) d(day1);
alter table t.request_cases add column ok_pre boolean;
update t.request_cases set ok_pre = t.try_request(email, txt, first_name, day1);

create table t.dispatch_cases as select v, t.try_dispatch(v) as ok_pre
from unnest(array[null, 'whatsapp', 'email', 'email_pending', 'messenger', 'sms', '']) v;

-- Ledger and the invoice run (January 2027, after fees_from).
create table t.ledger_pre as select l.booking_id, l::text as row_txt from public.mc_booking_ledger l;
select public.generate_monthly_invoices(date '2027-01-01');
create table t.invoices_pre as
select number, partner_id, period_start, period_end, lines, subtotal, vat_rate, vat, total, issued_on, due_on from public.studio_invoices;
create table t.bookings_invoiced_pre as select id, invoice_id is not null as invoiced, commission from public.bookings;
delete from public.studio_invoices;
update public.bookings b set invoice_id = x.invoice_id, commission = x.commission from t.bookings_before x where x.id = b.id;

-- Marketing status with a few real-looking answers (fake contacts).
insert into public.marketing_optins (source, channel, email, phone, action, wording, created_at) values
  ('go_page', 'email+whatsapp', 'ana@correo-fixture.es', null, 'yes', 'Notice text', now() - interval '3 days'),
  ('bot', 'email+whatsapp', null, '34612345678', 'no', 'Notice text', now() - interval '2 days'),
  ('unsubscribe', 'email+whatsapp', 'ana@correo-fixture.es', null, 'withdraw', 'Notice text', now() - interval '1 day');
create table t.mstatus_pre as select m::text as row_txt from public.marketing_status m;

-- Definitions the rollback must give back exactly.
create table t.defs_pre as
select 'function' as kind, p.oid::regprocedure::text as name, md5(p.prosrc) as h,
       (select string_agg(coalesce(g.rolname, 'PUBLIC') || ':' || e.privilege_type, ',' order by coalesce(g.rolname, 'PUBLIC'))
          from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) e left join pg_roles g on g.oid = e.grantee) as acl
from pg_proc p where p.pronamespace = 'public'::regnamespace
  and p.proname in ('dispatch_candidates', 'match_studios', 'offer_studios', 'released_offers', 'cheapest_candidates', 'mc_area_centre',
                    'nearest_area', 'mc_wa_number', 'mc_parse_when', 'mc_set_confirmed_start', 'generate_monthly_invoices', 'bookings_needing_reminders')
union all
select 'view', c.relname, md5(pg_get_viewdef(c.oid, true)), array_to_string(c.reloptions, ',') || ' ' || coalesce(c.relacl::text, '')
from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname in ('mc_booking_ledger', 'marketing_status')
union all
select 'constraint', c.conname, md5(pg_get_constraintdef(c.oid)), c.convalidated::text
from pg_constraint c where c.connamespace = 'public'::regnamespace
  and c.conrelid in ('public.marketing_optins'::regclass, 'public.whatsapp_requests'::regclass, 'public.request_dispatch'::regclass, 'public.partners'::regclass, 'public.bookings'::regclass)
union all
select 'trigger', c.relname || '.' || t.tgname, md5(pg_get_triggerdef(t.oid)), t.tgenabled::text
from pg_trigger t join pg_class c on c.oid = t.tgrelid
where c.relnamespace = 'public'::regnamespace and not t.tgisinternal
union all
select 'column', table_name || '.' || column_name, md5(coalesce(column_default, '') || data_type || is_nullable), ''
from information_schema.columns where table_schema = 'public'
  and table_name in ('partners', 'whatsapp_requests', 'marketing_optins', 'bookings', 'request_dispatch')
union all
select 'policy', c.relname || '.' || p.polname,
       md5(coalesce(pg_get_expr(p.polqual, p.polrelid), '') || '|' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')),
       p.polcmd::text || ' ' || p.polpermissive::text || ' ' || (select string_agg(rolname, ',' order by rolname) from pg_roles where oid = any(p.polroles))
from pg_policy p join pg_class c on c.oid = p.polrelid
where c.relnamespace = 'public'::regnamespace and c.relname in ('partners', 'whatsapp_requests', 'marketing_optins', 'bookings', 'request_dispatch', 'partner_services');

select 'captured: dc=' || (select count(*) from t.dc) || ' ms=' || (select count(*) from t.ms) || ' os=' || (select count(*) from t.os)
    || ' ro=' || (select count(*) from t.ro) || ' na=' || (select count(*) from t.na) || ' pw=' || (select count(*) from t.pw)
    || ' wa_strings=' || (select count(*) from t.wa_strings) || ' (' || (select count(*) from t.wa_strings where w is not null) || ' valid)' || ' optin_cases=' || (select count(*) from t.optin_cases)
    || ' reminders=' || (select count(*) from t.reminders_pre) || ' ledger=' || (select count(*) from t.ledger_pre) || ' invoices=' || (select count(*) from t.invoices_pre) as captured;

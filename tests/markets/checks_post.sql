-- tests/markets/checks_post.sql
-- Runs AFTER migration 20261201_markets.sql. Every check writes one row into
-- t.results (ok true/false). Madrid answers are compared with the 30 Nov
-- functions' answers saved by capture_pre.sql, with Manila studios present.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

create function t.ok(p_name text, p_ok boolean, p_detail text default '') returns void language sql as $$
  insert into t.results (phase, name, ok, detail) values ('post', p_name, coalesce(p_ok, false), p_detail);
$$;
-- Rows in a but not b, plus rows in b but not a (bags).
create function t.bagdiff(a text, b text) returns bigint language plpgsql as $$
declare n bigint;
begin
  execute format('select count(*) from ((select * from (%s) x except all select * from (%s) y) union all (select * from (%s) y2 except all select * from (%s) x2)) z', a, b, b, a) into n;
  return n;
end $$;

-- A. Nothing fired while migrating ---------------------------------------------------
select t.ok('A1 migration fired no trigger (no UPDATE on partners/whatsapp_requests, no HTTP call)',
  (select count(*) from supabase_functions.calls) = 0, (select count(*) from supabase_functions.calls)::text || ' calls');

-- B. markets -------------------------------------------------------------------------
select t.ok('B1 markets.mad holds the Madrid values',
  exists (select 1 from public.markets where code = 'mad' and name = 'Madrid' and tz = 'Europe/Madrid' and currency = 'EUR'
          and country_code = '34' and studio_lang = 'es' and customer_lang = 'en' and send_open_h = 9 and send_close_h = 21
          and book_open_h = 10 and book_close_h = 21 and sameday_cutoff_h = 12 and centre_lat = 40.4168 and centre_lng = -3.7038
          and fee_amount = 5 and fee_currency = 'EUR' and fee_tax_rate = 21 and fees_from = date '2027-01-01' and enabled
          and privacy_url = 'https://book.massageclub.io/privacy' and jsonb_array_length(areas) = 6 and price_text like 'A 60 min relaxing massage is usually 50 to 85 EUR%'));
select t.ok('B2 markets.mnl holds the Manila defaults (fee 0, 09-21, disabled)',
  exists (select 1 from public.markets where code = 'mnl' and name = 'Manila' and tz = 'Asia/Manila' and currency = 'PHP'
          and country_code = '63' and studio_lang = 'en' and send_open_h = 9 and send_close_h = 21
          and centre_lat = 14.5547 and centre_lng = 121.0244 and fee_amount = 0 and fee_tax_rate = 0 and fees_from is null and not enabled
          and privacy_url is null and price_text is null));
select t.ok('B3 markets has exactly mad and mnl', (select array_agg(code order by code) from public.markets) = array['mad', 'mnl']);
select t.ok('B4 markets: RLS on, anon/authenticated cannot read, service_role can',
  (select relrowsecurity from pg_class where oid = 'public.markets'::regclass)
  and not has_table_privilege('anon', 'public.markets', 'select') and not has_table_privilege('authenticated', 'public.markets', 'select')
  and not has_table_privilege('anon', 'public.markets', 'insert') and has_table_privilege('service_role', 'public.markets', 'select'));
select t.ok('B5 rollback store is not readable by anon/authenticated',
  not has_table_privilege('anon', 'public.markets_rollback_20261201', 'select')
  and not has_table_privilege('authenticated', 'public.markets_rollback_20261201', 'select')
  and (select count(*) from public.markets_rollback_20261201) = 21,
  (select count(*) from public.markets_rollback_20261201)::text || ' saved definitions');
create function t.try_market(p_code text, p_tz text, p_cur text, p_priv text) returns boolean language plpgsql as $$
begin
  begin
    insert into public.markets (code, name, tz, currency, country_code, studio_lang, customer_lang, send_open_h, send_close_h,
                                book_open_h, book_close_h, sameday_cutoff_h, centre_lat, centre_lng, fee_currency, privacy_url)
    values (p_code, 'Check', p_tz, p_cur, '1', 'en', 'en', 9, 21, 10, 21, 12, 0, 0, 'EUR', p_priv);
    raise exception 'mc_undo';
  exception when others then
    return sqlerrm = 'mc_undo';
  end;
end $$;
select t.ok('B6 the markets checks refuse a bad time zone, currency or non-massageclub privacy link',
  (select bool_and(not ok) from (
     select t.try_market('xxx', 'Mars/Olympus', 'EUR', null) as ok
     union all select t.try_market('xxx', 'UTC', 'euro', null)
     union all select t.try_market('xxx', 'UTC', 'EUR', 'https://claude.ai/x')
     union all select t.try_market('XXX', 'UTC', 'EUR', null)) s)
  and t.try_market('xxx', 'UTC', 'EUR', 'https://book.massageclub.io/privacy#manila'));
set role anon;
create temp table anon_market as select * from public.mc_market('mad');
reset role;
select t.ok('B7 anon can read its city through mc_market (no fee fields)',
  (select count(*) from anon_market where code = 'mad' and tz = 'Europe/Madrid' and country_code = '34') = 1
  and not exists (select 1 from information_schema.routines r join information_schema.parameters p using (specific_name)
                   where r.routine_name = 'mc_market' and p.parameter_name like 'fee%'));
-- Review (30 Nov): the Manila row is not readable with the public key before launch.
create temp table anon_mnl (who text, n bigint);
grant all on anon_mnl to public;
set role anon;
insert into anon_mnl select 'anon', count(*) from public.mc_market('mnl');
reset role;
set role authenticated;
insert into anon_mnl select 'authenticated', count(*) from public.mc_market('mnl');
reset role;
set role service_role;
insert into anon_mnl select 'service_role', count(*) from public.mc_market('mnl');
reset role;
insert into anon_mnl select 'migration/cron (no role)', count(*) from public.mc_market('mnl');
select t.ok('B8 mc_market(''mnl'') while Manila is off: nothing for anon or authenticated, the row for service_role and cron',
  (select string_agg(who || '=' || n, ', ' order by who) from anon_mnl) = 'anon=0, authenticated=0, migration/cron (no role)=1, service_role=1',
  (select string_agg(who || '=' || n, ', ' order by who) from anon_mnl));
update public.markets set enabled = true where code = 'mnl';
create temp table anon_mnl_on (n bigint);
grant all on anon_mnl_on to public;
set role anon;
insert into anon_mnl_on select count(*) from public.mc_market('mnl');
reset role;
update public.markets set enabled = false where code = 'mnl';
select t.ok('B9 once Manila is on, anon reads it too (match_studios from the website will need it)', (select n from anon_mnl_on) = 1);

-- C. Functions: one signature each, the new parameter last, grants copied ------------------
select t.ok('C1 exactly one signature for each of the nine functions',
  (select count(*) = 9 and count(distinct proname) = 9 from pg_proc where pronamespace = 'public'::regnamespace
     and proname in ('dispatch_candidates', 'match_studios', 'offer_studios', 'released_offers', 'cheapest_candidates',
                     'mc_area_centre', 'nearest_area', 'mc_wa_number', 'mc_parse_when')));
select t.ok('C2 the new parameter is last with a Madrid default: ' || x.sig,
  pg_get_function_arguments(to_regprocedure(x.sig)) like '%' || x.tail, pg_get_function_arguments(to_regprocedure(x.sig)))
from (values
  ('public.dispatch_candidates(text,text,integer,text)', 'p_market text DEFAULT ''mad''::text'),
  ('public.match_studios(text,text,uuid,integer,text)', 'p_market text DEFAULT ''mad''::text'),
  ('public.offer_studios(text,text,integer,text)', 'p_market text DEFAULT ''mad''::text'),
  ('public.released_offers(timestamp with time zone,timestamp with time zone,text,text,boolean,integer,uuid[],integer,text)', 'p_market text DEFAULT ''mad''::text'),
  ('public.cheapest_candidates(integer,text)', 'p_market text DEFAULT ''mad''::text'),
  ('public.mc_area_centre(text,text)', 'p_market text DEFAULT ''mad''::text'),
  ('public.nearest_area(double precision,double precision,text)', 'p_market text DEFAULT ''mad''::text'),
  ('public.mc_wa_number(text,text)', 'p_cc text DEFAULT ''34''::text'),
  ('public.mc_parse_when(text,text,timestamp with time zone,text)', 'p_tz text DEFAULT ''Europe/Madrid''::text')) as x(sig, tail);
select t.ok('C3 grants of ' || o.name || ' copied to the new signature',
  o.acl = (select string_agg(coalesce(g.rolname, 'PUBLIC') || ':' || e.privilege_type, ',' order by coalesce(g.rolname, 'PUBLIC'))
             from pg_proc p cross join aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) e left join pg_roles g on g.oid = e.grantee
            where p.pronamespace = 'public'::regnamespace and p.proname = split_part(o.name, '(', 1)),
  o.acl)
from t.defs_pre o where o.kind = 'function' and o.name not in ('mc_set_confirmed_start()', 'generate_monthly_invoices(date)', 'bookings_needing_reminders()');
select t.ok('C4 replaced-in-place functions keep their grants: ' || o.name,
  o.acl = (select string_agg(coalesce(g.rolname, 'PUBLIC') || ':' || e.privilege_type, ',' order by coalesce(g.rolname, 'PUBLIC'))
             from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) e left join pg_roles g on g.oid = e.grantee),
  o.acl)
from t.defs_pre o join pg_proc p on p.oid = to_regprocedure('public.' || o.name)
where o.kind = 'function' and o.name in ('mc_set_confirmed_start()', 'generate_monthly_invoices(date)', 'bookings_needing_reminders()');
select t.ok('C5 released_offers stays security definer with search_path=public, mc_wa_number stays immutable',
  (select prosecdef and proconfig = array['search_path=public'] from pg_proc where proname = 'released_offers')
  and (select provolatile = 'i' from pg_proc where proname = 'mc_wa_number'));

-- D. Columns, grants, untouched definitions ---------------------------------------------
select t.ok('D1 every existing row took the Madrid defaults',
  not exists (select 1 from public.partners where market <> 'mad')
  and not exists (select 1 from public.whatsapp_requests where market <> 'mad' or channel is not null or customer_psid is not null)
  and not exists (select 1 from public.marketing_optins where market <> 'mad' or psid is not null)
  and not exists (select 1 from public.bookings where market <> 'mad'));
select t.ok('D2 new columns: market NOT NULL default mad; channel nullable with no default (not recorded); psid columns nullable',
  (select count(*) from information_schema.columns where table_schema = 'public'
     and ((table_name in ('partners', 'whatsapp_requests', 'marketing_optins', 'bookings') and column_name = 'market' and column_default = '''mad''::text' and is_nullable = 'NO')
       or (table_name = 'whatsapp_requests' and column_name = 'channel' and column_default is null and is_nullable = 'YES')
       or (table_name = 'whatsapp_requests' and column_name = 'customer_psid' and is_nullable = 'YES')
       or (table_name = 'marketing_optins' and column_name = 'psid' and is_nullable = 'YES'))) = 7);
select t.ok('D3 market columns reference markets(code)',
  (select count(*) from pg_constraint where contype = 'f' and confrelid = 'public.markets'::regclass) = 4);
select t.ok('D4 anon and authenticated can read partners.market (column grant), not write it',
  has_column_privilege('anon', 'public.partners', 'market', 'select') and has_column_privilege('authenticated', 'public.partners', 'market', 'select')
  and not has_column_privilege('anon', 'public.partners', 'market', 'update') and not has_column_privilege('authenticated', 'public.partners', 'market', 'update'));
select t.ok('D5 every column that existed before is unchanged',
  t.bagdiff($$select name, h from t.defs_pre where kind = 'column'$$,
            $$select table_name || '.' || column_name, md5(coalesce(column_default, '') || data_type || is_nullable) from information_schema.columns
               where table_schema = 'public' and table_name in ('partners', 'whatsapp_requests', 'marketing_optins', 'bookings', 'request_dispatch')
                 and (table_name, column_name) not in (('partners', 'market'), ('whatsapp_requests', 'market'), ('whatsapp_requests', 'channel'),
                      ('whatsapp_requests', 'customer_psid'), ('marketing_optins', 'market'), ('marketing_optins', 'psid'), ('bookings', 'market'))$$) = 0);
select t.ok('D6 constraints not named by review H2 are unchanged (definition and validated state)',
  t.bagdiff($$select name, h, acl from t.defs_pre where kind = 'constraint' and name not in ('marketing_optins_source_chk', 'marketing_optins_channel_chk', 'marketing_optins_who_chk', 'whatsapp_requests_reachable', 'request_dispatch_customer_offer_via_chk')$$,
            $$select c.conname, md5(pg_get_constraintdef(c.oid)), c.convalidated::text from pg_constraint c where c.connamespace = 'public'::regnamespace
               and c.conrelid in ('public.marketing_optins'::regclass, 'public.whatsapp_requests'::regclass, 'public.request_dispatch'::regclass, 'public.partners'::regclass, 'public.bookings'::regclass)
               and c.conname not in ('marketing_optins_source_chk', 'marketing_optins_channel_chk', 'marketing_optins_who_chk', 'whatsapp_requests_reachable', 'request_dispatch_customer_offer_via_chk',
                                     'partners_market_fkey', 'whatsapp_requests_market_fkey', 'whatsapp_requests_channel_chk', 'whatsapp_requests_messenger_chk',
                                     'marketing_optins_market_fkey', 'marketing_optins_psid_chk', 'bookings_market_fkey')$$) = 0);
select t.ok('D7 whatsapp_requests_reachable is still NOT VALID; the other widened checks are validated',
  (select bool_and(case when conname = 'whatsapp_requests_reachable' then not convalidated else convalidated end)
     from pg_constraint where conname in ('marketing_optins_source_chk', 'marketing_optins_channel_chk', 'marketing_optins_who_chk',
                                          'whatsapp_requests_reachable', 'request_dispatch_customer_offer_via_chk')));
select t.ok('D8 the four HTTP triggers are gated on market = mad and otherwise unchanged',
  (select count(*) from t.defs_pre o join pg_trigger tg on o.name = (select relname from pg_class where oid = tg.tgrelid) || '.' || tg.tgname
    where o.kind = 'trigger' and tg.tgname in ('whatsapp-request-alert', 'whatsapp-request-customer-ack', 'whatsapp-request-studio-ask', 'studio-email')
      and pg_get_triggerdef(tg.oid) like '% FOR EACH ROW WHEN ((new.market = ''mad''::text)) EXECUTE FUNCTION %'
      and md5(replace(pg_get_triggerdef(tg.oid), ' WHEN ((new.market = ''mad''::text))', '')) = o.h
      and tg.tgenabled::text = o.acl) = 4);
select t.ok('D9 every other trigger is unchanged; the only new ones are trg_mc_booking_market and trg_mc_request_market_parked',
  t.bagdiff($$select name, h from t.defs_pre where kind = 'trigger' and name not in ('whatsapp_requests.whatsapp-request-alert', 'whatsapp_requests.whatsapp-request-customer-ack', 'whatsapp_requests.whatsapp-request-studio-ask', 'bookings.studio-email')$$,
            $$select c.relname || '.' || tg.tgname, md5(pg_get_triggerdef(tg.oid)) from pg_trigger tg join pg_class c on c.oid = tg.tgrelid
               where c.relnamespace = 'public'::regnamespace and not tg.tgisinternal
                 and tg.tgname not in ('whatsapp-request-alert', 'whatsapp-request-customer-ack', 'whatsapp-request-studio-ask', 'studio-email', 'trg_mc_booking_market', 'trg_mc_request_market_parked')$$) = 0);
select t.ok('D11 every policy but the two INSERT policies is unchanged; those two only gained market = mad (and no Messenger, no PSID)',
  t.bagdiff($$select name, h, acl from t.defs_pre where kind = 'policy' and name not in ('whatsapp_requests.anyone can log a whatsapp request', 'bookings.bookings_public_insert')$$,
            $$select c.relname || '.' || p.polname,
                     md5(coalesce(pg_get_expr(p.polqual, p.polrelid), '') || '|' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')),
                     p.polcmd::text || ' ' || p.polpermissive::text || ' ' || (select string_agg(rolname, ',' order by rolname) from pg_roles where oid = any(p.polroles))
                from pg_policy p join pg_class c on c.oid = p.polrelid
               where c.relnamespace = 'public'::regnamespace and c.relname in ('partners', 'whatsapp_requests', 'marketing_optins', 'bookings', 'request_dispatch', 'partner_services')
                 and (c.relname, p.polname) not in (('whatsapp_requests', 'anyone can log a whatsapp request'), ('bookings', 'bookings_public_insert'))$$) = 0
  and (select pg_get_expr(polwithcheck, polrelid) from pg_policy where polname = 'anyone can log a whatsapp request')
      = '((market = ''mad''::text) AND (COALESCE(channel, ''''::text) <> ''messenger''::text) AND (customer_psid IS NULL))'
  and (select pg_get_expr(polwithcheck, polrelid) from pg_policy where polname = 'bookings_public_insert')
      = '(((status IS NULL) OR (status = ''pending''::text)) AND (market = ''mad''::text))'
  and (select string_agg(o.acl, ';' order by o.name) from t.defs_pre o where o.kind = 'policy' and o.name in ('whatsapp_requests.anyone can log a whatsapp request', 'bookings.bookings_public_insert'))
      = (select string_agg(p.polcmd::text || ' ' || p.polpermissive::text || ' ' || (select string_agg(rolname, ',' order by rolname) from pg_roles where oid = any(p.polroles)), ';' order by c.relname || '.' || p.polname)
           from pg_policy p join pg_class c on c.oid = p.polrelid where p.polname in ('anyone can log a whatsapp request', 'bookings_public_insert')),
  (select pg_get_expr(polwithcheck, polrelid) from pg_policy where polname = 'anyone can log a whatsapp request'));
select t.ok('D10 views keep security_invoker and their grants',
  (select bool_and(array_to_string(c.reloptions, ',') || ' ' || coalesce(c.relacl::text, '') = o.acl)
     from t.defs_pre o join pg_class c on c.relname = o.name and c.relnamespace = 'public'::regnamespace where o.kind = 'view'));

-- E. Manila with no Manila studio yet ----------------------------------------------------
select t.ok('E1 no studio for mnl yet: dispatch_candidates/match_studios/offer_studios give nothing, nearest_area null',
  (select count(*) from public.dispatch_candidates('Makati', null, 12, 'mnl')) = 0
  and (select count(*) from public.dispatch_candidates(null, null, 12, 'mnl')) = 0
  and (select count(*) from public.match_studios(null, null, null, 12, 'mnl')) = 0
  and (select count(*) from public.offer_studios('Makati', null, 5, 'mnl')) = 0
  and public.nearest_area(14.55, 121.02, 'mnl') is null);
select t.ok('E2 an unknown market code gives nothing (fails closed)',
  (select count(*) from public.dispatch_candidates(null, null, 12, 'xyz')) = 0 and (select count(*) from public.match_studios(null, null, null, 12, 'xyz')) = 0
  and public.mc_wa_number('+34 612 345 678', 'xyz') is null and public.mc_wa_number('+34 612 345 678', null) is null);

-- Manila studios (made up) for the rest of the checks. One of them sits in
-- "Malasaña" with a Spanish mobile, to prove neither city can see it wrongly.
insert into public.partners (id, business_name, neighbourhood, city, country, timezone, currency, preferred_language, whatsapp, phone,
                             google_rating, google_reviews, venue_type, status, latitude, longitude, email, market, slug, description) values
  ('00000000-0000-4000-a000-00000000a001', 'Makati Fixture Spa', 'Makati', 'Makati', 'PH', 'Asia/Manila', 'PHP', 'en', '+63 917 123 4567', null, 4.7, 120, 'spa', 'active', 14.5547, 121.0244, 'a@makati-fixture.ph', 'mnl', 'mnl-a', 'thai relax'),
  ('00000000-0000-4000-a000-00000000a002', 'BGC Fixture Studio', 'BGC', 'Taguig', 'PH', 'Asia/Manila', 'PHP', 'en', null, '0917 765 4321', 4.5, 40, 'massage', 'pending', 14.5509, 121.0503, null, 'mnl', 'mnl-b', 'deep'),
  ('00000000-0000-4000-a000-00000000a003', 'Manila Landline Fixture', 'Ermita', 'Manila', 'PH', 'Asia/Manila', 'PHP', 'en', null, '(02) 8123 4567', 4.9, 300, 'massage', 'active', 14.5826, 120.9787, null, 'mnl', 'mnl-c', ''),
  ('00000000-0000-4000-a000-00000000a004', 'Ortigas Fixture', 'Ortigas', 'Pasig', 'PH', 'Asia/Manila', 'PHP', 'en', '9181112222', null, null, null, 'massage', 'pending', 14.5866, 121.0614, null, 'mnl', 'mnl-d', ''),
  ('00000000-0000-4000-a000-00000000a005', 'Wrong City Fixture', 'Malasaña', 'Madrid', 'ES', 'Europe/Madrid', 'EUR', 'es', '+34 600 111 222', null, 5.0, 999, 'massage', 'active', 40.4260, -3.7040, 'w@fixture.es', 'mnl', 'mnl-e', 'thai');
insert into public.partner_services (partner_id, name, type, name_en, duration, price, is_active)
select p.id, 'Service ' || k, case k % 3 when 0 then 'thai' when 1 then 'relax' else 'deep' end, null, 60, 1200 + k * 100, true
from public.partners p cross join generate_series(1, 5) k where p.market = 'mnl';
insert into public.released_slots (partner_id, start_at, end_at, price_eur, expires_at)
select p.id, pr.p_from + interval '2 hours', pr.p_from + interval '3 hours', 1500, now() + interval '3 days'
from public.partners p cross join t.params pr where p.market = 'mnl' and p.email is not null;

-- F. Madrid answers are the 30 Nov answers (Manila studios present) -----------------------
-- Each new function is called once per input here; the checks compare.
create temp table dc_post as
select a.o as ao, w.o as wo, r.ordinality as ord, r.id,
       (r.id, r.business_name, r.area, r.wa, r.km, r.fit, r.rank, r.widened, r.score, r.registered)::text as row_txt
from t.areas a cross join t.wants w cross join lateral public.dispatch_candidates(a.a, w.w, 12) with ordinality r;
create temp table dc_mad_post as
select a.o as ao, w.o as wo, r.ordinality as ord,
       (r.id, r.business_name, r.area, r.wa, r.km, r.fit, r.rank, r.widened, r.score, r.registered)::text as row_txt
from t.areas a cross join t.wants w cross join lateral public.dispatch_candidates(a.a, w.w, 12, 'mad') with ordinality r;
create temp table ms_post as
select a.o as ao, w.o as wo, r.ordinality as ord, r.id,
       (r.id, r.business_name, r.slug, r.area, r.google_rating, r.google_reviews, r.venue_type, r.wa, r.registered, r.discount_pct)::text as row_txt,
       (r.svc, r.duration, r.price)::text as svc_txt
from t.areas a cross join t.wants w cross join lateral public.match_studios(a.a, w.w, null, 12) with ordinality r;
create temp table os_post as
select a.o as ao, w.o as wo, r.ordinality as ord, r.id,
       (r.id, r.business_name, r.slug, r.area, r.registered, r.score, r.km)::text as row_txt
from t.areas a cross join t.wants w cross join lateral public.offer_studios(a.a, w.w, 5) with ordinality r;
create temp table ro_post as
select a.o as ao, w.o as wo, m.minutes, r.ordinality as ord, r.partner_id, r::text as row_txt
from t.areas a cross join t.wants w cross join (values (60), (90)) m(minutes) cross join t.params pr
cross join lateral public.released_offers(pr.p_from, pr.p_to, a.a, w.w, false, m.minutes, null, 6) with ordinality r;

select t.ok('F1 dispatch_candidates(area, want, 12): same rows, same order as 30 Nov (' || (select count(*) from t.dc) || ' rows, '
            || (select count(*) from t.areas) * (select count(*) from t.wants) || ' calls)',
  t.bagdiff('select ao, wo, ord, row_txt from t.dc', 'select ao, wo, ord, row_txt from dc_post') = 0,
  (select count(*) from dc_post)::text || ' rows now');
select t.ok('F2 dispatch_candidates(..., ''mad'') explicit: same as 30 Nov',
  t.bagdiff('select ao, wo, ord, row_txt from t.dc', 'select ao, wo, ord, row_txt from dc_mad_post') = 0);
select t.ok('F3 dispatch_candidates(area) with the default limit: same as 30 Nov',
  t.bagdiff('select ao, ord, row_txt from t.dc5', $$select a.o, r.ordinality, r::text from t.areas a cross join lateral public.dispatch_candidates(a.a) with ordinality r$$) = 0);
select t.ok('F4 match_studios: same studios, order and columns as 30 Nov (' || (select count(*) from t.ms) || ' rows)',
  t.bagdiff('select ao, wo, ord, row_txt from t.ms', 'select ao, wo, ord, row_txt from ms_post') = 0);
select t.ok('F5 match_studios service picked (svc, duration, price): same as 30 Nov',
  t.bagdiff('select ao, wo, ord, svc_txt from t.ms', 'select ao, wo, ord, svc_txt from ms_post') = 0);
select t.ok('F6 match_studios with p_exclude and limit 3: same as 30 Nov',
  t.bagdiff('select ao, ord, row_txt from t.ms_ex',
            $$select a.o, r.ordinality, (r.id, r.area, r.wa, r.registered)::text from t.areas a
                cross join lateral public.match_studios(a.a, null, (select id from public.partners where status = 'active' and market = 'mad' order by id limit 1), 3) with ordinality r$$) = 0);
select t.ok('F7 offer_studios: same as 30 Nov (' || (select count(*) from t.os) || ' rows)',
  t.bagdiff('select ao, wo, ord, row_txt from t.os', 'select ao, wo, ord, row_txt from os_post') = 0);
select t.ok('F8 cheapest_candidates(1, 5, 10): same as 30 Nov',
  t.bagdiff('select lim, ord, row_txt from t.cc', $$select l.lim, r.ordinality, r::text from (values (1), (5), (10)) l(lim) cross join lateral public.cheapest_candidates(l.lim) with ordinality r$$) = 0);
select t.ok('F9 nearest_area over ' || (select count(*) from t.grid) || ' points: same as 30 Nov',
  t.bagdiff('select o, v from t.na', 'select g.o, public.nearest_area(g.lat, g.lng) from t.grid g') = 0);
select t.ok('F10 mc_area_centre for every area: same as 30 Nov (Sol fallback included)',
  t.bagdiff('select o, v from t.ac', 'select a.o, (select r::text from public.mc_area_centre(a.a) r) from t.areas a') = 0);
select t.ok('F11 released_offers (60 and 90 min): same as 30 Nov (' || (select count(*) from t.ro) || ' rows)',
  t.bagdiff('select ao, wo, minutes, ord, row_txt from t.ro', 'select ao, wo, minutes, ord, row_txt from ro_post') = 0);
select t.ok('F12 mc_wa_number on all ' || (select count(*) from t.wa_partners) || ' live studios (whatsapp, phone, coalesce): identical',
  t.bagdiff('select id, w1, w2, w3 from t.wa_partners',
            $$select p.id, public.mc_wa_number(p.whatsapp), public.mc_wa_number(p.phone), public.mc_wa_number(coalesce(p.whatsapp, p.phone))
                from public.partners p where p.id in (select id from t.wa_partners)$$) = 0
  and t.bagdiff('select id, w1, w2, w3 from t.wa_partners',
            $$select p.id, public.mc_wa_number(p.whatsapp, '34'), public.mc_wa_number(p.phone, '34'), public.mc_wa_number(coalesce(p.whatsapp, p.phone), '34')
                from public.partners p where p.id in (select id from t.wa_partners)$$) = 0,
  (select count(*) filter (where w3 is not null) || ' with a WhatsApp number, ' || count(*) filter (where w3 is null and has_number)
          || ' with a number that stays null (landline or not a Spanish mobile), ' || count(*) filter (where not has_number) || ' with no number'
     from t.wa_partners));
select t.ok('F13 mc_wa_number on ' || (select count(*) from t.wa_strings) || ' made-up strings: identical with the default and with ''34''',
  (select count(*) from t.wa_strings where public.mc_wa_number(s) is distinct from w or public.mc_wa_number(s, '34') is distinct from w) = 0,
  (select count(*) filter (where w is not null) || ' of ' || count(*) || ' gave a number' from t.wa_strings));
select t.ok('F14 mc_parse_when on ' || (select count(*) from t.pw) || ' (day, time, instant) inputs: identical with the default and with Europe/Madrid',
  (select count(*) from t.pw p join t.pw_days d on d.o = p.do_ join t.pw_times tt on tt.o = p.to_ join t.pw_refs r on r.o = p.ro
    where public.mc_parse_when(d.d, tt.t, r.r) is distinct from p.v
       or public.mc_parse_when(d.d, tt.t, r.r, 'Europe/Madrid') is distinct from p.v) = 0);
set role anon;
create temp table anon_ms_post as
select a.o as ao, r.ordinality as ord, (r.id, r.area, r.wa, r.svc, r.price, r.registered)::text as row_txt
from (select o, a from t.areas where o % 3 = 0) a cross join lateral public.match_studios(a.a, 'thai', null, 12) with ordinality r;
reset role;
select t.ok('F15 match_studios as anon (the website, MatchFlow.tsx): works and is the same as 30 Nov',
  t.bagdiff('select ao, ord, row_txt from t.anon_ms', 'select ao, ord, row_txt from anon_ms_post') = 0,
  (select count(*) from anon_ms_post)::text || ' rows');
select t.ok('F16 no Madrid answer contains a Manila studio',
  not exists (select 1 from public.partners p where p.market = 'mnl' and (
      p.id in (select id from dc_post) or p.id in (select id from ms_post) or p.id in (select id from os_post)
   or p.id in (select partner_id from ro_post))),
  (select count(*) from public.partners where market = 'mnl')::text || ' Manila studios present');

-- G. Manila answers ----------------------------------------------------------------------
select t.ok('G1 dispatch_candidates(..., ''mnl''): only Manila studios, never a Madrid row',
  not exists (select 1 from t.areas a cross join t.wants w cross join lateral public.dispatch_candidates(a.a, w.w, 12, 'mnl') r
               join public.partners p on p.id = r.id where p.market <> 'mnl'));
select t.ok('G2 dispatch_candidates(''Makati'', null, 12, ''mnl''): the three Manila mobiles, read as +63, landline and Spanish number left out',
  (select array_agg(r.wa order by r.wa) from public.dispatch_candidates('Makati', null, 12, 'mnl') r) = array['639171234567', '639177654321', '639181112222'],
  (select string_agg(r.business_name || ' ' || r.wa || ' ' || coalesce(r.km::text, '-'), '; ') from public.dispatch_candidates('Makati', null, 12, 'mnl') r));
select t.ok('G3 "Manila" and "Metro Manila" count as no area preference in Manila, as "Madrid" does in Madrid (+15 for a registered studio)',
  (select r.score from public.dispatch_candidates('Manila', null, 12, 'mnl') r where r.id = '00000000-0000-4000-a000-00000000a001')
   - (select r.score from public.dispatch_candidates('Nowhere', null, 12, 'mnl') r where r.id = '00000000-0000-4000-a000-00000000a001') = 15
  and (select r.score from public.dispatch_candidates('Metro Manila', null, 12, 'mnl') r where r.id = '00000000-0000-4000-a000-00000000a001')
   - (select r.score from public.dispatch_candidates('Nowhere', null, 12, 'mnl') r where r.id = '00000000-0000-4000-a000-00000000a001') = 15
  and (select r.score from public.dispatch_candidates('Malasaña', null, 12) r order by r.rank limit 1) is not null);
select t.ok('G4 match_studios / offer_studios / released_offers with mnl: only Manila studios',
  not exists (select 1 from public.match_studios(null, null, null, 12, 'mnl') r join public.partners p on p.id = r.id where p.market <> 'mnl')
  and (select count(*) from public.match_studios(null, null, null, 12, 'mnl')) = 3
  and not exists (select 1 from public.offer_studios(null, null, 5, 'mnl') r join public.partners p on p.id = r.id where p.market <> 'mnl')
  and (select count(*) from public.offer_studios('Makati', null, 5, 'mnl')) = 3
  and (select array_agg(r.partner_id order by r.partner_id) from t.params pr cross join lateral public.released_offers(pr.p_from, pr.p_to, null, null, false, 60, null, 6, 'mnl') r)
      = array['00000000-0000-4000-a000-00000000a001'::uuid, '00000000-0000-4000-a000-00000000a005'::uuid]);
select t.ok('G5 cheapest_candidates for mnl gives nothing until Manila price caps exist (TODO(jordan))',
  (select count(*) from public.cheapest_candidates(10, 'mnl')) = 0);
select t.ok('G6 nearest_area and mc_area_centre per market',
  public.nearest_area(14.55, 121.02, 'mnl') = 'Makati'
  and public.nearest_area(14.55, 121.02) = (select v from t.na where o = 100002)
  and (select lat = 14.5547 and lon = 121.0244 from public.mc_area_centre('Nowhere', 'mnl'))
  and (select lat = 40.4168 and lon = -3.7038 from public.mc_area_centre('Nowhere'))
  and (select round(lat, 4) = 14.5547 from public.mc_area_centre('Makati', 'mnl')),
  public.nearest_area(14.55, 121.02) || ' / ' || (select v from t.na where o = 100002));
select t.ok('G7 mc_wa_number ''63'': ' || coalesce(x.raw, 'null'), public.mc_wa_number(x.raw, '63') is not distinct from x.want, coalesce(public.mc_wa_number(x.raw, '63'), 'null'))
from (values ('+63 917 123 4567', '639171234567'), ('0917 123 4567', '639171234567'), ('917-123-4567', '639171234567'),
             ('0063 917 123 4567', '639171234567'), ('+63 (0) 917 123 4567', '639171234567'), ('639171234567', '639171234567'),
             ('(02) 8123 4567', null), ('+63 2 8123 4567', null), ('+34 612 345 678', null), ('', null), (null, null),
             ('63 917 123 4567 ext 2', null), ('+63 917 123 456', null)) as x(raw, want);
select t.ok('G8 mc_wa_number default (Madrid) still rejects a Philippine mobile', public.mc_wa_number('+63 917 123 4567') is null);

-- H7: Manila "today"/"tomorrow" read in Manila, at 00:30, 06:59 and 23:30 local,
-- in Madrid winter (CET, Manila +7h) and summer (CEST, Manila +6h).
create temp table h7 as
select s.season, s.d, l.lt, ((s.d + l.lt) at time zone 'Asia/Manila') as ref
from (values ('winter', date '2026-12-01'), ('summer', date '2026-07-01')) s(season, d)
cross join (values (time '00:30'), (time '06:59'), (time '23:30')) l(lt);
select t.ok('G9 Manila ' || season || ' ' || lt || ': today 18:00 = ' || d || ' 10:00 UTC, tomorrow 10am = ' || (d + 1) || ' 02:00 UTC, weekday and "3 dec" read in Manila',
  public.mc_parse_when('today', '18:00', ref, 'Asia/Manila') = (d + time '10:00') at time zone 'UTC'
  and public.mc_parse_when('tomorrow', '10am', ref, 'Asia/Manila') = (d + 1 + time '02:00') at time zone 'UTC'
  and public.mc_parse_when('hoy', '6pm', ref, 'Asia/Manila') = (d + time '10:00') at time zone 'UTC'
  and public.mc_parse_when('3 dec', '18:00', ref, 'Asia/Manila') = timestamptz '2026-12-03 10:00+00'
  and public.mc_parse_when(to_char(d, 'FMday'), '18:00', ref, 'Asia/Manila') = (d + time '10:00') at time zone 'UTC',
  'ref ' || ref::text || '; Madrid reading of today 18:00 = ' || public.mc_parse_when('today', '18:00', ref)::text)
from h7;
select t.ok('G10 the H7 cases really cross the date line: at 00:30 Manila (both seasons) and 06:59 (winter) Madrid''s date is the day before',
  (select count(*) from h7 where public.mc_parse_when('today', '18:00', ref) < (d + time '00:00') at time zone 'UTC') = 3);
select t.ok('G11 a null time zone gives null, not a Madrid time', public.mc_parse_when('today', '18:00', now(), null) is null);

-- mc_set_confirmed_start: the request's own city.
insert into public.whatsapp_requests (id, studio_name, stage, day1, time1, contact_email)
values (990002, 'fixture', 'confirmed', '2026-12-03', '18:00', 'cliente@correo-fixture.es');
-- A Manila request can only be confirmed once Manila is on (section 9).
update public.markets set enabled = true where code = 'mnl';
insert into public.whatsapp_requests (id, studio_name, stage, day1, time1, market, channel, customer_psid, first_name)
values (990003, 'fixture', 'confirmed', '2026-12-03', '18:00', 'mnl', 'messenger', '24680135792468', 'Maria');
update public.markets set enabled = false where code = 'mnl';
select t.ok('G12 mc_set_confirmed_start: Madrid row 2026-12-03 18:00 = 17:00 UTC as on 30 Nov; Manila row = 10:00 UTC',
  (select confirmed_start from public.whatsapp_requests where id = 990002) = (select confirmed_start from t.confirmed_pre)
  and (select confirmed_start from public.whatsapp_requests where id = 990002) = timestamptz '2026-12-03 17:00+00'
  and (select confirmed_start from public.whatsapp_requests where id = 990003) = timestamptz '2026-12-03 10:00+00');

-- Webhooks (review H1).
delete from supabase_functions.calls;
set role anon;
insert into public.whatsapp_requests (studio_name, first_name, day1, time1, contact_email, message_text)
values ('fixture', 'Ana', 'tomorrow', '18:00', 'ana@correo-fixture.es', 'post');
reset role;
select t.ok('G13 a Madrid request from the homepage form (anon) fires the same three webhooks as before',
  t.bagdiff('select tbl, url from t.calls_pre', 'select tbl, url from supabase_functions.calls') = 0
  and (select count(*) from supabase_functions.calls) = 3);
select t.ok('G14 that row took market mad by default, and channel is not recorded (NULL, not labelled WhatsApp)',
  exists (select 1 from public.whatsapp_requests where message_text = 'post' and market = 'mad' and channel is null));
delete from supabase_functions.calls;
insert into public.whatsapp_requests (studio_name, first_name, day1, time1, market, channel, customer_psid, stage)
values ('fixture', 'Maria', 'tomorrow', '18:00', 'mnl', 'messenger', '13579246801357', 'awaiting_dispatch');
select t.ok('G15 a Manila Messenger request (no email, service role, stage awaiting_dispatch) is accepted and fires no webhook',
  (select count(*) from supabase_functions.calls) = 0 and exists (select 1 from public.whatsapp_requests where customer_psid = '13579246801357'));
insert into public.bookings (client_name, client_email, spa_name, booking_date, booking_time, partner_id, booking_ref)
values ('Trigger Check', 'tc@correo-fixture.es', 'x', '2027-01-10', '18:00', (select id from public.partners where market = 'mad' order by id limit 1), 'trigger-mad');
select t.ok('G16 a Madrid booking fires studio-email as before',
  (select count(*) from supabase_functions.calls where url like '%notify-booking') = 1
  and (select market from public.bookings where booking_ref = 'trigger-mad') = 'mad');
delete from supabase_functions.calls;
insert into public.bookings (client_name, client_email, spa_name, booking_date, booking_time, partner_id, booking_ref)
values ('Trigger Check', 'tc@correo-fixture.es', 'x', '2027-01-10', '18:00', '00000000-0000-4000-a000-00000000a001', 'trigger-mnl');
insert into public.bookings (client_name, client_email, spa_name, booking_date, booking_time, booking_ref)
values ('Trigger Check', 'tc@correo-fixture.es', 'x', '2027-01-10', '18:00', 'wa-990003');
select t.ok('G17 a booking at a Manila studio (or for a Manila request) is marked mnl and fires nothing, though the code inserting it never said mnl',
  (select count(*) from supabase_functions.calls) = 0
  and (select market from public.bookings where booking_ref = 'trigger-mnl') = 'mnl'
  and (select market from public.bookings where booking_ref = 'wa-990003') = 'mnl');

-- Review (30 Nov): the public key writes Madrid rows only (section 8), and
-- a city that is off is parked at awaiting_dispatch (section 9).
-- t.try_sql runs one statement (as p_role when given), always rolls it back,
-- and returns 'ok' or the error message.
create function t.try_sql(p_role text, p_sql text) returns text language plpgsql as $$
begin
  begin
    if p_role is not null then execute format('set local role %I', p_role); end if;
    execute p_sql;
    raise exception 'mc_undo';
  exception when others then
    return case when sqlerrm = 'mc_undo' then 'ok' else sqlerrm end;
  end;
end $$;
select t.ok('K1 ' || x.label, (t.try_sql(x.who, x.q) = 'ok') = x.want, t.try_sql(x.who, x.q))
from (values
  ('anon: the homepage form''s Madrid request still goes in', 'anon', $q$insert into public.whatsapp_requests (studio_name, first_name, day1, time1, contact_email, message_text) values ('fixture', 'Ana', 'tomorrow', '18:00', 'ana@correo-fixture.es', 'k1')$q$, true),
  ('anon: a Madrid request with channel web goes in', 'anon', $q$insert into public.whatsapp_requests (studio_name, first_name, day1, contact_email, channel) values ('fixture', 'Ana', 'tomorrow', 'ana@correo-fixture.es', 'web')$q$, true),
  ('anon: a Manila request is refused', 'anon', $q$insert into public.whatsapp_requests (studio_name, first_name, day1, contact_email, market, stage) values ('fixture', 'Maria', 'tomorrow', 'maria@correo-fixture.ph', 'mnl', 'awaiting_dispatch')$q$, false),
  ('anon: a Messenger request with a PSID is refused', 'anon', $q$insert into public.whatsapp_requests (studio_name, first_name, day1, market, channel, customer_psid, stage) values ('fixture', 'Maria', 'tomorrow', 'mnl', 'messenger', '13579246801357', 'awaiting_dispatch')$q$, false),
  ('anon: a Madrid row with channel messenger is refused', 'anon', $q$insert into public.whatsapp_requests (studio_name, first_name, day1, contact_email, channel) values ('fixture', 'Ana', 'tomorrow', 'ana@correo-fixture.es', 'messenger')$q$, false),
  ('authenticated: a Manila request is refused', 'authenticated', $q$insert into public.whatsapp_requests (studio_name, first_name, day1, contact_email, market, stage) values ('fixture', 'Maria', 'tomorrow', 'maria@correo-fixture.ph', 'mnl', 'awaiting_dispatch')$q$, false),
  ('authenticated: the founder''s concierge Madrid request goes in', 'authenticated', $q$insert into public.whatsapp_requests (studio_name, first_name, day1, contact_email) values ('fixture', 'Ana', 'tomorrow', 'ana@correo-fixture.es')$q$, true),
  ('anon: a pending booking at a Madrid studio goes in', 'anon', $q$insert into public.bookings (client_name, client_email, spa_name, booking_date, booking_time, status, partner_id) values ('K', 'k@correo-fixture.es', 'x', '2027-01-10', '18:00', 'pending', (select id from public.partners where market = 'mad' order by id limit 1))$q$, true),
  ('anon: a pending booking with no studio goes in', 'anon', $q$insert into public.bookings (client_name, client_email, spa_name, booking_date, booking_time, status) values ('K', 'k@correo-fixture.es', 'x', '2027-01-10', '18:00', 'pending')$q$, true),
  ('anon: a booking at a Manila studio is refused (the trigger marks it mnl first)', 'anon', $q$insert into public.bookings (client_name, client_email, spa_name, booking_date, booking_time, status, partner_id) values ('K', 'k@correo-fixture.es', 'x', '2027-01-10', '18:00', 'pending', '00000000-0000-4000-a000-00000000a001')$q$, false),
  ('anon: a booking that says mnl itself is refused', 'anon', $q$insert into public.bookings (client_name, client_email, spa_name, booking_date, booking_time, status, market) values ('K', 'k@correo-fixture.es', 'x', '2027-01-10', '18:00', 'pending', 'mnl')$q$, false),
  ('anon: a confirmed booking is refused, as before', 'anon', $q$insert into public.bookings (client_name, client_email, spa_name, booking_date, booking_time, status) values ('K', 'k@correo-fixture.es', 'x', '2027-01-10', '18:00', 'confirmed')$q$, false)
) as x(label, who, q, want);
select t.ok('K2 ' || x.label, (t.try_sql(null, x.q) = 'ok') = x.want, t.try_sql(null, x.q))
from (values
  ('Manila off: a Manila request at stage new is refused (no cron may see it)', $q$insert into public.whatsapp_requests (studio_name, first_name, day1, market, channel, customer_psid) values ('fixture', 'Maria', 'tomorrow', 'mnl', 'messenger', '13579246801358')$q$, false),
  ('Manila off: one at awaiting_dispatch goes in', $q$insert into public.whatsapp_requests (studio_name, first_name, day1, market, channel, customer_psid, stage) values ('fixture', 'Maria', 'tomorrow', 'mnl', 'messenger', '13579246801358', 'awaiting_dispatch')$q$, true),
  ('Manila off: moving one to studio_asked is refused', $q$update public.whatsapp_requests set stage = 'studio_asked' where customer_psid = '13579246801357'$q$, false),
  ('Manila off: moving one to confirmed is refused', $q$update public.whatsapp_requests set stage = 'confirmed' where customer_psid = '13579246801357'$q$, false),
  ('Manila off: cancelling one is allowed', $q$update public.whatsapp_requests set stage = 'cancelled' where customer_psid = '13579246801357'$q$, true),
  ('Manila off: dismissing one is allowed', $q$update public.whatsapp_requests set stage = 'dismissed' where customer_psid = '13579246801357'$q$, true),
  ('Manila off: another field on a parked one can change', $q$update public.whatsapp_requests set first_name = 'Maria José' where customer_psid = '13579246801357'$q$, true),
  ('Manila off: a confirmed Madrid row cannot be moved to Manila', $q$update public.whatsapp_requests set market = 'mnl' where id = 990002$q$, false),
  ('Manila on: a Manila request at stage new goes in', $q$update public.markets set enabled = true where code = 'mnl'; insert into public.whatsapp_requests (studio_name, first_name, day1, market, channel, customer_psid) values ('fixture', 'Maria', 'tomorrow', 'mnl', 'messenger', '13579246801359')$q$, true),
  ('Madrid: a request at stage new, studio_asked and confirmed, as before', $q$insert into public.whatsapp_requests (id, studio_name, first_name, day1, time1, contact_email) values (990010, 'fixture', 'Ana', '2026-12-03', '18:00', 'ana@correo-fixture.es'); update public.whatsapp_requests set stage = 'studio_asked' where id = 990010; update public.whatsapp_requests set stage = 'confirmed' where id = 990010$q$, true)
) as x(label, q, want);
select t.ok('K3 the parking trigger is AFTER, WHEN market <> mad (a Madrid row never calls it), on whatsapp_requests only',
  (select pg_get_triggerdef(oid) from pg_trigger where tgname = 'trg_mc_request_market_parked')
    = 'CREATE TRIGGER trg_mc_request_market_parked AFTER INSERT OR UPDATE ON public.whatsapp_requests FOR EACH ROW WHEN ((new.market <> ''mad''::text)) EXECUTE FUNCTION mc_request_market_parked()'
  and not has_function_privilege('anon', 'public.mc_request_market_parked()', 'execute'),
  (select pg_get_triggerdef(oid) from pg_trigger where tgname = 'trg_mc_request_market_parked'));
select t.ok('K4 Manila is still off after the checks', not (select enabled from public.markets where code = 'mnl'));

-- CHECK constraints (review H2).
select t.ok('G18 marketing_optins: all ' || (select count(*) from t.optin_cases) || ' Madrid candidate rows pass/fail exactly as on 30 Nov',
  (select count(*) from t.optin_cases where t.try_optin(source, channel, email, phone, uid, action) is distinct from ok_pre) = 0,
  (select count(*) filter (where ok_pre) || ' pass, ' || count(*) filter (where not ok_pre) || ' fail' from t.optin_cases));
select t.ok('G19 whatsapp_requests_reachable: all ' || (select count(*) from t.request_cases) || ' Madrid candidate rows pass/fail exactly as on 30 Nov',
  (select count(*) from t.request_cases where t.try_request(email, txt, first_name, day1) is distinct from ok_pre) = 0,
  (select count(*) filter (where ok_pre) || ' pass, ' || count(*) filter (where not ok_pre) || ' fail' from t.request_cases));
select t.ok('G20 request_dispatch_customer_offer_via: only ''messenger'' changed (now accepted)',
  (select bool_and(case when v = 'messenger' then t.try_dispatch(v) and not ok_pre else t.try_dispatch(v) is not distinct from ok_pre end) from t.dispatch_cases));

create function t.try_optin_m(p_market text, p_psid text, p_source text, p_channel text, p_email text) returns boolean language plpgsql as $$
begin
  begin
    insert into public.marketing_optins (market, psid, source, channel, email, action, wording)
    values (p_market, p_psid, p_source, p_channel, p_email, 'yes', 'Notice text');
    raise exception 'mc_undo';
  exception when others then
    return sqlerrm = 'mc_undo';
  end;
end $$;
create function t.try_request_m(p_market text, p_channel text, p_psid text, p_email text) returns boolean language plpgsql as $$
begin
  perform set_config('session_replication_role', 'replica', true);
  begin
    insert into public.whatsapp_requests (studio_name, first_name, day1, market, channel, customer_psid, contact_email)
    values ('fixture', 'Maria', 'today', p_market, p_channel, p_psid, p_email);
    raise exception 'mc_undo';
  exception when others then
    perform set_config('session_replication_role', 'origin', true);
    return sqlerrm = 'mc_undo';
  end;
end $$;
select t.ok('G21 marketing_optins Manila case: ' || x.label, t.try_optin_m(x.m, x.psid, x.src, x.ch, x.email) = x.want)
from (values
  ('mnl, messenger, PSID only, email+messenger', 'mnl', '1234567890', 'messenger', 'email+messenger', null, true),
  ('mnl, messenger, PSID only, email', 'mnl', '1234567890', 'messenger', 'email', null, true),
  ('mnl, messenger, email given', 'mnl', '1234567890', 'messenger', 'email+messenger', 'maria@correo-fixture.ph', true),
  ('mnl, nobody to name (no PSID, email, phone)', 'mnl', null, 'messenger', 'email', null, false),
  ('mnl, PSID that is not a PSID', 'mnl', 'abc', 'messenger', 'email', null, false),
  ('mnl, unknown channel', 'mnl', '1234567890', 'messenger', 'whatsapp', null, false),
  ('mad, PSID', 'mad', '1234567890', 'bot', 'email+whatsapp', 'ana@correo-fixture.es', false),
  ('mad, source messenger', 'mad', null, 'messenger', 'email+whatsapp', 'ana@correo-fixture.es', false),
  ('mad, channel email+messenger', 'mad', null, 'bot', 'email+messenger', 'ana@correo-fixture.es', false),
  ('unknown market', 'xyz', '1234567890', 'messenger', 'email', null, false)) as x(label, m, psid, src, ch, email, want);
select t.ok('G22 whatsapp_requests Manila case: ' || x.label, t.try_request_m(x.m, x.ch, x.psid, x.email) = x.want)
from (values
  ('mnl, messenger, PSID, no email (refused email still books)', 'mnl', 'messenger', '1234567890', null, true),
  ('mnl, messenger, PSID and email', 'mnl', 'messenger', '1234567890', 'maria@correo-fixture.ph', true),
  ('mnl, messenger, no PSID, no email', 'mnl', 'messenger', null, null, false),
  ('mnl, messenger, blank PSID', 'mnl', 'messenger', '  ', null, false),
  ('mnl, whatsapp, no email, no bot marker', 'mnl', 'whatsapp', null, null, false),
  ('mad, messenger', 'mad', 'messenger', '1234567890', 'ana@correo-fixture.es', false),
  ('mad, whatsapp with a PSID', 'mad', 'whatsapp', '1234567890', 'ana@correo-fixture.es', false),
  ('unknown channel', 'mad', 'sms', null, 'ana@correo-fixture.es', false),
  ('unknown market', 'xyz', 'messenger', '1234567890', null, false)) as x(label, m, ch, psid, email, want);

-- Fees (review H5).
select t.ok('G23 mc_booking_ledger: every Madrid line is the 30 Nov line (' || (select count(*) from t.ledger_pre) || ' bookings)',
  t.bagdiff('select booking_id, row_txt from t.ledger_pre',
            'select l.booking_id, l::text from public.mc_booking_ledger l where l.booking_id in (select booking_id from t.ledger_pre)') = 0);
set session_replication_role = replica;
insert into public.bookings (client_name, client_email, spa_name, booking_date, booking_time, partner_id, booking_ref, start_at, price, completed_at, market)
values ('Maria Fixture', 'maria@correo-fixture.ph', 'Makati Fixture Spa', '2027-01-12', '18:00', '00000000-0000-4000-a000-00000000a001', 'fixture-mnl-1',
        timestamptz '2027-01-12 10:00+00', 1500, timestamptz '2027-01-12 11:30+00', 'mnl');
set session_replication_role = origin;
select t.ok('G24 a completed visit at a Manila studio after fees_from is charged 0',
  (select l.fee = 0 and l.attendance = 'completed' from public.mc_booking_ledger l
    where l.booking_id = (select id from public.bookings where booking_ref = 'fixture-mnl-1')));
select public.generate_monthly_invoices(date '2027-01-01') as invoices_made \gset
select t.ok('G25 generate_monthly_invoices(Jan 2027): the same Madrid invoices as on 30 Nov, none for Manila',
  t.bagdiff('select number, partner_id, period_start, period_end, lines, subtotal, vat_rate, vat, total, issued_on, due_on from t.invoices_pre',
            'select number, partner_id, period_start, period_end, lines, subtotal, vat_rate, vat, total, issued_on, due_on from public.studio_invoices') = 0
  and not exists (select 1 from public.studio_invoices i join public.partners p on p.id = i.partner_id where p.market <> 'mad')
  and t.bagdiff('select id, invoiced, commission from t.bookings_invoiced_pre',
                'select id, invoice_id is not null, commission from public.bookings where id in (select id from t.bookings_invoiced_pre)') = 0,
  :'invoices_made' || ' invoices');

-- Reminders.
set session_replication_role = replica;
insert into public.bookings (client_name, client_email, spa_name, booking_date, booking_time, status, booking_ref, partner_id, created_at, market)
select 'Recordatorio Manila', 'maria@correo-fixture.ph', 'x',
       to_char((now() + interval '24 hours') at time zone 'Europe/Madrid', 'YYYY-MM-DD'), to_char((now() + interval '24 hours') at time zone 'Europe/Madrid', 'HH24:MI'),
       'confirmed', 'reminder-mnl', '00000000-0000-4000-a000-00000000a001', now() - interval '1 day', 'mnl';
set session_replication_role = origin;
select t.ok('G28 bookings_needing_reminders: the same Madrid bookings as on 30 Nov, no Manila booking (Madrid time)',
  t.bagdiff('select booking_id, kind from t.reminders_pre', 'select booking_id, kind from public.bookings_needing_reminders()') = 0
  and (select count(*) from t.reminders_pre) = 2,
  (select string_agg(kind, ',' order by kind) from public.bookings_needing_reminders()));

-- Marketing status.
select t.ok('G26 marketing_status: Madrid rows unchanged',
  t.bagdiff('select row_txt from t.mstatus_pre', $$select m::text from public.marketing_status m where m.kind in ('email', 'phone')$$) = 0);
insert into public.marketing_optins (market, psid, source, channel, action, wording)
values ('mnl', '1122334455', 'messenger', 'email', 'yes', 'Notice text'),
       ('mnl', '1122334455', 'messenger', 'email', 'withdraw', 'Notice text');
select t.ok('G27 marketing_status: a Manila PSID answer shows as kind psid with its latest action',
  (select action from public.marketing_status where kind = 'psid' and contact = '1122334455') = 'withdraw');

select 'post checks: ' || count(*) filter (where ok) || ' passed, ' || count(*) filter (where not ok) || ' failed' from t.results where phase = 'post';

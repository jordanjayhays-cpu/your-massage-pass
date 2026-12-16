-- tests/markets/checks_rollback.sql
-- Runs after the DOWN block of 20261201_markets.sql. Everything the
-- migration changed must be back exactly as capture_pre.sql saw it, and the
-- twelve functions must be the 30 Nov live bodies (md5 of prosrc, read from
-- the live database on 30 Nov).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

create or replace function t.okd(p_name text, p_ok boolean, p_detail text default '') returns void language sql as $$
  insert into t.results (phase, name, ok, detail) values ('down', p_name, coalesce(p_ok, false), p_detail);
$$;

select t.okd('R1 the twelve functions are the 30 Nov live bodies again',
  (select count(*) from (values
     ('dispatch_candidates(text,text,integer)', 'dc09d60b32af496bbfbe9ba2c8fb5382'),
     ('match_studios(text,text,uuid,integer)', '215647499d994a4a5c5c36fbccc1b496'),
     ('offer_studios(text,text,integer)', '460854a838b76bc59b7f4e9958cf038d'),
     ('released_offers(timestamp with time zone,timestamp with time zone,text,text,boolean,integer,uuid[],integer)', '4123a56b42ef65d36d2b84f779db5a70'),
     ('cheapest_candidates(integer)', 'eb8cb989e60fed2a38690fed69169495'),
     ('mc_area_centre(text)', 'b976d003e939422b7a08d6892a58900a'),
     ('nearest_area(double precision,double precision)', '5207a992fdca8d36d0f6c0572df6cc3d'),
     ('mc_wa_number(text)', '26113889460a68bb68ce0b296005f5c0'),
     ('mc_parse_when(text,text,timestamp with time zone)', '5cd715418671610c2d0cdd4902fce856'),
     ('mc_set_confirmed_start()', 'be38dcf3a211b8797eb3c2018a681840'),
     ('generate_monthly_invoices(date)', '34398c154fe6ef4955da24428c9cf672'),
     ('bookings_needing_reminders()', 'a4ad6d865b24a71acdc757574f402c3e')) x(sig, h)
   join pg_proc p on p.oid = to_regprocedure('public.' || x.sig) and md5(p.prosrc) = x.h) = 12);
select t.okd('R2 no overload left: one function per name, old signatures only',
  (select count(*) from pg_proc where pronamespace = 'public'::regnamespace
     and proname in ('dispatch_candidates', 'match_studios', 'offer_studios', 'released_offers', 'cheapest_candidates',
                     'mc_area_centre', 'nearest_area', 'mc_wa_number', 'mc_parse_when')) = 9);
select t.okd('R3 every function, view, constraint, trigger, column and policy is back as before the migration (definition, grants, validated, enabled)',
  t.bagdiff('select kind, name, h, acl from t.defs_pre',
    $$select 'function', p.oid::regprocedure::text, md5(p.prosrc),
             (select string_agg(coalesce(g.rolname, 'PUBLIC') || ':' || e.privilege_type, ',' order by coalesce(g.rolname, 'PUBLIC'))
                from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) e left join pg_roles g on g.oid = e.grantee)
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
      select 'trigger', c.relname || '.' || tg.tgname, md5(pg_get_triggerdef(tg.oid)), tg.tgenabled::text
      from pg_trigger tg join pg_class c on c.oid = tg.tgrelid where c.relnamespace = 'public'::regnamespace and not tg.tgisinternal
      union all
      select 'column', table_name || '.' || column_name, md5(coalesce(column_default, '') || data_type || is_nullable), ''
      from information_schema.columns where table_schema = 'public'
        and table_name in ('partners', 'whatsapp_requests', 'marketing_optins', 'bookings', 'request_dispatch')
      union all
      select 'policy', c.relname || '.' || p.polname,
             md5(coalesce(pg_get_expr(p.polqual, p.polrelid), '') || '|' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')),
             p.polcmd::text || ' ' || p.polpermissive::text || ' ' || (select string_agg(rolname, ',' order by rolname) from pg_roles where oid = any(p.polroles))
      from pg_policy p join pg_class c on c.oid = p.polrelid
      where c.relnamespace = 'public'::regnamespace and c.relname in ('partners', 'whatsapp_requests', 'marketing_optins', 'bookings', 'request_dispatch', 'partner_services')$$) = 0,
  (select count(*) from t.defs_pre)::text || ' definitions compared');
select t.okd('R4 markets, the rollback store and the three helpers are gone',
  to_regclass('public.markets') is null and to_regclass('public.markets_rollback_20261201') is null
  and to_regprocedure('public.mc_market(text)') is null and to_regprocedure('public.mc_booking_market()') is null
  and to_regprocedure('public.mc_request_market_parked()') is null);
select t.okd('R5 partners.market column grant is gone with the column',
  not exists (select 1 from information_schema.column_privileges where table_name = 'partners' and column_name = 'market'));
select t.okd('R6 dispatch_candidates answers are the 30 Nov answers again',
  t.bagdiff('select ao, wo, ord, row_txt from t.dc',
            $$select a.o, w.o, r.ordinality, (r.id, r.business_name, r.area, r.wa, r.km, r.fit, r.rank, r.widened, r.score, r.registered)::text
                from t.areas a cross join t.wants w cross join lateral public.dispatch_candidates(a.a, w.w, 12) with ordinality r$$) = 0);

select 'rollback checks: ' || count(*) filter (where ok) || ' passed, ' || count(*) filter (where not ok) || ' failed' from t.results where phase = 'down';

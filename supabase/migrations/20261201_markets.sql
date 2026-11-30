-- 20261201_markets.sql (1 Dec 2026, Massage Club Manila, phase P1). NOT APPLIED.
-- (Named <digits>_<name>.sql like every other migration here, so the
-- Supabase CLI's version pattern picks it up; it was 20261201a_markets.sql.)
--
-- Why: Jordan decided on 30 Nov to launch "Massage Club Manila" in this same
-- database, with a Facebook Messenger booking bot, Manila studios asked by
-- English WhatsApp. Before a single Manila row exists, the database has to
-- know which city a row belongs to, and every Madrid path has to keep doing
-- exactly what it does today. Plan: the Manila Messenger plan of 30 Nov,
-- phase P1, and its adversarial review (H1, H2, H3, H5, H7).
--
-- What this does (Madrid behaves byte for byte as before; tested by
-- tests/markets_db_check.sh on a copy of the live definitions and studios):
--   1. markets: one row per city. 'mad' holds today's Madrid values, 'mnl'
--      holds Manila with enabled = false. RLS on, service role only.
--      mc_market(code) is the one read path for the database functions
--      (security definer: match_studios runs as anon from the website). For
--      the anon and authenticated roles (the public key, a signed-in user) it
--      returns only markets that are on, so the Manila row is not readable
--      through rpc/mc_market before launch (review, 30 Nov).
--   2. market (default 'mad', FK to markets) on partners, whatsapp_requests,
--      marketing_optins and bookings; channel (NULL: not recorded; no default,
--      so the website's rows are never labelled WhatsApp) and customer_psid
--      on whatsapp_requests; psid on marketing_optins.
--      ADD COLUMN with a DEFAULT and no UPDATE (review M10): no row is
--      rewritten and no UPDATE trigger fires (notify_studio_claimed would
--      make one HTTP call per studio).
--   3. The five CHECK constraints named by review H2 (marketing_optins
--      source, channel and who; whatsapp_requests_reachable; request_dispatch
--      customer_offer_via) accept a Manila Messenger row. Every widening is scoped to market = 'mnl', so a Madrid row
--      passes or fails exactly as before (request_dispatch has no market:
--      'messenger' is simply added there, and no Madrid code writes it).
--      whatsapp_requests_reachable stays NOT VALID as it is live.
--   4. The three AFTER INSERT HTTP triggers on whatsapp_requests and the
--      studio-email trigger on bookings get WHEN (new.market = 'mad') (H1),
--      rebuilt from their own live definition so no key text is copied here.
--      bookings.market is set from the studio (or the request) on insert.
--   5. The nine functions of review H3 are dropped and created again with
--      ONE signature each (no overloads, so no "function is not unique" and
--      no PGRST203), the new parameter last with a Madrid default, so every
--      existing caller is unchanged: p_market 'mad' on dispatch_candidates,
--      match_studios, offer_studios, released_offers, cheapest_candidates,
--      mc_area_centre, nearest_area; p_cc '34' on mc_wa_number; p_tz
--      'Europe/Madrid' on mc_parse_when. Each one filters studios by market.
--      mc_set_confirmed_start passes the request's market time zone (H7).
--      Their grants are copied from the old functions.
--   6. mc_booking_ledger charges 0 for a studio outside 'mad', and
--      generate_monthly_invoices only invoices 'mad' studios (H5).
--      bookings_needing_reminders (Madrid time, feeds the booking-reminders
--      cron) only returns 'mad' bookings (H7).
--   7. marketing_status gets a 'psid' kind next to 'email' and 'phone' (H2).
--   8. The public key cannot write another city (review, 30 Nov): the anon
--      and authenticated INSERT policies on whatsapp_requests ("anyone can
--      log a whatsapp request") and bookings (bookings_public_insert) also
--      require market 'mad', and on whatsapp_requests no Messenger channel
--      and no PSID. Only service-role code (messenger-bot) can create a
--      Manila or Messenger request. A Madrid insert passes exactly as before.
--   9. A city that is off is parked (review H1, the cron half, 30 Nov): while
--      markets.enabled is false for a request's market, that request may only
--      be at stage awaiting_dispatch, cancelled or dismissed. No cron selects
--      those stages (stuck-booking-rescue: new, studio_asked, studio_replied,
--      offered; dispatch sweep: new, dispatching, studio_asked; wa-bot
--      watchdog, settle and the others: new, studio_asked, studio_replied,
--      bidding, offered, confirmed), so no cron can act on a Manila request
--      before launch, whatever its own code checks. Trigger
--      trg_mc_request_market_parked, AFTER and WHEN market <> 'mad', so a
--      Madrid row never even calls it.
--
-- Safety: the migration refuses to run if any function, view or constraint
-- it replaces is not the 30 Nov live version (md5 guard), so it can never
-- silently undo a later change. It keeps the old definitions in
-- markets_rollback_20261201 for the DOWN block at the end of this file.
--
-- Defaults Jordan has not answered yet, each marked TODO(jordan) below:
--   Manila partner fee 0 (nothing is said or charged), Manila studio sending
--   hours 09:00-21:00 Asia/Manila, markets.mnl.enabled = false.
--
-- Not done here (deployed edge functions, outside this file): see the P1
-- report. dispatch-studios v52 and stuck-booking-rescue v16 (repo) read
-- markets.enabled / Madrid only; notify-whatsapp-request v19 (repo) refuses
-- a non-Madrid row as a second gate.
--
-- KEY ROTATION RUNBOOK (review H6): the four webhook triggers
-- whatsapp-request-alert, whatsapp-request-customer-ack and
-- whatsapp-request-studio-ask on whatsapp_requests, and studio-email on
-- bookings, carry a key in their headers. Whoever re-creates them for a new
-- key must keep "WHEN ((new.market = 'mad'::text))" on each one, or the
-- Madrid flows fire for Manila rows with no error anywhere. Check with:
--   select tgname, pg_get_triggerdef(oid) like '% WHEN ((new.market = ''mad''::text)) %'
--     from pg_trigger where tgname in ('whatsapp-request-alert', 'whatsapp-request-customer-ack',
--                                      'whatsapp-request-studio-ask', 'studio-email');

begin;

set local lock_timeout = '5s';
-- The md5 guard below and the function bodies were read with this path.
set local search_path = "$user", public, extensions;

-- 0. Guards ---------------------------------------------------------------------
do $guard$
declare
  r record;
  v_bad text := '';
begin
  if to_regclass('public.markets') is not null then
    raise exception '20261201_markets: public.markets already exists (applied twice?)';
  end if;
  for r in
    select x.sig, x.want, md5(p.prosrc) as got
      from (values
        ('public.dispatch_candidates(text,text,integer)', 'dc09d60b32af496bbfbe9ba2c8fb5382'),
        ('public.match_studios(text,text,uuid,integer)', '215647499d994a4a5c5c36fbccc1b496'),
        ('public.offer_studios(text,text,integer)', '460854a838b76bc59b7f4e9958cf038d'),
        ('public.released_offers(timestamp with time zone,timestamp with time zone,text,text,boolean,integer,uuid[],integer)', '4123a56b42ef65d36d2b84f779db5a70'),
        ('public.cheapest_candidates(integer)', 'eb8cb989e60fed2a38690fed69169495'),
        ('public.mc_area_centre(text)', 'b976d003e939422b7a08d6892a58900a'),
        ('public.nearest_area(double precision,double precision)', '5207a992fdca8d36d0f6c0572df6cc3d'),
        ('public.mc_wa_number(text)', '26113889460a68bb68ce0b296005f5c0'),
        ('public.mc_parse_when(text,text,timestamp with time zone)', '5cd715418671610c2d0cdd4902fce856'),
        ('public.mc_set_confirmed_start()', 'be38dcf3a211b8797eb3c2018a681840'),
        ('public.generate_monthly_invoices(date)', '34398c154fe6ef4955da24428c9cf672'),
        ('public.bookings_needing_reminders()', 'a4ad6d865b24a71acdc757574f402c3e')) as x(sig, want)
      left join pg_proc p on p.oid = to_regprocedure(x.sig)
  loop
    if r.got is distinct from r.want then v_bad := v_bad || ' ' || r.sig; end if;
  end loop;
  for r in
    select x.n, x.want, md5(pg_get_viewdef(to_regclass(x.n), true)) as got
      from (values ('public.mc_booking_ledger', 'f1208904ceaad7c4cfabcb8c75515eba'),
                   ('public.marketing_status', 'e9957512cc2768bd59694397c1a00182')) as x(n, want)
  loop
    if r.got is distinct from r.want then v_bad := v_bad || ' ' || r.n; end if;
  end loop;
  for r in
    select x.n, x.want, (select md5(pg_get_constraintdef(c.oid)) from pg_constraint c
                          where c.conname = x.n and c.connamespace = 'public'::regnamespace) as got
      from (values ('marketing_optins_source_chk', 'a721ced1f61984e405715d2b7c9d1268'),
                   ('marketing_optins_channel_chk', '557a7dadcfac06852a5cf5845609c198'),
                   ('marketing_optins_who_chk', '21fc0b7f07c9694eaf9f0ff22a7c0a00'),
                   ('whatsapp_requests_reachable', '0f57c138ce470013fc5a72b9f9ec0286'),
                   ('request_dispatch_customer_offer_via_chk', 'e1fbd5f477351a3f842fddfc40c6ddac')) as x(n, want)
  loop
    if r.got is distinct from r.want then v_bad := v_bad || ' ' || r.n; end if;
  end loop;
  -- The two INSERT policies section 8 narrows: permissive, anon and
  -- authenticated, WITH CHECK as read on 30 Nov.
  for r in
    select x.tbl, x.pol, x.want,
           (select md5(pg_get_expr(p.polwithcheck, p.polrelid)) from pg_policy p
             where p.polrelid = to_regclass(x.tbl) and p.polname = x.pol and p.polcmd = 'a' and p.polpermissive
               and (select array_agg(rolname order by rolname) from pg_roles where oid = any(p.polroles)) = array['anon', 'authenticated']::name[]) as got
      from (values ('public.whatsapp_requests', 'anyone can log a whatsapp request', 'b326b5062b2f0e69046810717534cb09'),
                   ('public.bookings', 'bookings_public_insert', 'ba49b8c1b5c8680b348d5f7eeb205274')) as x(tbl, pol, want)
  loop
    if r.got is distinct from r.want then v_bad := v_bad || ' policy "' || r.pol || '"'; end if;
  end loop;
  if (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname in
       ('dispatch_candidates', 'match_studios', 'offer_studios', 'released_offers', 'cheapest_candidates',
        'mc_area_centre', 'nearest_area', 'mc_wa_number', 'mc_parse_when')) <> 9 then
    v_bad := v_bad || ' (one of the nine functions has an overload already)';
  end if;
  if v_bad <> '' then
    raise exception '20261201_markets: these differ from the 30 Nov live definitions this migration was written against:%. Rebase the migration on the current definitions first.', v_bad;
  end if;
end
$guard$;

-- Old definitions, kept for the DOWN block at the end of this file ------------
create table public.markets_rollback_20261201 (
  kind text not null,            -- function | view | constraint | policy
  name text not null,
  tbl text,                      -- constraint, policy: its table
  definition text not null,
  acl aclitem[],
  owner text,
  options text[],
  captured_at timestamptz not null default now(),
  primary key (kind, name)
);
alter table public.markets_rollback_20261201 enable row level security;
revoke all on public.markets_rollback_20261201 from public, anon, authenticated;
grant select on public.markets_rollback_20261201 to service_role;

insert into public.markets_rollback_20261201 (kind, name, definition, acl, owner)
select 'function', x.sig, pg_get_functiondef(p.oid), p.proacl, r.rolname
  from (values
    ('public.dispatch_candidates(text,text,integer)'),
    ('public.match_studios(text,text,uuid,integer)'),
    ('public.offer_studios(text,text,integer)'),
    ('public.released_offers(timestamp with time zone,timestamp with time zone,text,text,boolean,integer,uuid[],integer)'),
    ('public.cheapest_candidates(integer)'),
    ('public.mc_area_centre(text)'),
    ('public.nearest_area(double precision,double precision)'),
    ('public.mc_wa_number(text)'),
    ('public.mc_parse_when(text,text,timestamp with time zone)'),
    ('public.mc_set_confirmed_start()'),
    ('public.generate_monthly_invoices(date)'),
    ('public.bookings_needing_reminders()')) as x(sig)
  join pg_proc p on p.oid = to_regprocedure(x.sig)
  join pg_roles r on r.oid = p.proowner;

insert into public.markets_rollback_20261201 (kind, name, definition, acl, owner, options)
select 'view', x.n, pg_get_viewdef(c.oid, true), c.relacl, r.rolname, c.reloptions
  from (values ('public.mc_booking_ledger'), ('public.marketing_status')) as x(n)
  join pg_class c on c.oid = to_regclass(x.n)
  join pg_roles r on r.oid = c.relowner;

insert into public.markets_rollback_20261201 (kind, name, tbl, definition)
select 'constraint', c.conname, c.conrelid::regclass::text, pg_get_constraintdef(c.oid)
  from pg_constraint c
 where c.connamespace = 'public'::regnamespace
   and c.conname in ('marketing_optins_source_chk', 'marketing_optins_channel_chk', 'marketing_optins_who_chk',
                     'whatsapp_requests_reachable', 'request_dispatch_customer_offer_via_chk');

-- policy: definition is its WITH CHECK expression.
insert into public.markets_rollback_20261201 (kind, name, tbl, definition)
select 'policy', p.polname, p.polrelid::regclass::text, pg_get_expr(p.polwithcheck, p.polrelid)
  from pg_policy p
 where (p.polrelid, p.polname) in (('public.whatsapp_requests'::regclass, 'anyone can log a whatsapp request'),
                                   ('public.bookings'::regclass, 'bookings_public_insert'));

-- 1. markets --------------------------------------------------------------------
create table public.markets (
  code text primary key constraint markets_code_chk check (code ~ '^[a-z]{3}$'),
  name text not null,
  tz text not null constraint markets_tz_chk check ((timestamp '2000-01-01 00:00' at time zone tz) is not null),
  currency text not null constraint markets_currency_chk check (currency ~ '^[A-Z]{3}$'),
  country_code text not null constraint markets_country_code_chk check (country_code ~ '^[1-9][0-9]{0,2}$'),
  studio_lang text not null constraint markets_studio_lang_chk check (studio_lang in ('es', 'en')),
  customer_lang text not null constraint markets_customer_lang_chk check (customer_lang in ('es', 'en')),
  send_open_h smallint not null,
  send_close_h smallint not null,
  book_open_h smallint not null,
  book_close_h smallint not null,
  sameday_cutoff_h smallint not null,
  centre_lat numeric not null constraint markets_lat_chk check (centre_lat between -90 and 90),
  centre_lng numeric not null constraint markets_lng_chk check (centre_lng between -180 and 180),
  areas jsonb not null default '[]'::jsonb constraint markets_areas_chk check (jsonb_typeof(areas) = 'array'),
  price_text text,
  -- Hard rule: customer-facing links are massageclub.io only.
  privacy_url text constraint markets_privacy_url_chk check (privacy_url is null or privacy_url ~ '^https://([a-z0-9-]+\.)?massageclub\.io/'),
  fee_amount numeric not null default 0 constraint markets_fee_amount_chk check (fee_amount >= 0),
  fee_currency text not null constraint markets_fee_currency_chk check (fee_currency ~ '^[A-Z]{3}$'),
  fee_tax_rate numeric not null default 0 constraint markets_fee_tax_rate_chk check (fee_tax_rate >= 0 and fee_tax_rate < 100),
  fees_from date,
  enabled boolean not null default false,
  updated_at timestamptz not null default now(),
  constraint markets_hours_chk check (
    send_open_h between 0 and 23 and send_close_h between 1 and 24 and send_close_h > send_open_h
    and book_open_h between 0 and 23 and book_close_h between 1 and 24 and book_close_h > book_open_h
    and sameday_cutoff_h between 0 and 24)
);
alter table public.markets enable row level security;
revoke all on public.markets from public, anon, authenticated;
grant all on public.markets to service_role;

comment on table public.markets is 'One row per city Massage Club works in (1 Dec 2026). Read by the database functions through mc_market(code). Service role only.';
comment on column public.markets.send_open_h is 'First hour (local, tz) a studio may be messaged. dispatch-studios OPEN_HOUR.';
comment on column public.markets.send_close_h is 'Studios are not messaged from this hour (local). dispatch-studios CLOSE_HOUR.';
comment on column public.markets.book_open_h is 'First bookable hour offered to customers (wa-bot HOURS bands start).';
comment on column public.markets.book_close_h is 'End of the last bookable band offered to customers (wa-bot HOURS bands end).';
comment on column public.markets.sameday_cutoff_h is 'A same-day request for a start before this hour gets the honest same-day warning (wa-bot isTodayEarly).';
comment on column public.markets.fee_amount is 'Partner fee per completed visit in fee_currency, before tax. Madrid mirrors billing_settings, which mc_booking_ledger still reads.';
comment on column public.markets.enabled is 'false: no customer or studio of this market may be contacted. dispatch-studios and messenger-bot must check it.';

insert into public.markets (code, name, tz, currency, country_code, studio_lang, customer_lang,
  send_open_h, send_close_h, book_open_h, book_close_h, sameday_cutoff_h, centre_lat, centre_lng,
  areas, price_text, privacy_url, fee_amount, fee_currency, fee_tax_rate, fees_from, enabled)
select 'mad', 'Madrid', 'Europe/Madrid', 'EUR', '34', 'es', 'en',
       9, 21,      -- dispatch-studios OPEN_HOUR / CLOSE_HOUR
       10, 21,     -- wa-bot HOURS: Morning (10-13) .. Evening (18-21)
       12,         -- wa-bot isTodayEarly: "today" before 12:00
       40.4168, -3.7038,   -- Sol, the mc_area_centre fallback
       '[{"id":"area_centro","area":"Centro","en":"Centro / Sol","es":"Centro / Sol"},
         {"id":"area_chamberi","area":"Chamberí","en":"Chamberí","es":"Chamberí"},
         {"id":"area_salamanca","area":"Salamanca","en":"Salamanca","es":"Salamanca"},
         {"id":"area_retiro","area":"Retiro","en":"Retiro","es":"Retiro"},
         {"id":"area_chamartin","area":"Chamartín","en":"Chamartín","es":"Chamartín"},
         {"id":"area_malasana","area":"Malasaña","en":"Malasaña / Chueca","es":"Malasaña / Chueca"}]'::jsonb,  -- wa-bot AREA_ROWS
       'A 60 min relaxing massage is usually 50 to 85 EUR at the studio''s listed price, depending on the studio and the type of massage; 90 min costs more. You get the exact price with the offer before you confirm, and you pay the studio directly. No fee from us.',  -- wa-bot copy priceInfo (en)
       'https://book.massageclub.io/privacy',
       coalesce((select b.default_fee_eur from public.billing_settings b where b.id = 1), 5),
       'EUR',
       coalesce((select b.vat_rate from public.billing_settings b where b.id = 1), 21),
       coalesce((select b.fees_from from public.billing_settings b where b.id = 1), date '2027-01-01'),
       true;

insert into public.markets (code, name, tz, currency, country_code, studio_lang, customer_lang,
  send_open_h, send_close_h, book_open_h, book_close_h, sameday_cutoff_h, centre_lat, centre_lng,
  areas, price_text, privacy_url, fee_amount, fee_currency, fee_tax_rate, fees_from, enabled)
values ('mnl', 'Manila', 'Asia/Manila', 'PHP', '63', 'en', 'en',
       9, 21,      -- TODO(jordan): Manila studio sending hours. Default 09:00-21:00 Asia/Manila.
       10, 21,     -- TODO(jordan): Manila booking hours. Default copies Madrid.
       12,         -- TODO(jordan): Manila same-day cutoff. Default copies Madrid.
       14.5547, 121.0244,  -- Makati
       -- TODO(jordan): confirm the Manila areas customers can tap.
       '[{"id":"area_makati","area":"Makati","en":"Makati"},
         {"id":"area_bgc","area":"BGC","en":"BGC / Taguig"},
         {"id":"area_ortigas","area":"Ortigas","en":"Ortigas / Pasig"},
         {"id":"area_manila","area":"Manila","en":"Manila (Ermita / Malate)"},
         {"id":"area_qc","area":"Quezon City","en":"Quezon City"},
         {"id":"area_pasay","area":"Pasay","en":"Pasay / Bay Area"}]'::jsonb,
       null,       -- TODO(jordan): Manila price range (P0). No price line until it is set.
       null,       -- TODO(jordan): Manila privacy section (RA 10173) on massageclub.io, written by an adviser.
       0, 'PHP', 0, null,  -- TODO(jordan): Manila partner fee. Default: nothing is said or charged.
       false);     -- TODO(jordan): Manila goes live only at P5.

-- The one read path to markets for the database functions. Security definer
-- because match_studios runs as anon (src/pages/MatchFlow.tsx) and markets is
-- service role only. It returns no fee or price fields. For a request made
-- as anon or authenticated (PostgREST sets the role GUC; a security definer
-- function keeps it) only markets that are on are returned, so rpc/mc_market
-- does not show the Manila row before launch (review, 30 Nov). Database
-- functions called by them for a city that is off then find no market: no
-- studio, no number, a null time zone (mc_set_confirmed_start falls back to
-- Madrid, but a request of a city that is off cannot be confirmed: section 9).
-- Service role, cron and migrations see every market.
create function public.mc_market(p_code text)
 returns table(code text, name text, tz text, currency text, country_code text, centre_lat numeric, centre_lng numeric, enabled boolean)
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select m.code, m.name, m.tz, m.currency, m.country_code, m.centre_lat, m.centre_lng, m.enabled
    from public.markets m
   where m.code = p_code
     and (m.enabled or coalesce(nullif(current_setting('role', true), ''), 'none') not in ('anon', 'authenticated'));
$function$;
revoke all on function public.mc_market(text) from public, anon, authenticated, service_role;
-- Same reach as its callers (dispatch_candidates and the others run for PUBLIC).
grant execute on function public.mc_market(text) to public;

-- 2. Columns (DEFAULT, no UPDATE: no rewrite, no UPDATE trigger fires) -------------
alter table public.partners
  add column market text not null default 'mad' constraint partners_market_fkey references public.markets(code);
-- partners is read by anon through column grants (match_studios from the
-- website): without this the new filter on p.market would fail for anon.
grant select (market) on public.partners to anon, authenticated;

alter table public.whatsapp_requests
  add column market text not null default 'mad' constraint whatsapp_requests_market_fkey references public.markets(code),
  -- No default (review, 30 Nov): the website's anon inserts (go.html,
  -- MatchFlow) do not say how they came, and labelling them 'whatsapp' would
  -- make later code treat a web customer as one with a WhatsApp window.
  add column channel text
    constraint whatsapp_requests_channel_chk check (channel is null or channel in ('whatsapp', 'web', 'messenger', 'concierge')),
  add column customer_psid text,
  -- A Messenger request is a Manila request with the customer's page-scoped
  -- id, and a PSID only ever comes with Messenger (NULL-safe: a NULL channel
  -- is not Messenger).
  add constraint whatsapp_requests_messenger_chk check (
    (coalesce(channel, '') <> 'messenger' or (market = 'mnl' and nullif(btrim(customer_psid), '') is not null))
    and (customer_psid is null or coalesce(channel, '') = 'messenger'));

alter table public.marketing_optins
  add column market text not null default 'mad' constraint marketing_optins_market_fkey references public.markets(code),
  add column psid text,
  add constraint marketing_optins_psid_chk check (psid is null or (market = 'mnl' and psid ~ '^[0-9]{5,32}$'));

alter table public.bookings
  add column market text not null default 'mad' constraint bookings_market_fkey references public.markets(code);

comment on column public.partners.market is 'markets.code. Every studio-facing function filters by it.';
comment on column public.whatsapp_requests.market is 'markets.code. Madrid webhooks fire only for mad (trigger WHEN).';
comment on column public.whatsapp_requests.channel is 'How the customer reached us, when the code that wrote the row says: whatsapp, web, messenger, concierge. NULL: not recorded (every row before 1 Dec 2026, and every writer that does not set it yet). Nothing may read NULL as one channel.';
comment on column public.whatsapp_requests.customer_psid is 'Messenger page-scoped id of the customer (channel messenger only). Never a phone number.';
comment on column public.marketing_optins.market is 'markets.code of the notice that was shown.';
comment on column public.marketing_optins.psid is 'Messenger page-scoped id that gave this answer (Manila only).';
comment on column public.bookings.market is 'markets.code, set from the studio (or the request) on insert. studio-email fires only for mad.';

-- A booking belongs to its studio's market, whatever the inserting code knows.
create function public.mc_booking_market()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  new.market := coalesce(
    (select p.market from public.partners p where p.id = new.partner_id),
    (select r.market from public.whatsapp_requests r where new.booking_ref = 'wa-' || r.id::text),
    new.market);
  return new;
end $function$;
create trigger trg_mc_booking_market before insert on public.bookings
  for each row execute function public.mc_booking_market();

-- 3. CHECK constraints (review H2). Each widening needs market = 'mnl', so a
-- Madrid row passes or fails exactly as before.
alter table public.marketing_optins drop constraint marketing_optins_source_chk;
alter table public.marketing_optins add constraint marketing_optins_source_chk check (
  (source = ANY (ARRAY['go_page'::text, 'studio_booking'::text, 'studio_request'::text, 'payment'::text, 'review_page'::text, 'profile'::text, 'bot'::text, 'quiz'::text, 'unsubscribe'::text]))
  or (market = 'mnl' and source = 'messenger'));

-- 'email+whatsapp' stays the only Madrid value. A Manila notice names only the
-- channels it really uses (review M4): email, or email and Messenger.
alter table public.marketing_optins drop constraint marketing_optins_channel_chk;
alter table public.marketing_optins add constraint marketing_optins_channel_chk check (
  (channel = 'email+whatsapp'::text)
  or (market = 'mnl' and channel in ('email', 'email+messenger')));

-- A Manila answer given before (or without) an email is kept under the PSID.
alter table public.marketing_optins drop constraint marketing_optins_who_chk;
alter table public.marketing_optins add constraint marketing_optins_who_chk check (
  ((COALESCE(email, ''::text) <> ''::text) OR (COALESCE(phone, ''::text) <> ''::text) OR (user_id IS NOT NULL))
  or (market = 'mnl' and coalesce(psid, '') <> ''));

-- EVERY BOOKING NEEDS AN EMAIL: a Messenger customer who will not give one is
-- still reachable in the Messenger thread, as a WhatsApp customer is in theirs.
-- NOT VALID, as live: old rows are not re-checked.
alter table public.whatsapp_requests drop constraint whatsapp_requests_reachable;
alter table public.whatsapp_requests add constraint whatsapp_requests_reachable check (
  ((contact_email IS NOT NULL) OR (COALESCE(message_text, ''::text) ~~ '%Origen: whatsapp-bot%'::text) OR (COALESCE(message_text, ''::text) ~~ '%Origen: concierge sin email (Jordan)%'::text) OR ((first_name IS NULL) AND (day1 IS NULL)))
  or (market = 'mnl' and coalesce(channel, '') = 'messenger' and nullif(btrim(customer_psid), '') is not null)) not valid;

-- request_dispatch has no market column; no Madrid code writes 'messenger'.
alter table public.request_dispatch drop constraint request_dispatch_customer_offer_via_chk;
alter table public.request_dispatch add constraint request_dispatch_customer_offer_via_chk check (
  (customer_offer_via IS NULL) OR (customer_offer_via = ANY (ARRAY['whatsapp'::text, 'email'::text, 'email_pending'::text, 'messenger'::text])));

-- 4. Madrid webhooks fire only for Madrid rows (review H1) ----------------------
-- Rebuilt from each trigger's own definition, so the URL and headers (which
-- carry a key) stay exactly as they are and are never written into this file.
do $gate$
declare
  r record;
  v_def text;
  v_new text;
  v_n int := 0;
begin
  for r in
    select t.oid, t.tgname, t.tgenabled, c.relname
      from pg_trigger t join pg_class c on c.oid = t.tgrelid
     where c.relnamespace = 'public'::regnamespace and not t.tgisinternal
       and ((c.relname = 'whatsapp_requests' and t.tgname in ('whatsapp-request-alert', 'whatsapp-request-customer-ack', 'whatsapp-request-studio-ask'))
         or (c.relname = 'bookings' and t.tgname = 'studio-email'))
  loop
    v_def := pg_get_triggerdef(r.oid);
    if v_def ~ ' WHEN ' then
      raise exception 'trigger % on % already has a WHEN clause; gate it by hand', r.tgname, r.relname;
    end if;
    if v_def !~ '^CREATE TRIGGER \S+ AFTER INSERT ON public\.\S+ FOR EACH ROW EXECUTE FUNCTION supabase_functions\.http_request\(' then
      raise exception 'trigger % on % is not the expected AFTER INSERT http_request trigger: %', r.tgname, r.relname, left(v_def, 120);
    end if;
    v_new := replace(v_def, ' FOR EACH ROW EXECUTE FUNCTION ', ' FOR EACH ROW WHEN ((new.market = ''mad''::text)) EXECUTE FUNCTION ');
    execute format('drop trigger %I on public.%I', r.tgname, r.relname);
    execute v_new;
    if r.tgenabled <> 'O' then
      execute format('alter table public.%I %s trigger %I', r.relname,
        case r.tgenabled when 'D' then 'disable' when 'A' then 'enable always' when 'R' then 'enable replica' end, r.tgname);
    end if;
    v_n := v_n + 1;
  end loop;
  if v_n <> 4 then
    raise exception 'expected 4 HTTP insert triggers to gate, found %', v_n;
  end if;
end
$gate$;

-- 5. The nine functions: one signature each, the new parameter last ------------
drop function public.dispatch_candidates(text, text, integer);
drop function public.match_studios(text, text, uuid, integer);
drop function public.offer_studios(text, text, integer);
drop function public.released_offers(timestamp with time zone, timestamp with time zone, text, text, boolean, integer, uuid[], integer);
drop function public.cheapest_candidates(integer);
drop function public.mc_area_centre(text);
drop function public.nearest_area(double precision, double precision);
drop function public.mc_wa_number(text);
drop function public.mc_parse_when(text, text, timestamp with time zone);

CREATE FUNCTION public.mc_wa_number(raw text, p_cc text DEFAULT '34'::text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  -- markets (1 Dec): p_cc picks the country rule. '34' (the default, Madrid)
  -- is the 30 Nov expression unchanged: Spanish mobiles only, a 9 digit
  -- national number gets 34 in front, landlines and anything else give null.
  -- '63' (Manila): Philippine mobiles only (63 9xx xxx xxxx), written as
  -- +63 9.., 0063 9.., +63 (0) 9.., 09.. or 9..; landlines give null, as in
  -- Madrid. Any other country code gives null.
  select case
    when p_cc = '34' then (
      select case
        when raw is null or btrim(raw) = '' then null
        else (
          with d as (
            select case
              when length(regexp_replace(raw, '[^0-9]', '', 'g')) = 9
                then '34' || regexp_replace(raw, '[^0-9]', '', 'g')
              else regexp_replace(raw, '[^0-9]', '', 'g')
            end as n
          )
          select case
            when n like '34%' and length(n) = 11 and substring(n from 3 for 1) in ('6', '7') then n
            else null
          end from d
        )
      end)
    when p_cc = '63' then (
      with d as (select regexp_replace(coalesce(raw, ''), '[^0-9]', '', 'g') as n0),
      e as (select case when n0 like '00%' then substr(n0, 3) else n0 end as n1 from d),
      f as (select case
              when n1 ~ '^09[0-9]{9}$' then '63' || substr(n1, 2)
              when n1 ~ '^9[0-9]{9}$' then '63' || n1
              when n1 ~ '^6309[0-9]{9}$' then '63' || substr(n1, 4)
              else n1
            end as n from e)
      select case when n ~ '^639[0-9]{9}$' then n else null end from f)
    else null
  end;
$function$;

CREATE FUNCTION public.mc_area_centre(p_area text, p_market text DEFAULT 'mad'::text)
 RETURNS TABLE(lat numeric, lon numeric)
 LANGUAGE sql
 STABLE
AS $function$
  -- markets (1 Dec): only studios of p_market count, and an area nobody is in
  -- falls back to the market's centre (Madrid: Sol, 40.4168 -3.7038, as before).
  select coalesce(avg(p.latitude), (select m.centre_lat from mc_market(p_market) m)),
         coalesce(avg(p.longitude), (select m.centre_lng from mc_market(p_market) m))
  from partners p
  where p.market = p_market
    and p.latitude is not null
    and p_area is not null and btrim(p_area) <> ''
    and (lower(coalesce(p.neighbourhood, p.city)) = lower(btrim(p_area))
      or coalesce(p.neighbourhood, p.city) ilike '%' || btrim(p_area) || '%'
      or btrim(p_area) ilike '%' || coalesce(p.neighbourhood, p.city) || '%');
$function$;

CREATE FUNCTION public.nearest_area(p_lat double precision, p_lng double precision, p_market text DEFAULT 'mad'::text)
 RETURNS text
 LANGUAGE sql
 STABLE
AS $function$
  -- markets (1 Dec): the nearest studio of p_market; the fallback name is the
  -- market's (Madrid, as before). No studio in the market gives null.
  SELECT coalesce(neighbourhood, city, (SELECT m.name FROM mc_market(p_market) m))
  FROM partners
  WHERE market = p_market
    AND latitude IS NOT NULL AND longitude IS NOT NULL
  ORDER BY power(latitude::float8 - p_lat, 2) + power(longitude::float8 - p_lng, 2)
  LIMIT 1
$function$;

CREATE FUNCTION public.dispatch_candidates(p_area text DEFAULT NULL::text, p_want text DEFAULT NULL::text, p_limit integer DEFAULT 5, p_market text DEFAULT 'mad'::text)
 RETURNS TABLE(id uuid, business_name text, area text, wa text, km numeric, fit boolean, rank integer, widened boolean, score numeric, registered boolean)
 LANGUAGE sql
 STABLE
AS $function$
-- markets (1 Dec): studios of p_market only, numbers read with the market's
-- country code, distances from the market's own area centres. With the
-- default 'mad' every line below gives what it gave on 30 Nov.
with mk as (select m.name, m.country_code from mc_market(p_market) m),
centre as (select lat, lon from mc_area_centre(p_area, p_market)),
terms as (select mc_want_terms(p_want) as t),
no_pref as (
  select (p_area is null or btrim(p_area) = ''
    or unaccent_simple(lower(p_area)) ~ '(anywhere|any where|somewhere|cualquier|donde sea|dondequiera|no importa|me da igual|flexible|^madrid$)'
    or (p_market <> 'mad' and exists (select 1 from mk
          where unaccent_simple(lower(btrim(p_area))) in (lower(unaccent_simple(mk.name)), 'metro ' || lower(unaccent_simple(mk.name)))))) as v
),
base as (
  select p.id, p.business_name,
         coalesce(p.neighbourhood, p.city) as area,
         lower(coalesce(p.city, '')) as city_l,
         mc_wa_number(coalesce(p.whatsapp, p.phone), (select country_code from mk)) as wa,
         p.google_rating, p.google_reviews, p.venue_type,
         coalesce(p.match_boost, 0) as boost,
         coalesce(p.outreach_status, '') as outreach,
         p.status as pstatus,
         (p.status = 'active'
          and (select count(*) from partner_services ms
               where ms.partner_id = p.id and ms.is_active and ms.price > 0) >= 5) as registered,
         lower(unaccent_simple(coalesce(p.business_name, '') || ' ' || coalesce(p.description, ''))) as haystack,
         mc_km(c.lat, c.lon, p.latitude, p.longitude) as km,
         (select count(*) from request_dispatch d where d.partner_id = p.id and d.sent_at > now() - interval '24 hours') as asked_24h,
         (select count(*) from request_dispatch d where d.partner_id = p.id and d.sent_at > now() - interval '12 hours') as asked_12h,
         (select count(*) from request_dispatch d where d.partner_id = p.id and d.replied_at is not null) as replies_ever,
         (select count(*) from request_dispatch d where d.partner_id = p.id and d.sent_at is not null) as asks_ever,
         (select count(*) from request_dispatch d where d.partner_id = p.id and d.sent_at is not null
            and (d.offered_time is not null or d.quoted_price is not null or d.outcome in ('accepted', 'won'))) as offers_ever,
         (select avg(extract(epoch from (d.replied_at - d.sent_at))/60)
            from request_dispatch d where d.partner_id = p.id and d.replied_at is not null and d.sent_at is not null) as avg_reply_min,
         (select count(*) from request_dispatch d where d.partner_id = p.id and d.outcome = 'won') as wins_ever
  from partners p cross join centre c
  where p.market = p_market
    and coalesce(p.status, '') <> 'suspended'
    and p.opted_out_at is null
    and coalesce(p.outreach_status, '') not in ('rejected', 'bounced', 'opted_out')
    and mc_wa_number(coalesce(p.whatsapp, p.phone), (select country_code from mk)) is not null
),
fitted as (
  select b.*,
    (cardinality((select t from terms)) > 0
      and exists (select 1 from unnest((select t from terms)) as term where b.haystack like '%' || term || '%')) as fit,
    (b.replies_ever > 0 or b.wins_ever > 0 or b.outreach in ('replied', 'claimed', 'interested') or b.pstatus = 'active') as warm,
    (b.asks_ever < 2 or (b.replies_ever::numeric / greatest(b.asks_ever, 1)) >= 0.4) as answers_ok
  from base b
),
scored as (
  select f.*,
    case when p_area is null or btrim(p_area) = '' then 0
         when f.km is null then -25
         else greatest(-45, -1.9 * greatest(f.km - 1.5, 0)) end
    + (((coalesce(f.google_rating, 4.4) * coalesce(f.google_reviews, 0)) + (4.4 * 25))
       / (coalesce(f.google_reviews, 0) + 25) - 4.0) * 18
    + least(ln(coalesce(f.google_reviews, 0) + 1) * 3.0, 12)
    + least(f.replies_ever, 4) * 6
    + least(f.wins_ever, 3) * 8
    + case when f.warm then 15 when f.outreach = 'contacted' then 5 else 0 end
    + case when f.fit then 14 else 0 end
    + case when f.venue_type = 'spa' and (select t from terms) @> array['relax'] then 3
           when f.venue_type = 'clinic' and (select t from terms) @> array['deep'] then 3
           else 0 end
    + case when f.asks_ever >= 3 and f.replies_ever = 0 then -35
           when f.asks_ever >= 2 then ((f.replies_ever::numeric / f.asks_ever) * 22) - 6
           else 0 end
    + case when f.asks_ever >= 4 and f.offers_ever = 0 then -25
           when f.asks_ever >= 3 then (f.offers_ever::numeric / f.asks_ever) * 25
           else 0 end
    + case when f.avg_reply_min is null then 0
           when f.avg_reply_min <= 30 then 12
           when f.avg_reply_min <= 120 then 6
           when f.avg_reply_min >= 720 then -8
           else 0 end
    + case when not f.registered then 0
           when (select v from no_pref) and f.answers_ok then 30
           when (select v from no_pref) then 12
           when f.answers_ok then 15
           else 6 end
    + f.boost
    - f.asked_12h * 10
    as score
  from fitted f
  where f.asked_24h < (case when f.registered then 5 else 3 end)
    and (p_area is null or btrim(p_area) = ''
      or (f.km is not null and f.km <= 12)
      or (f.km is null and (f.area ilike '%' || p_area || '%' or f.city_l like '%' || (select lower(name) from mk) || '%')))
),
capped as (
  select s.*, row_number() over (partition by s.warm order by s.score desc, s.business_name) as cold_rank
  from scored s
)
select c.id, c.business_name, c.area, c.wa, c.km, c.fit,
       (row_number() over (order by c.score desc, c.business_name))::integer as rank,
       (p_area is not null and btrim(p_area) <> '' and coalesce(c.km, 99) > 2.5) as widened,
       round(c.score::numeric, 1) as score,
       c.registered
from capped c
where c.warm or c.cold_rank <= 2
order by c.score desc, c.business_name
limit greatest(1, least(coalesce(p_limit, 5), 12));
$function$;

CREATE FUNCTION public.match_studios(p_area text DEFAULT NULL::text, p_want text DEFAULT NULL::text, p_exclude uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 3, p_market text DEFAULT 'mad'::text)
 RETURNS TABLE(id uuid, business_name text, slug text, area text, google_rating numeric, google_reviews integer, venue_type text, wa text, svc text, duration integer, price numeric, registered boolean, discount_pct integer)
 LANGUAGE sql
 STABLE
AS $function$
  -- markets (1 Dec): studios of p_market only (default 'mad', as before).
  WITH want AS (
    SELECT CASE
      WHEN unaccent(lower(coalesce(p_want,''))) ~ '(deep tissue|descontracturante|profundo)' THEN 'deep'
      WHEN unaccent(lower(coalesce(p_want,''))) ~ '(thai|tailand)'      THEN 'thai'
      WHEN unaccent(lower(coalesce(p_want,''))) ~ '(sport|deportivo)'   THEN 'sport'
      WHEN unaccent(lower(coalesce(p_want,''))) ~ '(hot stone|piedras)' THEN 'stone'
      WHEN unaccent(lower(coalesce(p_want,''))) ~ '(shiatsu)'           THEN 'shiatsu'
      WHEN unaccent(lower(coalesce(p_want,''))) ~ '(balines|balinese)'  THEN 'balines'
      WHEN unaccent(lower(coalesce(p_want,''))) ~ '(reflexolog)'        THEN 'reflex'
      WHEN unaccent(lower(coalesce(p_want,''))) ~ '(linfatic|lymph|drenaje)' THEN 'linfatic'
      WHEN unaccent(lower(coalesce(p_want,''))) ~ '(relax|relajante|sueco|swedish)' THEN 'relax'
      ELSE NULL END AS kind
  ),
  mk AS (SELECT m.name, m.country_code FROM mc_market(p_market) m),
  conf AS (
    SELECT r.partner_id, count(*)::int AS confirmed
    FROM whatsapp_requests r
    WHERE r.stage = 'confirmed' AND r.partner_id IS NOT NULL
    GROUP BY r.partner_id
  ),
  cand AS (
    SELECT p.id, p.business_name, p.slug, p.neighbourhood, p.city, p.status,
           p.email, p.whatsapp, p.phone, p.venue_type, p.google_rating,
           p.google_reviews, p.match_boost, p.mc_discount_pct,
           row_number() OVER (
             PARTITION BY p.id
             ORDER BY (CASE WHEN (SELECT kind FROM want) IS NULL THEN 0
                            WHEN unaccent(lower(coalesce(s.type,'')||' '||coalesce(s.name,'')||' '||coalesce(s.name_en,'')))
                                 LIKE '%'||(SELECT kind FROM want)||'%' THEN 0 ELSE 1 END),
                      s.price ASC
           ) AS rn,
           s.name_en, s.type AS s_type, s.name AS s_name, s.duration AS s_duration, s.price AS s_price,
           (CASE WHEN (SELECT kind FROM want) IS NULL THEN true
                 WHEN unaccent(lower(coalesce(s.type,'')||' '||coalesce(s.name,'')||' '||coalesce(s.name_en,'')))
                      LIKE '%'||(SELECT kind FROM want)||'%' THEN true ELSE false END) AS type_match,
           (p.status = 'active'
            AND (SELECT count(*) FROM partner_services ms
                 WHERE ms.partner_id = p.id AND ms.is_active AND ms.price > 0) >= 5) AS is_registered
    FROM partners p
    JOIN partner_services s ON s.partner_id = p.id AND s.is_active AND s.price > 0
    WHERE p.market = p_market
      AND p.opted_out_at IS NULL
      AND mc_wa_number(coalesce(p.whatsapp, p.phone), (SELECT country_code FROM mk)) IS NOT NULL
      AND coalesce(p.status, 'pending') <> 'suspended'
      AND (p_exclude IS NULL OR p.id <> p_exclude)
      AND (p_area IS NULL OR p_area = ''
           OR unaccent(lower(p_area)) ~ '(somewhere|anywhere|any where|\many\M|cualquier|donde sea|dondequiera|no importa|me da igual|flexible|you choose|elige|surprise)'
           OR p.neighbourhood ILIKE '%'||p_area||'%' OR p.city ILIKE '%'||p_area||'%')
  ),
  scored AS (
    SELECT c.*, coalesce(cf.confirmed, 0) AS confirmed_ct,
      (
        (CASE c.venue_type WHEN 'massage' THEN 20 WHEN 'spa' THEN 12 WHEN 'clinic' THEN 6 ELSE 0 END)
        + (CASE WHEN (SELECT kind FROM want) IS NULL THEN 15 WHEN c.type_match THEN 30 ELSE 0 END)
        + greatest(least(((coalesce(c.google_rating, 4.2) * coalesce(c.google_reviews, 0) + 4.4 * 25)
                          / (coalesce(c.google_reviews, 0) + 25) - 3.8) * 20, 16), -16)
        + least(ln(coalesce(c.google_reviews, 0) + 1) * 2.2, 12)
        + (CASE WHEN c.is_registered THEN 45 WHEN c.status = 'active' THEN 15 ELSE 0 END)
        + (CASE WHEN coalesce(c.email,'') <> '' OR coalesce(c.whatsapp,'') <> '' THEN 6 ELSE 0 END)
        + least(coalesce(cf.confirmed, 0) * 10, 20)
        + coalesce(c.match_boost, 0)
      ) AS score
    FROM cand c
    LEFT JOIN conf cf ON cf.partner_id = c.id
    WHERE c.rn = 1
  )
  SELECT sc.id, sc.business_name, sc.slug,
         coalesce(sc.neighbourhood, sc.city, (SELECT name FROM mk)) AS area,
         sc.google_rating, sc.google_reviews, sc.venue_type,
         coalesce(sc.whatsapp, sc.phone) AS wa,
         coalesce(sc.name_en, sc.s_type, sc.s_name, 'Massage') AS svc,
         coalesce(sc.s_duration, 60) AS duration, sc.s_price AS price,
         sc.is_registered AS registered,
         sc.mc_discount_pct AS discount_pct
  FROM scored sc
  ORDER BY sc.is_registered DESC, sc.score DESC, coalesce(sc.google_reviews, 0) DESC
  LIMIT p_limit;
$function$;

CREATE FUNCTION public.offer_studios(p_area text DEFAULT NULL::text, p_want text DEFAULT NULL::text, p_limit integer DEFAULT 3, p_market text DEFAULT 'mad'::text)
 RETURNS TABLE(id uuid, business_name text, slug text, area text, svc text, duration integer, price numeric, registered boolean, score numeric, km numeric)
 LANGUAGE sql
 STABLE
AS $function$
  -- markets (1 Dec): passes p_market to dispatch_candidates (default 'mad').
  with want as (
    select case
      when unaccent(lower(coalesce(p_want,''))) ~ '(deep tissue|descontracturante|profundo)' then 'deep'
      when unaccent(lower(coalesce(p_want,''))) ~ '(thai|tailand)'      then 'thai'
      when unaccent(lower(coalesce(p_want,''))) ~ '(sport|deportivo)'   then 'sport'
      when unaccent(lower(coalesce(p_want,''))) ~ '(hot stone|piedras)' then 'stone'
      when unaccent(lower(coalesce(p_want,''))) ~ '(relax|relajante|sueco|swedish)' then 'relax'
      else null end as kind
  ),
  cand as (select * from public.dispatch_candidates(p_area, p_want, 8, p_market)),
  svc as (
    select distinct on (s.partner_id) s.partner_id,
           coalesce(s.name_en, s.type, s.name, 'Massage') as svc,
           coalesce(s.duration, 60) as duration, s.price
    from partner_services s join cand c on c.id = s.partner_id
    where s.is_active and s.price > 0
    order by s.partner_id,
      (case when (select kind from want) is null then 0
            when unaccent(lower(coalesce(s.type,'') || ' ' || coalesce(s.name,'') || ' ' || coalesce(s.name_en,''))) like '%' || (select kind from want) || '%' then 0
            else 1 end),
      abs(coalesce(s.duration, 60) - 60), s.price
  )
  select c.id, p.business_name, p.slug, coalesce(p.neighbourhood, p.city, (select m.name from mc_market(p_market) m)) as area,
         v.svc, v.duration::integer, v.price, c.registered, c.score, c.km
  from cand c
  join svc v on v.partner_id = c.id
  join partners p on p.id = c.id
  order by c.rank
  limit greatest(1, least(coalesce(p_limit, 3), 5));
$function$;

CREATE FUNCTION public.cheapest_candidates(p_limit integer DEFAULT 10, p_market text DEFAULT 'mad'::text)
 RETURNS TABLE(id uuid, business_name text, area text, wa text, km numeric, fit boolean, rank integer, widened boolean, score numeric)
 LANGUAGE sql
 STABLE
AS $function$
-- markets (1 Dec): the price caps below (65 EUR for 60 min, 60 EUR when the
-- length is unknown) and the suburb exclusions are Madrid's. Any other market
-- gets no "cheapest" list until its own caps are set.
-- TODO(jordan): Manila price caps (P0 price range question).
with base as (
  select p.id, p.business_name,
         coalesce(p.neighbourhood, p.city) as area,
         mc_wa_number(coalesce(p.whatsapp, p.phone)) as wa,
         (select min(s.price::numeric) from partner_services s
           where s.partner_id = p.id and s.price is not null and s.price::numeric > 0
             and (s.duration between 50 and 70 or (s.duration is null and s.price::numeric <= 60))
             and (s.type ilike '%relax%' or s.type ilike '%therap%' or s.type ilike '%deep%' or s.type ilike '%swed%' or s.type ilike '%body%'
                  or s.name ilike '%relaj%' or s.name ilike '%relax%' or s.name ilike '%descontract%' or s.name ilike '%masaje%' or s.name ilike '%massage%')
             and s.name not ilike '%pareja%' and s.name not ilike '%couple%' and s.name not ilike '%cuatro%' and s.name not ilike '%ritual%'
             and s.name not ilike '%facial%' and s.name not ilike '%bono%' and s.name not ilike '%madero%' and s.name not ilike '%reafirm%'
             and s.name not ilike '%drena%' and s.name not ilike '%reductor%' and s.name not ilike '%pies%' and s.name not ilike '%foot%') as price60,
         (select count(*) from request_dispatch d where d.partner_id = p.id and d.sent_at > now() - interval '24 hours') as asked_24h,
         exists (select 1 from request_dispatch d where d.partner_id = p.id and d.replied_at > now() - interval '24 hours'
                   and coalesce(d.reply_text, '') ~* '(lleno|completo|no podemos|no tenemos hueco|cerrad|no abrimos)') as said_full,
         exists (select 1 from whatsapp_requests r where r.partner_id = p.id and r.stage = 'confirmed' and r.confirmed_start between now() and now() + interval '48 hours') as busy_with_us,
         ((select count(*) from request_dispatch d where d.partner_id = p.id and d.replied_at is not null) > 0
           or coalesce(p.outreach_status, '') in ('replied', 'claimed', 'interested') or p.status = 'active') as warm
  from partners p
  where p_market = 'mad' and p.market = p_market
    and coalesce(p.status, '') <> 'suspended'
    and p.opted_out_at is null
    and coalesce(p.outreach_status, '') not in ('rejected', 'bounced', 'opted_out')
    and coalesce(p.booking_mode, 'whatsapp') = 'whatsapp'
    and coalesce(p.city, '') ilike '%madrid%'
    and coalesce(p.address, '') not ilike '%parla%' and coalesce(p.address, '') not ilike '%alcorc%' and coalesce(p.address, '') not ilike '%getafe%' and coalesce(p.address, '') not ilike '%pozuelo%'
    and coalesce(p.business_name, '') not ilike '%est_tica%' and coalesce(p.business_name, '') not ilike '%belleza%' and coalesce(p.business_name, '') not ilike '%beauty%'
    and coalesce(p.business_name, '') not ilike '%nails%' and coalesce(p.business_name, '') not ilike '%u_as%' and coalesce(p.business_name, '') not ilike '%peluquer%'
    and coalesce(p.venue_type, '') not in ('beauty', 'salon', 'nails')
    and mc_wa_number(coalesce(p.whatsapp, p.phone)) is not null
),
ok as (
  select b.*, row_number() over (partition by b.warm order by b.price60 asc nulls last, b.business_name) as cold_rank
  from base b
  where (b.price60 is not null and b.price60 <= 65 or (b.price60 is null and b.warm))
    and b.asked_24h < 3 and not b.said_full and not b.busy_with_us
)
select o.id, o.business_name, o.area, o.wa, null::numeric as km, true as fit,
       (row_number() over (order by o.price60 asc nulls last, o.business_name))::integer as rank,
       false as widened, o.price60 as score
from ok o
where o.warm or o.cold_rank <= 8
order by o.price60 asc nulls last, o.business_name
limit greatest(1, least(coalesce(p_limit, 10), 10));
$function$;

CREATE FUNCTION public.released_offers(p_from timestamp with time zone, p_to timestamp with time zone, p_area text DEFAULT NULL::text, p_want text DEFAULT NULL::text, p_test boolean DEFAULT false, p_minutes integer DEFAULT 60, p_exclude uuid[] DEFAULT NULL::uuid[], p_limit integer DEFAULT 3, p_market text DEFAULT 'mad'::text)
 RETURNS TABLE(slot_id uuid, partner_id uuid, business_name text, slug text, area text, address text, wa text, start_at timestamp with time zone, end_at timestamp with time zone, minutes integer, seat smallint, price_eur numeric, discount_pct smallint, listed_price numeric, registered boolean, km numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  -- markets (1 Dec): released times of p_market studios only (default 'mad').
  with mk as (select m.name, m.country_code from mc_market(p_market) m),
  centre as (select lat, lon from mc_area_centre(p_area, p_market) limit 1),
  terms as (select coalesce(mc_want_terms(p_want), '{}'::text[]) as t),
  live as (
    select s.*, (extract(epoch from (s.end_at - s.start_at)) / 60)::int as mins
      from released_slots s
     cross join terms tm
     where (s.status = 'released' or (s.status = 'held' and s.held_until < now()))
       and s.confirm_mode = 'instant' and s.is_test = coalesce(p_test, false)
       and s.start_at >= p_from and s.start_at < p_to
       -- Room for the 10 minute hold and the name question (review, 17 Oct).
       and s.expires_at > now() + interval '15 minutes'
       and (p_exclude is null or not (s.partner_id = any(p_exclude)))
       and (s.service is null or s.service = any(tm.t))
       and not exists (select 1 from released_slots o
                        where o.partner_id = s.partner_id and o.seat = s.seat and o.id <> s.id and o.status = 'booked'
                          and o.start_at < s.end_at and s.start_at < o.end_at)
  ),
  fit as (
    select l.id, l.partner_id, l.start_at, l.end_at, l.mins, l.seat, l.price_eur, l.discount_pct,
           p.business_name, p.slug, coalesce(p.neighbourhood, p.city, (select name from mk)) as area, p.address, p.status as pstatus,
           mc_wa_number(coalesce(p.whatsapp, p.phone), (select country_code from mk)) as wa,
           mc_km(c.lat, c.lon, p.latitude, p.longitude) as km,
           lower(coalesce(p.city, '')) as city_l,
           c.lat is not null as centre_known,
           p.latitude is not null and p.longitude is not null as has_ll,
           p.neighbourhood as hood
      from live l
      join partners p on p.id = l.partner_id and p.market = p_market
      left join centre c on true
     where l.mins = coalesce(p_minutes, 60)
       and p.opted_out_at is null and coalesce(p.status, '') not in ('suspended', 'archived')
       -- Review (17 Oct): an email address is required. The confirmation's
       -- email is the one channel sure to carry the client's phone and the
       -- 15 minute reject link: outside the studio's 24 hour WhatsApp window
       -- the aviso_centro_v1 fallback carries neither. Until the T3 template
       -- (hueco_reservado_v1) exists, a WhatsApp-only studio is not offered.
       and coalesce(p.booking_email, p.email, '') like '%_@_%.%'
  ),
  -- Review fix (socios, 17 Oct): a studio with no map position (a new one
  -- approved from /socios) used to match any area through "city Madrid", so
  -- the 12 km check never applied to it. Now it matches only a customer who
  -- names its neighbourhood. The city fallback stays for a customer whose
  -- area has no known centre, as before.
  near as (
    select distinct on (f.partner_id) f.*
      from fit f
     where p_area is null or btrim(p_area) = ''
        or (f.km is not null and f.km <= 12)
        or (f.centre_known and not f.has_ll and f.hood is not null and btrim(f.hood) <> ''
            and (f.hood ilike '%' || btrim(p_area) || '%' or btrim(p_area) ilike '%' || f.hood || '%'))
        or (not f.centre_known and (f.area ilike '%' || p_area || '%' or f.city_l like '%' || (select lower(name) from mk) || '%'))
     order by f.partner_id, f.start_at, f.seat
  )
  select n.id, n.partner_id, n.business_name, n.slug, n.area, n.address, n.wa, n.start_at, n.end_at, n.mins, n.seat,
         n.price_eur, n.discount_pct, lp.price, (coalesce(n.pstatus, '') = 'active' and rc.n >= 5), n.km
    from near n
    left join lateral (
      select ps.price from partner_services ps
       where ps.partner_id = n.partner_id and ps.is_active and ps.price > 0
       order by abs(coalesce(ps.duration, 60) - coalesce(p_minutes, 60)), ps.price
       limit 1
    ) lp on true
    left join lateral (
      select count(*) as n from partner_services ms where ms.partner_id = n.partner_id and ms.is_active and ms.price > 0
    ) rc on true
   -- Review fix (socios, 17 Oct): every offer carries a price, so a time with
   -- neither the studio's typed price nor a listed one is never offered.
   where coalesce(n.price_eur, lp.price) is not null
   order by n.km nulls last, coalesce(n.price_eur, lp.price, 999), n.start_at
   limit greatest(1, least(coalesce(p_limit, 3), 6));
$function$;

CREATE FUNCTION public.mc_parse_when(p_day text, p_time text, p_ref timestamp with time zone DEFAULT now(), p_tz text DEFAULT 'Europe/Madrid'::text)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 STABLE
AS $function$
-- markets (1 Dec, review H7): "today", "tomorrow", weekdays and dates are read
-- in p_tz, the customer's city, and the result is that local time. On 30 Nov
-- this was always Madrid, so from 00:00 to 07:00 in Manila "today" was
-- Madrid's yesterday. With the default 'Europe/Madrid' nothing changes.
declare
  d text := translate(lower(coalesce(p_day, '')), 'áéíóúñ', 'aeioun');
  t text := lower(coalesce(p_time, ''));
  ref_local timestamp := (p_ref at time zone p_tz);
  today date := ref_local::date;
  the_date date;
  hh int; mi int := 0; ap text;
  m text[];
  dow int; want int; mon int; dd int; c date;
begin
  if p_tz is null then return null; end if;
  m := regexp_match(t, '(\d{1,2})(?:[:.h](\d{2}))?\s*(am|pm)?');
  if m is null then
    m := regexp_match(d, '\((\d{1,2})-\d{1,2}\)');
    if m is null then return null; end if;
  end if;
  hh := m[1]::int; mi := coalesce(nullif(m[2], ''), '0')::int; ap := m[3];
  if ap = 'pm' and hh < 12 then hh := hh + 12; end if;
  if ap = 'am' and hh = 12 then hh := 0; end if;
  if hh > 23 or mi > 59 then return null; end if;
  -- a time band in the day text ("evening (18-21)") is not a date
  d := regexp_replace(d, '\(\s*\d{1,2}\s*-\s*\d{1,2}\s*\)', ' ', 'g');

  if d ~ '^\d{4}-\d{2}-\d{2}' then
    the_date := substr(d, 1, 10)::date;
  elsif d ~ '\m(today|hoy)\M' then
    the_date := today;
  elsif d ~ '\m(tomorrow|manana)\M' then
    the_date := today + 1;
  else
    m := regexp_match(d, '\m(\d{1,2})\s*(?:de\s+)?(jan|ene|feb|mar|apr|abr|may|jun|jul|aug|ago|sep|set|oct|nov|dec|dic)');
    if m is null then
      m := regexp_match(d, '\m(jan|ene|feb|mar|apr|abr|may|jun|jul|aug|ago|sep|set|oct|nov|dec|dic)[a-z]*\.?\s+(\d{1,2})\M');
      if m is not null then m := array[m[2], m[1]]; end if;
    end if;
    if m is not null then
      dd := m[1]::int;
      mon := case m[2] when 'jan' then 1 when 'ene' then 1 when 'feb' then 2 when 'mar' then 3 when 'apr' then 4 when 'abr' then 4
        when 'may' then 5 when 'jun' then 6 when 'jul' then 7 when 'aug' then 8 when 'ago' then 8 when 'sep' then 9 when 'set' then 9
        when 'oct' then 10 when 'nov' then 11 when 'dec' then 12 when 'dic' then 12 end;
      begin the_date := make_date(extract(year from today)::int, mon, dd); exception when others then return null; end;
      if the_date < today - 7 then the_date := (the_date + interval '1 year')::date; end if;
    else
      m := regexp_match(d, '\m(\d{1,2})[/-](\d{1,2})\M');
      if m is not null then
        begin the_date := make_date(extract(year from today)::int, m[2]::int, m[1]::int); exception when others then return null; end;
        if the_date < today - 7 then the_date := (the_date + interval '1 year')::date; end if;
      else
        want := case
          when d ~ '\m(monday|mon|lunes|lun)\M' then 1
          when d ~ '\m(tuesday|tue|tues|martes)\M' then 2
          when d ~ '\m(wednesday|wed|miercoles|mie)\M' then 3
          when d ~ '\m(thursday|thu|thur|thurs|jueves|jue)\M' then 4
          when d ~ '\m(friday|fri|viernes|vie)\M' then 5
          when d ~ '\m(saturday|sat|sabado|sab)\M' then 6
          when d ~ '\m(sunday|sun|domingo|dom)\M' then 0
          else null end;
        if want is null then return null; end if;
        dow := extract(dow from today)::int;
        the_date := today + ((want - dow + 7) % 7);
        m := regexp_match(d, '\m(monday|mon|lunes|lun|tuesday|tue|tues|martes|wednesday|wed|miercoles|mie|thursday|thu|thur|thurs|jueves|jue|friday|fri|viernes|vie|saturday|sat|sabado|sab|sunday|sun|domingo|dom)[a-z]*,?\s+(\d{1,2})\M');
        if m is not null then
          dd := m[2]::int;
          c := today - 7;
          while c <= today + 45 loop
            if extract(day from c)::int = dd then the_date := c; exit; end if;
            c := c + 1;
          end loop;
        elsif d ~ 'next week' then
          the_date := the_date + 7;
        end if;
      end if;
    end if;
  end if;
  if the_date is null then return null; end if;
  return (the_date + make_time(hh, mi, 0)) at time zone p_tz;
end $function$;

-- Grants and owners: each new function gets exactly the old one's.
do $acl$
declare
  r record;
  a record;
  v_acl aclitem[];
  v_owner text;
begin
  for r in select * from (values
      ('public.dispatch_candidates(text,text,integer)', 'public.dispatch_candidates(text,text,integer,text)'),
      ('public.match_studios(text,text,uuid,integer)', 'public.match_studios(text,text,uuid,integer,text)'),
      ('public.offer_studios(text,text,integer)', 'public.offer_studios(text,text,integer,text)'),
      ('public.released_offers(timestamp with time zone,timestamp with time zone,text,text,boolean,integer,uuid[],integer)',
       'public.released_offers(timestamp with time zone,timestamp with time zone,text,text,boolean,integer,uuid[],integer,text)'),
      ('public.cheapest_candidates(integer)', 'public.cheapest_candidates(integer,text)'),
      ('public.mc_area_centre(text)', 'public.mc_area_centre(text,text)'),
      ('public.nearest_area(double precision,double precision)', 'public.nearest_area(double precision,double precision,text)'),
      ('public.mc_wa_number(text)', 'public.mc_wa_number(text,text)'),
      ('public.mc_parse_when(text,text,timestamp with time zone)', 'public.mc_parse_when(text,text,timestamp with time zone,text)')) as x(old_sig, new_sig)
  loop
    select b.acl, b.owner into v_acl, v_owner
      from public.markets_rollback_20261201 b where b.kind = 'function' and b.name = r.old_sig;
    if not found then raise exception 'no saved definition for %', r.old_sig; end if;
    execute format('alter function %s owner to %I', r.new_sig, v_owner);
    execute format('revoke all on function %s from public, anon, authenticated, service_role', r.new_sig);
    if v_acl is null then
      execute format('grant execute on function %s to public', r.new_sig);
    else
      for a in select e.grantee, e.privilege_type from aclexplode(v_acl) e loop
        if a.privilege_type = 'EXECUTE' then
          if a.grantee = 0 then
            execute format('grant execute on function %s to public', r.new_sig);
          else
            execute format('grant execute on function %s to %I', r.new_sig, (select rolname from pg_roles where oid = a.grantee));
          end if;
        end if;
      end loop;
    end if;
  end loop;
end
$acl$;

-- Same signatures, replaced in place (grants kept) ---------------------------------
CREATE OR REPLACE FUNCTION public.mc_set_confirmed_start()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  if new.stage = 'confirmed' and (
       tg_op = 'INSERT' or new.confirmed_start is null
       or new.confirmed_day is distinct from old.confirmed_day
       or new.confirmed_time is distinct from old.confirmed_time
       or old.stage is distinct from 'confirmed') then
    -- markets (1 Dec, review H7): the day and time are read in the request's
    -- own city (Madrid for every row before Manila).
    new.confirmed_start := public.mc_parse_when(coalesce(new.confirmed_day, new.day1), coalesce(new.confirmed_time, new.time1), now(),
      coalesce((select m.tz from public.mc_market(new.market) m), 'Europe/Madrid'));
    if tg_op = 'UPDATE' and (old.stage is distinct from 'confirmed'
       or new.confirmed_day is distinct from old.confirmed_day
       or new.confirmed_time is distinct from old.confirmed_time) then
      new.reconfirm_sent_at := null; new.reconfirmed_at := null; new.studio_warned_at := null;
      new.arrival_asked_at := null; new.arrival_status := null; new.customer_flag := null; new.customer_pinged_at := null;
    end if;
  end if;
  return new;
end $function$;

-- 6. Fees (review H5): a studio outside Madrid is charged 0 until Jordan sets
-- its market's fee (TODO(jordan)), and is never invoiced by the Madrid run.
CREATE OR REPLACE VIEW public.mc_booking_ledger WITH (security_invoker = true) AS
 WITH src AS (
         SELECT b.id,
            b.client_name,
            b.client_email,
            b.client_phone,
            b.spa_name,
            b.massage_type,
            b.booking_date,
            b.booking_time,
            b.duration,
            b.pressure,
            b.focus_areas,
            b.add_ons,
            b.notes,
            b.status,
            b.booking_ref,
            b.studio_id,
            b.customer_id,
            b.partner_id,
            b.therapist_id,
            b.service_id,
            b.start_at,
            b.end_at,
            b.price,
            b.deposit_amount,
            b.commission,
            b.health_notes,
            b.contraindications,
            b.medications,
            b.allergies,
            b.is_pregnant,
            b.is_first_visit,
            b.created_at,
            b.reason_for_visit,
            b.avoid_areas,
            b.client_preferences,
            b.user_id,
            b.action_token,
            b.lang,
            b.comfort_prefs,
            b.review_requested_at,
            b.reviewed_at,
            b.marketing_opt_in,
            b.marketing_opt_in_at,
            b.completed_at,
            b.no_show_at,
            b.completed_source,
            b.attendance_requested_at,
            b.source_referrer,
            b.source_landing,
            b.is_test,
            b.reminder_24h_sent_at,
            b.reminder_3h_sent_at,
            b.invoice_id,
            r.first_name AS r_first_name,
            r.service_name AS r_service_name,
            r.price AS r_price,
            r.confirmed_start AS r_confirmed_start,
            r.no_show_at AS r_no_show_at,
            r.arrival_status AS r_arrival_status,
            r.stage AS r_stage,
            COALESCE(NULLIF(regexp_replace(regexp_replace(COALESCE(b.client_phone, ''::text), '\D'::text, ''::text, 'g'::text), '^00'::text, ''::text), ''::text), regexp_replace(regexp_replace(COALESCE(r.client_phone, ''::text), '\D'::text, ''::text, 'g'::text), '^00'::text, ''::text)) AS phone_digits,
            COALESCE(NULLIF(lower(TRIM(BOTH FROM b.client_email)), ''::text), lower(TRIM(BOTH FROM COALESCE(r.contact_email, ''::text)))) AS cust_email
           FROM bookings b
             LEFT JOIN whatsapp_requests r ON b.booking_ref = ('wa-'::text || r.id::text)
          WHERE COALESCE(b.is_test, false) = false
        ), base AS (
         SELECT s_1.id AS booking_id,
            s_1.partner_id,
            p.business_name,
            COALESCE(s_1.client_name, s_1.r_first_name) AS client_name,
            COALESCE(s_1.massage_type, s_1.r_service_name) AS service,
            COALESCE(s_1.start_at, s_1.r_confirmed_start,
                CASE
                    WHEN s_1.booking_date ~ '^\d{4}-\d{2}-\d{2}$'::text THEN ((((s_1.booking_date || ' '::text) ||
                    CASE
                        WHEN s_1.booking_time ~ '^\d{1,2}:\d{2}'::text THEN "substring"(s_1.booking_time, '^\d{1,2}:\d{2}'::text)
                        ELSE '12:00'::text
                    END)::timestamp without time zone) AT TIME ZONE 'Europe/Madrid'::text)
                    ELSE NULL::timestamp with time zone
                END, s_1.completed_at, s_1.created_at) AS start_at,
            COALESCE(s_1.price, s_1.r_price) AS price,
                CASE
                    WHEN s_1.no_show_at IS NOT NULL OR s_1.r_no_show_at IS NOT NULL OR s_1.r_arrival_status = 'no_show'::text THEN 'no_show'::text
                    WHEN s_1.status = 'cancelled'::text OR s_1.r_stage = 'cancelled'::text THEN 'cancelled'::text
                    WHEN s_1.completed_at IS NOT NULL OR s_1.r_arrival_status = 'arrived'::text THEN 'completed'::text
                    WHEN COALESCE(s_1.start_at, s_1.r_confirmed_start) > now() THEN 'upcoming'::text
                    ELSE 'to_confirm'::text
                END AS attendance,
            p.fee_eur,
            p.fee_pct,
            s_1.invoice_id,
            s_1.commission,
                CASE
                    WHEN s_1.phone_digits ~ '^(\d)\1+$'::text THEN ''::text
                    WHEN length(s_1.phone_digits) = 9 AND s_1.phone_digits ~ '^[6789]'::text THEN '34'::text || s_1.phone_digits
                    ELSE s_1.phone_digits
                END AS cust_phone,
            s_1.cust_email,
            p.market AS partner_market
           FROM src s_1
             JOIN partners p ON p.id = s_1.partner_id
          WHERE s_1.cust_email !~ '(@massageclub\.io|@(example|test|testing)\.com|@placeholder\.local)$'::text AND s_1.cust_email !~ '\+(mctest|uitest)'::text AND (s_1.cust_email <> ALL (ARRAY['jordanjayhays@gmail.com'::text, 'jordan.hays@student.ie.edu'::text, 'jordan@niahconnect.com'::text, 'cata.waack@gmail.com'::text, 'elon_yilong@student.ie.edu'::text])) AND (s_1.phone_digits <> ALL (ARRAY['15622355063'::text, '34612474827'::text, '17867276503'::text])) AND s_1.phone_digits !~ '^86\d*997$'::text AND COALESCE(s_1.client_name, s_1.r_first_name, ''::text) !~* '(\mtest|prueba)'::text
        ), visits AS (
         SELECT x.booking_id,
            x.partner_id,
            x.business_name,
            x.client_name,
            x.service,
            x.start_at,
            x.price,
            x.attendance,
            x.fee_eur,
            x.fee_pct,
            x.invoice_id,
            x.commission,
            x.cust_phone,
            x.cust_email,
            x.partner_market,
            NOT (EXISTS ( SELECT 1
                   FROM base y
                  WHERE y.partner_id = x.partner_id AND y.booking_id <> x.booking_id AND (y.invoice_id IS NOT NULL OR y.attendance = 'completed'::text AND (y.start_at < x.start_at OR y.start_at = x.start_at AND y.booking_id < x.booking_id)) AND (length(x.cust_phone) >= 8 AND y.cust_phone = x.cust_phone OR x.cust_email ~~ '%@%'::text AND y.cust_email = x.cust_email))) AS first_visit
           FROM base x
        )
 SELECT v.booking_id,
    v.partner_id,
    v.business_name,
    v.client_name,
    v.service,
    v.start_at,
    v.price,
    v.attendance,
        CASE
            WHEN v.invoice_id IS NOT NULL THEN COALESCE(v.commission, 0::numeric)
            WHEN v.partner_market <> 'mad'::text THEN 0.00
            WHEN (v.start_at AT TIME ZONE 'Europe/Madrid'::text)::date < s.fees_from THEN 0.00
            ELSE round(COALESCE(v.fee_eur,
            CASE
                WHEN v.fee_pct IS NOT NULL AND v.price IS NOT NULL THEN v.price * v.fee_pct / 100::numeric
                ELSE NULL::numeric
            END, s.default_fee_eur), 2)
        END AS fee,
    v.invoice_id,
    v.first_visit
   FROM visits v
     CROSS JOIN ( SELECT billing_settings.default_fee_eur,
            billing_settings.fees_from
           FROM billing_settings
          WHERE billing_settings.id = 1) s;

CREATE OR REPLACE FUNCTION public.generate_monthly_invoices(p_month date DEFAULT ((date_trunc('month'::text, (now() AT TIME ZONE 'Europe/Madrid'::text)) - '1 mon'::interval))::date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_start date := date_trunc('month', p_month)::date;
  v_end date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  v_set record;
  v_partner record;
  v_lines jsonb;
  v_sub numeric;
  v_id bigint;
  v_seq int;
  v_made int := 0;
begin
  perform pg_advisory_xact_lock(hashtext('mc_invoice_numbers'));
  select * into v_set from billing_settings where id = 1;
  for v_partner in
    select distinct l.partner_id
    from mc_booking_ledger l
    where l.attendance = 'completed' and l.invoice_id is null and l.fee > 0
      and (l.start_at at time zone 'Europe/Madrid')::date <= v_end
      and not exists (select 1 from studio_invoices i where i.partner_id = l.partner_id and i.period_start = v_start)
      -- markets (1 Dec, review H5): this run bills Madrid studios in EUR with
      -- Spanish VAT; a studio of another market is never on it.
      and exists (select 1 from partners mp where mp.id = l.partner_id and mp.market = 'mad')
  loop
    select jsonb_agg(jsonb_build_object(
             'booking_id', l.booking_id,
             'date', to_char(l.start_at at time zone 'Europe/Madrid', 'YYYY-MM-DD HH24:MI'),
             'client', l.client_name,
             'service', l.service,
             'price', l.price,
             'fee', l.fee) order by l.start_at, l.booking_id),
           coalesce(sum(l.fee), 0)
      into v_lines, v_sub
    from mc_booking_ledger l
    where l.partner_id = v_partner.partner_id and l.attendance = 'completed' and l.invoice_id is null and l.fee > 0
      and (l.start_at at time zone 'Europe/Madrid')::date <= v_end;

    select coalesce(max((regexp_match(number, '(\d+)$'))[1]::int), 0) + 1 into v_seq
      from studio_invoices
     where number like v_set.invoice_prefix || '-' || to_char(now(), 'YYYY') || '-%';

    insert into studio_invoices (number, partner_id, period_start, period_end, lines, subtotal, vat_rate, vat, total, issued_on, due_on)
    values (v_set.invoice_prefix || '-' || to_char(now(), 'YYYY') || '-' || lpad(v_seq::text, 4, '0'),
            v_partner.partner_id, v_start, v_end, v_lines, v_sub, v_set.vat_rate,
            round(v_sub * v_set.vat_rate / 100, 2), round(v_sub * (1 + v_set.vat_rate / 100), 2),
            (now() at time zone 'Europe/Madrid')::date,
            (now() at time zone 'Europe/Madrid')::date + v_set.payment_days)
    returning id into v_id;

    update bookings b set invoice_id = v_id,
           commission = (v->>'fee')::numeric
      from jsonb_array_elements(v_lines) v
     where b.id::text = v->>'booking_id';
    v_made := v_made + 1;
  end loop;
  return v_made;
end;
$function$;

-- Reminders (review H7): this reads booking_date/booking_time as Madrid time,
-- so a Manila booking would be reminded hours late. Madrid bookings only,
-- until reminders are per market. Fed to the booking-reminders cron.
CREATE OR REPLACE FUNCTION public.bookings_needing_reminders()
 RETURNS TABLE(booking_id bigint, kind text)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with b as (
    select id,
      ((booking_date::text || ' ' || booking_time::text)::timestamp at time zone 'Europe/Madrid') as starts_at,
      reminder_24h_sent_at, reminder_3h_sent_at, created_at
    from bookings
    where status = 'confirmed'
      and market = 'mad'  -- markets (1 Dec): Madrid time below
      and coalesce(is_test, false) = false
      and client_email is not null and client_email <> ''
      and booking_date::date between current_date and current_date + 2
  )
  select id, '24h' from b
   where starts_at between now() + interval '23 hours' and now() + interval '25 hours'
     and reminder_24h_sent_at is null
  union all
  select id, '3h' from b
   where starts_at between now() + interval '150 minutes' and now() + interval '210 minutes'
     and reminder_3h_sent_at is null
     and created_at < now() - interval '90 minutes';
$function$;

-- 7. Marketing answers given under a Messenger PSID count (review H2) ------------
CREATE OR REPLACE VIEW public.marketing_status WITH (security_invoker = true) AS
 WITH keyed AS (
         SELECT 'email'::text AS kind,
            m.email AS contact,
            m.action,
            m.created_at,
            m.id,
            m.source,
            m.wording_lang
           FROM marketing_optins m
          WHERE COALESCE(m.email, ''::text) <> ''::text
        UNION ALL
         SELECT 'phone'::text AS kind,
            m.phone AS contact,
            m.action,
            m.created_at,
            m.id,
            m.source,
            m.wording_lang
           FROM marketing_optins m
          WHERE COALESCE(m.phone, ''::text) <> ''::text
        UNION ALL
         SELECT 'psid'::text AS kind,
            m.psid AS contact,
            m.action,
            m.created_at,
            m.id,
            m.source,
            m.wording_lang
           FROM marketing_optins m
          WHERE COALESCE(m.psid, ''::text) <> ''::text
        )
 SELECT DISTINCT ON (kind, contact) kind,
    contact,
    action,
    created_at AS answered_at,
    source,
    wording_lang,
    id AS optin_id
   FROM keyed
  ORDER BY kind, contact, created_at DESC, id DESC;

-- 8. The public key writes Madrid rows only (review, 30 Nov) --------------------
-- Live, anon and authenticated may insert any whatsapp_requests row (WITH
-- CHECK true) and any pending booking; the table grants cover the new
-- columns. Now neither can create a Manila row, a Messenger row or a PSID:
-- only service-role code can. RLS checks the row after the BEFORE triggers,
-- so a booking at a Manila studio (trg_mc_booking_market sets mnl) is refused
-- too. Every Madrid insert passes exactly as before (it takes the defaults).
alter policy "anyone can log a whatsapp request" on public.whatsapp_requests
  with check (market = 'mad'::text and coalesce(channel, ''::text) <> 'messenger'::text and customer_psid is null);
alter policy bookings_public_insert on public.bookings
  with check (((status is null) or (status = 'pending'::text)) and market = 'mad'::text);

-- 9. A city that is off is parked (review H1, the cron half, 30 Nov) ------------
-- stuck-booking-rescue, the dispatch sweep, wa-bot's watchdog and settle,
-- booking-guard, review-request and attendance-request all pick requests by
-- stage, and only some of them know about markets yet. While a market's
-- enabled is false (TODO(jordan): Manila goes live only at P5) its requests
-- may only be created at, or moved to, awaiting_dispatch, cancelled or
-- dismissed, stages no cron selects. Checked on INSERT and when the stage or
-- the market changes; other updates to such a row pass. AFTER, so every
-- BEFORE trigger has had its say, and WHEN market <> 'mad', so a Madrid row
-- never calls it.
create function public.mc_request_market_parked()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if tg_op = 'UPDATE' and new.stage is not distinct from old.stage and new.market is not distinct from old.market then
    return null;
  end if;
  if not coalesce((select m.enabled from public.markets m where m.code = new.market), false)
     and new.stage not in ('awaiting_dispatch', 'cancelled', 'dismissed') then
    raise exception 'whatsapp_requests #%: market % is not enabled, so its requests stay at stage awaiting_dispatch (or cancelled, dismissed), not %',
      new.id, new.market, new.stage using errcode = 'check_violation';
  end if;
  return null;
end $function$;
revoke all on function public.mc_request_market_parked() from public, anon, authenticated;
revoke all on function public.mc_booking_market() from public, anon, authenticated;
create trigger trg_mc_request_market_parked after insert or update on public.whatsapp_requests
  for each row when (new.market <> 'mad'::text) execute function public.mc_request_market_parked();

-- 10. Checks before commit -----------------------------------------------------------
do $check$
declare
  v_n int;
begin
  select count(*) into v_n from pg_proc
   where pronamespace = 'public'::regnamespace
     and proname in ('dispatch_candidates', 'match_studios', 'offer_studios', 'released_offers', 'cheapest_candidates',
                     'mc_area_centre', 'nearest_area', 'mc_wa_number', 'mc_parse_when');
  if v_n <> 9 then raise exception 'expected exactly 9 functions (one signature each), found %', v_n; end if;
  select count(*) into v_n from pg_trigger t join pg_class c on c.oid = t.tgrelid
   where c.relnamespace = 'public'::regnamespace and not t.tgisinternal
     and t.tgname in ('whatsapp-request-alert', 'whatsapp-request-customer-ack', 'whatsapp-request-studio-ask', 'studio-email')
     and pg_get_triggerdef(t.oid) like '% WHEN ((new.market = ''mad''::text)) %';
  if v_n <> 4 then raise exception 'expected 4 market-gated triggers, found %', v_n; end if;
  if (select count(*) from public.partners where market <> 'mad') > 0
     or (select count(*) from public.whatsapp_requests where market <> 'mad' or channel is not null) > 0 then
    raise exception 'existing rows did not take the Madrid defaults';
  end if;
  if (select count(*) from pg_policy p where (p.polrelid, p.polname) in
        (('public.whatsapp_requests'::regclass, 'anyone can log a whatsapp request'), ('public.bookings'::regclass, 'bookings_public_insert'))
        and pg_get_expr(p.polwithcheck, p.polrelid) like '%market = ''mad''::text%') <> 2 then
    raise exception 'expected the two INSERT policies to require market mad';
  end if;
  if to_regprocedure('public.mc_request_market_parked()') is null
     or not exists (select 1 from pg_trigger where tgname = 'trg_mc_request_market_parked' and tgrelid = 'public.whatsapp_requests'::regclass) then
    raise exception 'trg_mc_request_market_parked is missing';
  end if;
  if public.mc_wa_number('+34 612 345 678') is distinct from '34612345678'
     or public.mc_wa_number('+63 917 123 4567', '63') is distinct from '639171234567' then
    raise exception 'mc_wa_number smoke check failed';
  end if;
end
$check$;

notify pgrst, 'reload schema';

commit;

-- =============================================================================
-- DOWN (rollback). The migration tool never runs this. To roll back: copy the
-- lines between DOWN-BEGIN and DOWN-END, remove the leading "-- ", and run
-- them as one script. It puts back the exact definitions and grants saved in
-- markets_rollback_20261201 when the migration ran, removes the WHEN from the
-- four triggers (rebuilt from their own definition again), restores the five
-- constraints as saved (whatsapp_requests_reachable keeps its NOT VALID) and
-- the two INSERT policies' WITH CHECK as saved, and
-- drops what the migration added. It refuses while any row belongs to a
-- market other than 'mad': those rows would turn into Madrid rows and fire
-- Madrid flows. Madrid itself needs no rollback (plan P5: P1 only adds).
-- tests/markets_db_check.sh runs this block and checks every definition is
-- back byte for byte.
-- DOWN-BEGIN
-- begin;
-- set local lock_timeout = '5s';
-- set local search_path = "$user", public, extensions;
-- -- The saved bodies call each other; create them in any order (as pg_dump does).
-- set local check_function_bodies = off;
-- do $down$
-- declare
--   r record;
--   a record;
--   v_def text;
--   v_new text;
--   v_n int := 0;
-- begin
--   if exists (select 1 from public.partners where market <> 'mad')
--      or exists (select 1 from public.whatsapp_requests where market <> 'mad')
--      or exists (select 1 from public.marketing_optins where market <> 'mad')
--      or exists (select 1 from public.bookings where market <> 'mad') then
--     raise exception 'rollback refused: rows outside Madrid exist; move or delete them first';
--   end if;
--
--   -- Functions: the new signatures out, the saved ones back with their grants.
--   drop function public.dispatch_candidates(text, text, integer, text);
--   drop function public.match_studios(text, text, uuid, integer, text);
--   drop function public.offer_studios(text, text, integer, text);
--   drop function public.released_offers(timestamp with time zone, timestamp with time zone, text, text, boolean, integer, uuid[], integer, text);
--   drop function public.cheapest_candidates(integer, text);
--   drop function public.mc_area_centre(text, text);
--   drop function public.nearest_area(double precision, double precision, text);
--   drop function public.mc_wa_number(text, text);
--   drop function public.mc_parse_when(text, text, timestamp with time zone, text);
--   for r in select * from public.markets_rollback_20261201 where kind = 'function' order by name loop
--     execute r.definition;
--     execute format('alter function %s owner to %I', r.name, r.owner);
--     execute format('revoke all on function %s from public, anon, authenticated, service_role', r.name);
--     if r.acl is null then
--       execute format('grant execute on function %s to public', r.name);
--     else
--       for a in select e.grantee, e.privilege_type from aclexplode(r.acl) e loop
--         if a.privilege_type = 'EXECUTE' then
--           if a.grantee = 0 then execute format('grant execute on function %s to public', r.name);
--           else execute format('grant execute on function %s to %I', r.name, (select rolname from pg_roles where oid = a.grantee));
--           end if;
--         end if;
--       end loop;
--     end if;
--   end loop;
--
--   -- Views: the saved definitions (CREATE OR REPLACE keeps their grants).
--   for r in select * from public.markets_rollback_20261201 where kind = 'view' loop
--     execute format('create or replace view %s with (%s) as %s', r.name,
--       coalesce(array_to_string(r.options, ', '), 'security_invoker = true'), rtrim(r.definition, E'; \n'));
--   end loop;
--
--   -- Triggers: the WHEN clause removed, everything else as it is.
--   for r in
--     select t.oid, t.tgname, t.tgenabled, c.relname
--       from pg_trigger t join pg_class c on c.oid = t.tgrelid
--      where c.relnamespace = 'public'::regnamespace and not t.tgisinternal
--        and ((c.relname = 'whatsapp_requests' and t.tgname in ('whatsapp-request-alert', 'whatsapp-request-customer-ack', 'whatsapp-request-studio-ask'))
--          or (c.relname = 'bookings' and t.tgname = 'studio-email'))
--   loop
--     v_def := pg_get_triggerdef(r.oid);
--     v_new := replace(v_def, ' WHEN ((new.market = ''mad''::text))', '');
--     if v_new = v_def then raise exception 'trigger % is not market-gated as expected', r.tgname; end if;
--     execute format('drop trigger %I on public.%I', r.tgname, r.relname);
--     execute v_new;
--     if r.tgenabled <> 'O' then
--       execute format('alter table public.%I %s trigger %I', r.relname,
--         case r.tgenabled when 'D' then 'disable' when 'A' then 'enable always' when 'R' then 'enable replica' end, r.tgname);
--     end if;
--     v_n := v_n + 1;
--   end loop;
--   if v_n <> 4 then raise exception 'expected 4 triggers, found %', v_n; end if;
--
--   -- Constraints: the saved definitions (a NOT VALID one stays NOT VALID).
--   alter table public.whatsapp_requests drop constraint whatsapp_requests_messenger_chk;
--   alter table public.marketing_optins drop constraint marketing_optins_psid_chk;
--   for r in select * from public.markets_rollback_20261201 where kind = 'constraint' loop
--     execute format('alter table %s drop constraint %I', r.tbl, r.name);
--     execute format('alter table %s add constraint %I %s', r.tbl, r.name, r.definition);
--   end loop;
--
--   -- Policies: the saved WITH CHECK.
--   for r in select * from public.markets_rollback_20261201 where kind = 'policy' loop
--     execute format('alter policy %I on %s with check (%s)', r.name, r.tbl, r.definition);
--   end loop;
--
--   -- What the migration added.
--   drop trigger trg_mc_request_market_parked on public.whatsapp_requests;
--   drop function public.mc_request_market_parked();
--   drop trigger trg_mc_booking_market on public.bookings;
--   drop function public.mc_booking_market();
--   alter table public.bookings drop column market;
--   alter table public.marketing_optins drop column psid, drop column market;
--   alter table public.whatsapp_requests drop column customer_psid, drop column channel, drop column market;
--   alter table public.partners drop column market;
--   drop function public.mc_market(text);
--   drop table public.markets;
--   drop table public.markets_rollback_20261201;
-- end
-- $down$;
-- notify pgrst, 'reload schema';
-- commit;
-- DOWN-END

-- tests/markets/schema_pre.sql
--
-- A throwaway copy of the parts of the live schema (Supabase project
-- jglftdstrowwckwqmpue) that migration 20261201_markets.sql touches, as read
-- on 30 Nov 2026 with SELECT-only queries (pg_get_functiondef,
-- pg_get_triggerdef, pg_get_constraintdef, information_schema). Only for
-- tests/markets_db_check.sh, which runs it on a local PostgreSQL. Never run
-- this against the live database.
--
-- Function bodies are copied verbatim: the check script compares md5(prosrc)
-- of each one with the live value, so a copy that drifted is reported.
-- Stubbed: supabase_functions.http_request (records each call in
-- supabase_functions.calls instead of sending HTTP), the two UPDATE trigger
-- functions on whatsapp_requests (record the call), and the HTTP triggers'
-- Authorization header (a placeholder: the live one carries a key).
-- Tables carry only the columns the touched functions, views and triggers read.

\set ON_ERROR_STOP 1
set client_min_messages = warning;

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin noinherit bypassrls; end if;
end $$;

create schema if not exists extensions;
create extension if not exists unaccent with schema extensions;
create extension if not exists pgcrypto with schema extensions;
grant usage on schema extensions to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
do $$ begin execute format('alter database %I set search_path = "$user", public, extensions', current_database()); end $$;
set search_path = "$user", public, extensions;
set timezone = 'UTC';

-- HTTP trigger stub ------------------------------------------------------------
create schema if not exists supabase_functions;
create table supabase_functions.calls (
  id serial primary key, at timestamptz not null default clock_timestamp(),
  tbl text, op text, url text, row_id text, market text);
create or replace function supabase_functions.http_request() returns trigger
language plpgsql security definer set search_path = supabase_functions, public as $$
begin
  insert into supabase_functions.calls (tbl, op, url, row_id, market)
  values (tg_table_name, tg_op, tg_argv[0], to_jsonb(new) ->> 'id', to_jsonb(new) ->> 'market');
  return new;
end $$;
grant usage on schema supabase_functions to anon, authenticated, service_role;
grant execute on function supabase_functions.http_request() to anon, authenticated, service_role;

-- Tables ---------------------------------------------------------------------------
create table public.partners (
  id uuid primary key default gen_random_uuid(),
  business_name text not null,
  email text, phone text, address text,
  city text default 'Madrid', country text default 'Spain', description text,
  latitude numeric, longitude numeric,
  timezone text default 'Europe/Madrid', currency text default 'EUR',
  status text default 'active', created_at timestamptz default now(), updated_at timestamptz default now(),
  opening_hours jsonb, capacity integer not null default 1, whatsapp text, slug text,
  google_rating numeric, google_reviews integer, outreach_status text,
  preferred_language text not null default 'es', neighbourhood text, opted_out_at timestamptz,
  venue_type text, match_boost numeric not null default 0, booking_email text, mc_discount_pct integer,
  booking_mode text not null default 'whatsapp', fee_eur numeric, fee_pct numeric,
  constraint partners_preferred_language_check check (preferred_language = any (array['es'::text, 'en'::text])),
  constraint partners_status_check check (status = any (array['pending'::text, 'active'::text, 'suspended'::text, 'archived'::text]))
);
alter table public.partners enable row level security;
revoke all on public.partners from public, anon, authenticated;
grant all on public.partners to service_role;
-- Live: anon and authenticated read partners through column grants only.
grant select (id, business_name, email, phone, address, city, country, description, latitude, longitude, timezone, currency,
  status, created_at, updated_at, opening_hours, capacity, whatsapp, slug, google_rating, google_reviews, outreach_status,
  preferred_language, neighbourhood, opted_out_at, venue_type, match_boost, mc_discount_pct, booking_mode)
  on public.partners to anon, authenticated;
create policy partners_public_read on public.partners for select to anon, authenticated using (status = 'active'::text);
create policy "public can read pending studios for claiming" on public.partners for select to anon, authenticated using (status = 'pending'::text);
create trigger notify_studio_claimed after update on public.partners for each row
  when (((old.status is distinct from new.status) and (new.status = 'active'::text)))
  execute function supabase_functions.http_request('https://example.invalid/functions/v1/notify-claim', 'POST', '{"Content-type":"application/json"}', '{}', '5000');

create table public.partner_services (
  id uuid primary key default gen_random_uuid(),
  partner_id uuid not null, name text not null, type text, duration integer default 60,
  price numeric not null, is_active boolean default true, name_en text
);
alter table public.partner_services enable row level security;
grant select on public.partner_services to anon, authenticated;
grant all on public.partner_services to service_role;
create policy services_public_read on public.partner_services for select to anon, authenticated using (true);

create table public.whatsapp_requests (
  id bigint generated by default as identity primary key,
  partner_id uuid, studio_name text not null, service_name text, price numeric,
  day1 text, time1 text, first_name text, contact_email text, message_text text,
  created_at timestamptz not null default now(), stage text not null default 'new',
  client_phone text, confirmed_day text, confirmed_time text, area text,
  confirmed_start timestamptz, reconfirm_sent_at timestamptz, reconfirmed_at timestamptz,
  customer_flag text, studio_warned_at timestamptz, arrival_asked_at timestamptz, arrival_status text,
  no_show_at timestamptz, customer_pinged_at timestamptz, therapist_gender text,
  constraint whatsapp_requests_therapist_gender_check check (therapist_gender = any (array['male'::text, 'female'::text]))
);
alter table public.whatsapp_requests add constraint whatsapp_requests_reachable check (((contact_email IS NOT NULL) OR (COALESCE(message_text, ''::text) ~~ '%Origen: whatsapp-bot%'::text) OR (COALESCE(message_text, ''::text) ~~ '%Origen: concierge sin email (Jordan)%'::text) OR ((first_name IS NULL) AND (day1 IS NULL)))) not valid;
alter table public.whatsapp_requests enable row level security;
grant all on public.whatsapp_requests to anon, authenticated, service_role;
create policy "anyone can log a whatsapp request" on public.whatsapp_requests for insert to anon, authenticated with check (true);

create table public.request_dispatch (
  id uuid primary key default gen_random_uuid(),
  request_id bigint not null references public.whatsapp_requests(id) on delete cascade,
  partner_id uuid not null references public.partners(id) on delete cascade,
  phone text not null, sent_at timestamptz, replied_at timestamptz, reply_text text,
  outcome text not null default 'pending', offered_time text, quoted_price numeric,
  customer_offer_via text,
  constraint request_dispatch_request_id_partner_id_key unique (request_id, partner_id),
  constraint request_dispatch_customer_offer_via_chk check (((customer_offer_via IS NULL) OR (customer_offer_via = ANY (ARRAY['whatsapp'::text, 'email'::text, 'email_pending'::text]))))
);
alter table public.request_dispatch enable row level security;
revoke all on public.request_dispatch from public, anon, authenticated;
grant all on public.request_dispatch to service_role;

create table public.marketing_optins (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  email text, phone text, user_id uuid,
  source text not null, booking_ref text, request_id bigint,
  channel text not null default 'email+whatsapp'::text,
  action text not null, wording text not null, wording_lang text, ip_hash text,
  constraint marketing_optins_action_chk check ((action = ANY (ARRAY['yes'::text, 'no'::text, 'withdraw'::text]))),
  constraint marketing_optins_channel_chk check ((channel = 'email+whatsapp'::text)),
  constraint marketing_optins_email_chk check (((email IS NULL) OR ((email = lower(email)) AND (POSITION(('@'::text) IN (email)) > 1)))),
  constraint marketing_optins_phone_chk check (((phone IS NULL) OR (phone ~ '^[0-9]{6,15}$'::text))),
  constraint marketing_optins_source_chk check ((source = ANY (ARRAY['go_page'::text, 'studio_booking'::text, 'studio_request'::text, 'payment'::text, 'review_page'::text, 'profile'::text, 'bot'::text, 'quiz'::text, 'unsubscribe'::text]))),
  constraint marketing_optins_who_chk check (((COALESCE(email, ''::text) <> ''::text) OR (COALESCE(phone, ''::text) <> ''::text) OR (user_id IS NOT NULL))),
  constraint marketing_optins_wording_chk check (((length(btrim(wording)) >= 1) AND (length(btrim(wording)) <= 2000)))
);
alter table public.marketing_optins enable row level security;
revoke all on public.marketing_optins from public, anon, authenticated;
grant select, insert, references, trigger on public.marketing_optins to service_role;
grant usage on sequence public.marketing_optins_id_seq to service_role;

create table public.bookings (
  id bigint generated by default as identity primary key,
  client_name text not null, client_email text, client_phone text, spa_name text not null,
  massage_type text, booking_date text not null, booking_time text not null, duration integer default 60,
  pressure text, focus_areas text[], add_ons text[], notes text, status text default 'confirmed'::text,
  booking_ref text, studio_id text, customer_id text, partner_id uuid, therapist_id uuid, service_id uuid,
  start_at timestamptz, end_at timestamptz, price numeric, deposit_amount numeric default 0, commission numeric default 0,
  health_notes text, contraindications text, medications text, allergies text,
  is_pregnant boolean default false, is_first_visit boolean default false, created_at timestamptz default now(),
  reason_for_visit text, avoid_areas text, client_preferences jsonb, user_id uuid,
  action_token uuid not null default gen_random_uuid(), lang text, comfort_prefs jsonb,
  review_requested_at timestamptz, reviewed_at timestamptz,
  marketing_opt_in boolean not null default false, marketing_opt_in_at timestamptz,
  completed_at timestamptz, no_show_at timestamptz, completed_source text, attendance_requested_at timestamptz,
  source_referrer text, source_landing text, is_test boolean not null default false,
  reminder_24h_sent_at timestamptz, reminder_3h_sent_at timestamptz, invoice_id bigint
);
alter table public.bookings enable row level security;
grant insert, update, delete, truncate, references, trigger on public.bookings to anon;
grant all on public.bookings to authenticated, service_role;
-- Live (30 Nov): the INSERT policy the migration narrows, word for word.
create policy bookings_public_insert on public.bookings for insert to anon, authenticated with check (((status IS NULL) OR (status = 'pending'::text)));
create trigger "studio-email" after insert on public.bookings for each row
  execute function supabase_functions.http_request('https://example.invalid/functions/v1/notify-booking', 'POST', '{"Content-type":"application/json"}', '{}', '5000');

create table public.released_slots (
  id uuid primary key default gen_random_uuid(),
  partner_id uuid not null, start_at timestamptz not null, end_at timestamptz not null,
  seat smallint not null default 1, service text, price_eur numeric, discount_pct smallint,
  status text not null default 'released', confirm_mode text not null default 'instant',
  source text not null default 'test', expires_at timestamptz not null, held_until timestamptz,
  is_test boolean not null default false
);
alter table public.released_slots enable row level security;
revoke all on public.released_slots from public, anon, authenticated;
grant all on public.released_slots to service_role;

create table public.billing_settings (
  id integer primary key default 1 check (id = 1),
  issuer_name text not null default 'TO FILL: legal name', issuer_tax_id text not null default 'TO FILL: tax ID',
  issuer_address text not null default 'TO FILL: address', issuer_email text not null default 'support@massageclub.io',
  iban text not null default 'TO FILL: IBAN', default_fee_eur numeric not null default 5, vat_rate numeric not null default 21,
  payment_days integer not null default 15, invoice_prefix text not null default 'MC', updated_at timestamptz not null default now(),
  fees_from date not null default '2026-12-01'
);
alter table public.billing_settings enable row level security;
insert into public.billing_settings (id, default_fee_eur, vat_rate, fees_from, invoice_prefix) values (1, 5, 21, '2027-01-01', 'MC');

create table public.studio_invoices (
  id bigserial primary key, number text, partner_id uuid not null,
  period_start date not null, period_end date not null, status text not null default 'draft',
  lines jsonb not null default '[]'::jsonb, subtotal numeric not null default 0, vat_rate numeric not null default 21,
  vat numeric not null default 0, total numeric not null default 0, issued_on date, due_on date,
  view_token text not null default encode(gen_random_bytes(12), 'hex'::text),
  sent_at timestamptz, sent_to text, paid_at timestamptz, note text, created_at timestamptz not null default now()
);
alter table public.studio_invoices enable row level security;

-- Helper functions (unchanged by the migration) --------------------------------
CREATE OR REPLACE FUNCTION public.unaccent_simple(t text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select translate(coalesce(t, ''),
    'áàäâãéèëêíìïîóòöôõúùüûñçÁÀÄÂÃÉÈËÊÍÌÏÎÓÒÖÔÕÚÙÜÛÑÇ',
    'aaaaaeeeeiiiiooooouuuuncAAAAAEEEEIIIIOOOOOUUUUNC');
$function$;

CREATE OR REPLACE FUNCTION public.mc_km(lat1 numeric, lon1 numeric, lat2 numeric, lon2 numeric)
 RETURNS numeric
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select case
    when lat1 is null or lon1 is null or lat2 is null or lon2 is null then null
    else round((111.32 * sqrt(
         power(lat2 - lat1, 2)
       + power((lon2 - lon1) * cos(radians((lat1 + lat2) / 2)), 2)
    ))::numeric, 2)
  end;
$function$;

CREATE OR REPLACE FUNCTION public.mc_want_terms(p_want text)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
AS $function$
  with w as (select lower(unaccent_simple(btrim(coalesce(p_want, '')))) as t)
  select case
    when (select t from w) = '' then array[]::text[]
    else array_remove(array[
      case when (select t from w) ~ 'thai|tailand'                    then 'thai'          end,
      case when (select t from w) ~ 'thai|tailand'                    then 'tailand'       end,
      case when (select t from w) ~ 'deep|descontractur|profund'      then 'descontractur' end,
      case when (select t from w) ~ 'deep|descontractur|profund'      then 'deep'          end,
      case when (select t from w) ~ 'deep|descontractur|sport|deport' then 'fisio'         end,
      case when (select t from w) ~ 'deep|descontractur|sport|deport' then 'osteopat'      end,
      case when (select t from w) ~ 'sport|deport'                    then 'deport'        end,
      case when (select t from w) ~ 'relax|relaj|stress|antiestres'   then 'relax'         end,
      case when (select t from w) ~ 'relax|relaj|stress|antiestres'   then 'relaj'         end,
      case when (select t from w) ~ 'stone|piedra'                    then 'piedra'        end,
      case when (select t from w) ~ 'stone|piedra'                    then 'stone'         end,
      case when (select t from w) ~ 'couple|pareja'                   then 'pareja'        end,
      case when (select t from w) ~ 'reflex'                          then 'reflex'        end,
      case when (select t from w) ~ 'aroma'                           then 'aroma'         end,
      case when (select t from w) ~ 'balin'                           then 'balin'         end,
      case when (select t from w) ~ 'shiatsu'                         then 'shiatsu'       end,
      case when (select t from w) ~ 'facial|rostro'                   then 'facial'        end,
      case when (select t from w) ~ 'embaraz|pregnan|prenatal'        then 'embaraz'       end
    ], null)
  end;
$function$;

CREATE OR REPLACE FUNCTION public.marketing_optins_no_update()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  raise exception 'marketing_optins is append-only: insert a new row instead of changing row %', old.id;
end $function$;
create trigger marketing_optins_no_update before update on public.marketing_optins for each row execute function marketing_optins_no_update();

-- Stubs for the two UPDATE triggers on whatsapp_requests: the migration must
-- never fire them (no UPDATE on existing rows).
create or replace function public.mc_sync_wa_booking_status() returns trigger
language plpgsql security definer set search_path = public as $$
begin insert into supabase_functions.calls (tbl, op, url, row_id) values (tg_table_name, 'UPDATE-stub', 'mc_sync_wa_booking_status', new.id::text); return null; end $$;
create or replace function public.mc_rotate_setup_token_on_email_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin insert into supabase_functions.calls (tbl, op, url, row_id) values (tg_table_name, 'UPDATE-stub', 'mc_rotate_setup_token', new.id::text); return new; end $$;
create trigger trg_sync_wa_booking_status after update of stage on public.whatsapp_requests for each row execute function mc_sync_wa_booking_status();
create trigger trg_mc_rotate_setup_token before update of contact_email on public.whatsapp_requests for each row execute function mc_rotate_setup_token_on_email_change();

-- The 9 functions the migration replaces, verbatim (live, 30 Nov) ----------------
CREATE OR REPLACE FUNCTION public.mc_area_centre(p_area text)
 RETURNS TABLE(lat numeric, lon numeric)
 LANGUAGE sql
 STABLE
AS $function$
  select coalesce(avg(p.latitude), 40.4168), coalesce(avg(p.longitude), -3.7038)
  from partners p
  where p.latitude is not null
    and p_area is not null and btrim(p_area) <> ''
    and (lower(coalesce(p.neighbourhood, p.city)) = lower(btrim(p_area))
      or coalesce(p.neighbourhood, p.city) ilike '%' || btrim(p_area) || '%'
      or btrim(p_area) ilike '%' || coalesce(p.neighbourhood, p.city) || '%');
$function$;

CREATE OR REPLACE FUNCTION public.mc_wa_number(raw text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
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
  end;
$function$;

CREATE OR REPLACE FUNCTION public.nearest_area(p_lat double precision, p_lng double precision)
 RETURNS text
 LANGUAGE sql
 STABLE
AS $function$
  SELECT coalesce(neighbourhood, city, 'Madrid')
  FROM partners
  WHERE latitude IS NOT NULL AND longitude IS NOT NULL
  ORDER BY power(latitude::float8 - p_lat, 2) + power(longitude::float8 - p_lng, 2)
  LIMIT 1
$function$;

CREATE OR REPLACE FUNCTION public.dispatch_candidates(p_area text DEFAULT NULL::text, p_want text DEFAULT NULL::text, p_limit integer DEFAULT 5)
 RETURNS TABLE(id uuid, business_name text, area text, wa text, km numeric, fit boolean, rank integer, widened boolean, score numeric, registered boolean)
 LANGUAGE sql
 STABLE
AS $function$
with centre as (select lat, lon from mc_area_centre(p_area)),
terms as (select mc_want_terms(p_want) as t),
no_pref as (
  select (p_area is null or btrim(p_area) = ''
    or unaccent_simple(lower(p_area)) ~ '(anywhere|any where|somewhere|cualquier|donde sea|dondequiera|no importa|me da igual|flexible|^madrid$)') as v
),
base as (
  select p.id, p.business_name,
         coalesce(p.neighbourhood, p.city) as area,
         lower(coalesce(p.city, '')) as city_l,
         mc_wa_number(coalesce(p.whatsapp, p.phone)) as wa,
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
  where coalesce(p.status, '') <> 'suspended'
    and p.opted_out_at is null
    and coalesce(p.outreach_status, '') not in ('rejected', 'bounced', 'opted_out')
    and mc_wa_number(coalesce(p.whatsapp, p.phone)) is not null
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
      or (f.km is null and (f.area ilike '%' || p_area || '%' or f.city_l like '%madrid%')))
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

CREATE OR REPLACE FUNCTION public.match_studios(p_area text DEFAULT NULL::text, p_want text DEFAULT NULL::text, p_exclude uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 3)
 RETURNS TABLE(id uuid, business_name text, slug text, area text, google_rating numeric, google_reviews integer, venue_type text, wa text, svc text, duration integer, price numeric, registered boolean, discount_pct integer)
 LANGUAGE sql
 STABLE
AS $function$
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
    WHERE p.opted_out_at IS NULL
      AND mc_wa_number(coalesce(p.whatsapp, p.phone)) IS NOT NULL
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
         coalesce(sc.neighbourhood, sc.city, 'Madrid') AS area,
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

CREATE OR REPLACE FUNCTION public.offer_studios(p_area text DEFAULT NULL::text, p_want text DEFAULT NULL::text, p_limit integer DEFAULT 3)
 RETURNS TABLE(id uuid, business_name text, slug text, area text, svc text, duration integer, price numeric, registered boolean, score numeric, km numeric)
 LANGUAGE sql
 STABLE
AS $function$
  with want as (
    select case
      when unaccent(lower(coalesce(p_want,''))) ~ '(deep tissue|descontracturante|profundo)' then 'deep'
      when unaccent(lower(coalesce(p_want,''))) ~ '(thai|tailand)'      then 'thai'
      when unaccent(lower(coalesce(p_want,''))) ~ '(sport|deportivo)'   then 'sport'
      when unaccent(lower(coalesce(p_want,''))) ~ '(hot stone|piedras)' then 'stone'
      when unaccent(lower(coalesce(p_want,''))) ~ '(relax|relajante|sueco|swedish)' then 'relax'
      else null end as kind
  ),
  cand as (select * from public.dispatch_candidates(p_area, p_want, 8)),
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
  select c.id, p.business_name, p.slug, coalesce(p.neighbourhood, p.city, 'Madrid') as area,
         v.svc, v.duration::integer, v.price, c.registered, c.score, c.km
  from cand c
  join svc v on v.partner_id = c.id
  join partners p on p.id = c.id
  order by c.rank
  limit greatest(1, least(coalesce(p_limit, 3), 5));
$function$;

CREATE OR REPLACE FUNCTION public.cheapest_candidates(p_limit integer DEFAULT 10)
 RETURNS TABLE(id uuid, business_name text, area text, wa text, km numeric, fit boolean, rank integer, widened boolean, score numeric)
 LANGUAGE sql
 STABLE
AS $function$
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
  where coalesce(p.status, '') <> 'suspended'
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

CREATE OR REPLACE FUNCTION public.released_offers(p_from timestamp with time zone, p_to timestamp with time zone, p_area text DEFAULT NULL::text, p_want text DEFAULT NULL::text, p_test boolean DEFAULT false, p_minutes integer DEFAULT 60, p_exclude uuid[] DEFAULT NULL::uuid[], p_limit integer DEFAULT 3)
 RETURNS TABLE(slot_id uuid, partner_id uuid, business_name text, slug text, area text, address text, wa text, start_at timestamp with time zone, end_at timestamp with time zone, minutes integer, seat smallint, price_eur numeric, discount_pct smallint, listed_price numeric, registered boolean, km numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with centre as (select lat, lon from mc_area_centre(p_area) limit 1),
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
           p.business_name, p.slug, coalesce(p.neighbourhood, p.city, 'Madrid') as area, p.address, p.status as pstatus,
           mc_wa_number(coalesce(p.whatsapp, p.phone)) as wa,
           mc_km(c.lat, c.lon, p.latitude, p.longitude) as km,
           lower(coalesce(p.city, '')) as city_l,
           c.lat is not null as centre_known,
           p.latitude is not null and p.longitude is not null as has_ll,
           p.neighbourhood as hood
      from live l
      join partners p on p.id = l.partner_id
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
        or (not f.centre_known and (f.area ilike '%' || p_area || '%' or f.city_l like '%madrid%'))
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

CREATE OR REPLACE FUNCTION public.mc_parse_when(p_day text, p_time text, p_ref timestamp with time zone DEFAULT now())
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 STABLE
AS $function$
declare
  d text := translate(lower(coalesce(p_day, '')), 'áéíóúñ', 'aeioun');
  t text := lower(coalesce(p_time, ''));
  ref_local timestamp := (p_ref at time zone 'Europe/Madrid');
  today date := ref_local::date;
  the_date date;
  hh int; mi int := 0; ap text;
  m text[];
  dow int; want int; mon int; dd int; c date;
begin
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
  return (the_date + make_time(hh, mi, 0)) at time zone 'Europe/Madrid';
end $function$;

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
    new.confirmed_start := public.mc_parse_when(coalesce(new.confirmed_day, new.day1), coalesce(new.confirmed_time, new.time1), now());
    if tg_op = 'UPDATE' and (old.stage is distinct from 'confirmed'
       or new.confirmed_day is distinct from old.confirmed_day
       or new.confirmed_time is distinct from old.confirmed_time) then
      new.reconfirm_sent_at := null; new.reconfirmed_at := null; new.studio_warned_at := null;
      new.arrival_asked_at := null; new.arrival_status := null; new.customer_flag := null; new.customer_pinged_at := null;
    end if;
  end if;
  return new;
end $function$;
create trigger trg_mc_confirmed_start before insert or update on public.whatsapp_requests for each row execute function mc_set_confirmed_start();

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

-- Views (live definitions, security_invoker) ------------------------------------
create view public.mc_booking_ledger with (security_invoker = true) as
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
            s_1.cust_email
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
revoke all on public.mc_booking_ledger from public, anon, authenticated;
grant all on public.mc_booking_ledger to service_role;

create view public.marketing_status with (security_invoker = true) as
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
revoke all on public.marketing_status from public, anon, authenticated;
grant all on public.marketing_status to service_role;

-- Live HTTP triggers on whatsapp_requests (Authorization header replaced) ----------
create trigger "whatsapp-request-alert" after insert on public.whatsapp_requests for each row
  execute function supabase_functions.http_request('https://example.invalid/functions/v1/notify-whatsapp-request', 'POST', '{"Content-type":"application/json","Authorization":"Bearer <anon-key>"}', '{}', '5000');
create trigger "whatsapp-request-customer-ack" after insert on public.whatsapp_requests for each row
  execute function supabase_functions.http_request('https://example.invalid/functions/v1/booking-ack', 'POST', '{"Content-type":"application/json","Authorization":"Bearer <anon-key>"}', '{}', '5000');
create trigger "whatsapp-request-studio-ask" after insert on public.whatsapp_requests for each row
  execute function supabase_functions.http_request('https://example.invalid/functions/v1/studio-ask', 'POST', '{"Content-type":"application/json","Authorization":"Bearer <anon-key>"}', '{}', '5000');

-- Live function ACLs (proacl, 30 Nov) --------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    'dispatch_candidates(text,text,integer)', 'match_studios(text,text,uuid,integer)', 'offer_studios(text,text,integer)',
    'cheapest_candidates(integer)', 'nearest_area(double precision,double precision)', 'mc_wa_number(text)',
    'mc_parse_when(text,text,timestamp with time zone)', 'mc_set_confirmed_start()', 'bookings_needing_reminders()']
  loop
    execute format('revoke all on function public.%s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function public.%s to public, anon, authenticated, service_role', f);
  end loop;
  revoke all on function public.mc_area_centre(text) from public, anon, authenticated, service_role;
  grant execute on function public.mc_area_centre(text) to public, service_role;
  revoke all on function public.released_offers(timestamp with time zone,timestamp with time zone,text,text,boolean,integer,uuid[],integer) from public, anon, authenticated, service_role;
  grant execute on function public.released_offers(timestamp with time zone,timestamp with time zone,text,text,boolean,integer,uuid[],integer) to service_role;
  revoke all on function public.generate_monthly_invoices(date) from public, anon, authenticated, service_role;
  grant execute on function public.generate_monthly_invoices(date) to service_role;
end $$;

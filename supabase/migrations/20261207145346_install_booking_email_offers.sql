-- 20261207145346_install_booking_email_offers.sql
--
-- ALREADY APPLIED LIVE by another agent (ChatGPT/Codex, Dec 2026) on Supabase
-- project jglftdstrowwckwqmpue, as migration version 20261207145346 "install_booking_email_offers".
-- RECORDED here, word for word from supabase_migrations.schema_migrations
-- (statements[1]), only so the repo matches the live database.
-- DO NOT RE-APPLY. Everything below the line is the live statement as stored.
--
-- Retired (15 Dec audit K6): public.mc_booking_email_offer_choices (and mc_record_booking_email_offer) belongs to a duplicate email-offers
-- stack that the Kelly-rule tools (marketing_status, canMarket, unsubscribe,
-- the founder dashboard) never read. It stays live until Jordan's yes of
-- 16 Dec to remove it, after the homepage fix is live. See
-- docs/retired-email-offers.md.
-- ---------------------------------------------------------------------------
begin;
create table public.mc_booking_email_offer_choices (
  request_id bigint primary key,
  email text not null,
  choice text not null check (choice in ('yes','no')),
  language text not null check (language in ('en','es')),
  notice text not null,
  created_at timestamptz not null default now()
);
create index mc_booking_offer_email_latest on public.mc_booking_email_offer_choices(email, created_at desc, request_id desc);
alter table public.mc_booking_email_offer_choices enable row level security;
revoke all on public.mc_booking_email_offer_choices from public, anon, authenticated, service_role;
grant select on public.mc_booking_email_offer_choices to service_role;
create function public.mc_record_booking_email_offer(
  p_request_id bigint, p_email_digest text, p_choice text, p_language text, p_notice text
) returns text language plpgsql security definer set search_path = '' as $$
declare address text; prior text;
begin
  if p_choice is null or p_choice not in ('yes','no') or p_language is null or p_language not in ('en','es') or
    p_notice is null or length(p_notice) = 0 or length(p_notice) > 400 then return 'invalid'; end if;
  select lower(btrim(w.contact_email)) into address from public.whatsapp_requests w
    where w.id = p_request_id and w.created_at > now() - interval '45 minutes';
  if address is null or length(address) > 200 or p_email_digest is distinct from
    encode(sha256(convert_to(address, 'UTF8')), 'hex') then return 'invalid'; end if;
  insert into public.mc_booking_email_offer_choices(request_id,email,choice,language,notice)
    values(p_request_id,address,p_choice,p_language,p_notice) on conflict (request_id) do nothing;
  select c.choice into prior from public.mc_booking_email_offer_choices c where c.request_id = p_request_id;
  if prior = p_choice then return prior; end if;
  return 'conflict';
end;
$$;
revoke all on function public.mc_record_booking_email_offer(bigint,text,text,text,text) from public, anon, authenticated;
grant execute on function public.mc_record_booking_email_offer(bigint,text,text,text,text) to service_role;
commit;

-- 20261205123017_add_email_offer_consent_links.sql
--
-- ALREADY APPLIED LIVE by another agent (ChatGPT/Codex, Dec 2026) on Supabase
-- project jglftdstrowwckwqmpue, as migration version 20261205123017 "add_email_offer_consent_links".
-- RECORDED here, word for word from supabase_migrations.schema_migrations
-- (statements[1]), only so the repo matches the live database.
-- DO NOT RE-APPLY. Everything below the line is the live statement as stored.
--
-- Retired (15 Dec audit K6): public.mc_email_offer_invites (and mc_record_email_offer_choice) belongs to a duplicate email-offers
-- stack that the Kelly-rule tools (marketing_status, canMarket, unsubscribe,
-- the founder dashboard) never read. It stays live until Jordan's yes of
-- 16 Dec to remove it, after the homepage fix is live. See
-- docs/retired-email-offers.md.
-- ---------------------------------------------------------------------------
-- Review/deploy separately. No writes to bookings, marketing_optins, existing
-- preferences, or messaging jobs. There is deliberately no public RLS policy.

create table public.mc_email_offer_invites (
  email text primary key check (length(email) between 5 and 254 and email=lower(btrim(email))),
  yes_digest text not null unique check (yes_digest ~ '^[0-9a-f]{64}$'),
  no_digest text not null unique check (no_digest ~ '^[0-9a-f]{64}$'),
  issued_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '14 days'),
  yes_at timestamptz,
  no_at timestamptz,
  notice text not null default 'Would you like occasional offers from Massage Club by email? You can unsubscribe any time. Your choice does not affect booking emails or WhatsApp messages.',
  check (expires_at > issued_at),
  check (yes_digest <> no_digest),
  check (yes_at is null or no_at is null or yes_at <= no_at)
);
alter table public.mc_email_offer_invites enable row level security;
revoke all on table public.mc_email_offer_invites from public, anon, authenticated;
grant select,insert,update on table public.mc_email_offer_invites to service_role;
create function public.mc_record_email_offer_choice(p_digest text, p_choice text)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  target public.mc_email_offer_invites%rowtype;
begin
  if p_digest is null or p_digest !~ '^[0-9a-f]{64}$' or p_choice is null or p_choice not in ('yes','no') then
    return 'invalid';
  end if;
  select i.* into target from public.mc_email_offer_invites as i
    where (p_choice='yes' and i.yes_digest=p_digest) or (p_choice='no' and i.no_digest=p_digest)
    for update;
  if not found or target.expires_at <= clock_timestamp() then return 'invalid'; end if;
  if p_choice='yes' then
    if target.no_at is not null then return 'declined'; end if;
    if target.yes_at is null then
      update public.mc_email_offer_invites set yes_at=clock_timestamp() where email=target.email;
    end if;
    return 'yes';
  end if;
  if target.no_at is null then
    update public.mc_email_offer_invites set no_at=clock_timestamp() where email=target.email;
  end if;
  return 'no';
end;
$$;
revoke all on function public.mc_record_email_offer_choice(text, text) from public, anon, authenticated;
grant execute on function public.mc_record_email_offer_choice(text, text) to service_role;

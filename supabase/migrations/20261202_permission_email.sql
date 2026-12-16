-- 20261202_permission_email.sql (1 Dec 2026, the Kelly rule's one exception). NOT APPLIED.
--
-- Why: Jordan decided on 1 Dec (pop-up "Change the rule: one permission
-- email", CLAUDE.md) that the four customers who had a massage before the
-- Kelly rule (requests #50, #67, #110, #126) may each get ONE plain email
-- asking whether they want offers by email. Their answer is saved like every
-- other answer: one append-only row in marketing_optins with the exact words
-- they were shown, the language, the source and the time (GDPR art. 7.1).
-- The question is about email only, so the row's channel is 'email', not
-- 'email+whatsapp': a yes here never counts for WhatsApp.
--
-- What this does:
--   1. marketing_optins_source_chk also accepts source 'permission_email'
--      for a Madrid row.
--   2. marketing_optins_channel_chk also accepts channel 'email' for a
--      Madrid permission_email row (and for nothing else in Madrid).
--   3. marketing_optins_permission_chk (new): a permission_email row is a
--      yes or a no, for an email only (no phone, no PSID, no account), from
--      one of the four requests, with channel 'email'. The database itself
--      refuses an answer for anyone else.
--   4. permission_email_sends (new): one row per request the email went to.
--      The primary key is the never-twice guard: the consent function inserts
--      the row BEFORE it calls Resend, and a second insert for the same
--      request fails, so the email can never go out twice, whoever runs the
--      send and however often. A row whose sent_at is set cannot be changed.
--      Service role only.
--   5. permission_email_status (new view, service role only): per request,
--      when it was sent and the latest answer given through the email.
--   Madrid rows of every other source, and every Manila row, pass or fail
--   exactly as after 20261201_markets.sql.
--
-- Order: apply ONLY after 20261201_markets.sql (Manila P1). The guard below
-- refuses to run unless P1 is applied and the two constraints it replaces are
-- exactly as P1 created them (md5 of pg_get_constraintdef, read on a local
-- PostgreSQL after applying P1 to tests/markets/schema_pre.sql; check them on
-- live with the SELECT in SEND_PLAN step 1 before applying). Then deploy the
-- consent function and the website page, never the other way round: until
-- this is applied, a permission answer fails to insert, the page shows its
-- error line and Jordan gets the "Consent NOT saved" email.
--
-- Rollback order: this file's DOWN first, then 20261201's. The view below
-- reads marketing_optins.market, so 20261201's DOWN (which drops that column)
-- refuses while this migration is applied. Without that dependency it ran,
-- silently dropped marketing_optins_permission_chk with the column and left
-- permission_email_sends and its view behind (rehearsed locally, 1 Dec).
--
-- Tested by tests/permission_email_db_check.sh on a throwaway local
-- PostgreSQL (never the live database).

begin;

set local lock_timeout = '5s';
set local search_path = "$user", public, extensions;

-- 0. Guard ----------------------------------------------------------------------
do $guard$
declare
  r record;
  v_bad text := '';
begin
  if to_regclass('public.markets') is null or to_regclass('public.markets_rollback_20261201') is null
     or not exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = 'marketing_optins' and column_name = 'market') then
    raise exception '20261202_permission_email: 20261201_markets.sql is not applied yet. Apply it first.';
  end if;
  if to_regclass('public.permission_email_sends') is not null
     or exists (select 1 from pg_constraint where conname = 'marketing_optins_permission_chk') then
    raise exception '20261202_permission_email: already applied (permission_email_sends or marketing_optins_permission_chk exists)';
  end if;
  for r in
    select x.n, x.want, (select md5(pg_get_constraintdef(c.oid)) from pg_constraint c
                          where c.conname = x.n and c.connamespace = 'public'::regnamespace) as got
      from (values ('marketing_optins_source_chk', 'c55a1efe309b7eb3901491b8cd0b7e1f'),
                   ('marketing_optins_channel_chk', 'f491fd3b4fb177cdbc9dea66b05ea649')) as x(n, want)
  loop
    if r.got is distinct from r.want then v_bad := v_bad || ' ' || r.n; end if;
  end loop;
  if v_bad <> '' then
    raise exception '20261202_permission_email: these differ from the definitions 20261201_markets.sql creates:%. Rebase this migration on the current definitions first.', v_bad;
  end if;
end
$guard$;

-- 1. Source ---------------------------------------------------------------------
alter table public.marketing_optins drop constraint marketing_optins_source_chk;
alter table public.marketing_optins add constraint marketing_optins_source_chk check (
  (source = ANY (ARRAY['go_page'::text, 'studio_booking'::text, 'studio_request'::text, 'payment'::text, 'review_page'::text, 'profile'::text, 'bot'::text, 'quiz'::text, 'unsubscribe'::text]))
  or ((market = 'mnl'::text) and (source = 'messenger'::text))
  or ((market = 'mad'::text) and (source = 'permission_email'::text)));

-- 2. Channel: 'email' in Madrid only for the permission email ----------------------
alter table public.marketing_optins drop constraint marketing_optins_channel_chk;
alter table public.marketing_optins add constraint marketing_optins_channel_chk check (
  (channel = 'email+whatsapp'::text)
  or ((market = 'mnl'::text) and (channel = ANY (ARRAY['email'::text, 'email+messenger'::text])))
  or ((market = 'mad'::text) and (source = 'permission_email'::text) and (channel = 'email'::text)));

-- 3. A permission answer: yes or no, an email of one of the four requests ---------
alter table public.marketing_optins add constraint marketing_optins_permission_chk check (
  source <> 'permission_email'::text
  or (market = 'mad'::text
      and channel = 'email'::text
      and action = ANY (ARRAY['yes'::text, 'no'::text])
      and coalesce(email, ''::text) <> ''::text
      and phone is null and psid is null and user_id is null
      and request_id is not null
      and request_id = ANY (ARRAY[50::bigint, 67::bigint, 110::bigint, 126::bigint])));

-- 4. The never-twice guard ------------------------------------------------------------
create table public.permission_email_sends (
  request_id bigint primary key
    constraint permission_email_sends_who_chk check (request_id = ANY (ARRAY[50::bigint, 67::bigint, 110::bigint, 126::bigint])),
  claimed_at timestamptz not null default now(),   -- written before Resend is called
  sent_at    timestamptz,                          -- Resend accepted the email
  resend_id  text,                                 -- Resend's id for it
  error      text                                  -- why the send failed (the claim stays: nobody resends by accident)
);
comment on table public.permission_email_sends is
  'The Kelly rule exception (Jordan, 1 Dec 2026): one row per request that was sent the one-time permission email. The primary key is the never-twice guard (inserted before the send). To retry a send that FAILED (error set, sent_at null), Jordan deletes the row by hand in the SQL editor after checking Resend shows nothing delivered.';

create function public.permission_email_sends_frozen() returns trigger
language plpgsql as $$
begin
  if old.sent_at is not null then
    raise exception 'permission_email_sends: request % was already sent at %; the row cannot change', old.request_id, old.sent_at;
  end if;
  if new.request_id is distinct from old.request_id or new.claimed_at is distinct from old.claimed_at then
    raise exception 'permission_email_sends: request_id and claimed_at never change';
  end if;
  return new;
end $$;
create trigger permission_email_sends_frozen before update on public.permission_email_sends
  for each row execute function public.permission_email_sends_frozen();

alter table public.permission_email_sends enable row level security;
revoke all on public.permission_email_sends from public, anon, authenticated;
revoke delete, truncate on public.permission_email_sends from service_role;
grant select, insert, update on public.permission_email_sends to service_role;
revoke all on function public.permission_email_sends_frozen() from public, anon, authenticated;

-- 5. What Jordan reads ------------------------------------------------------------------
-- The answer given through the email (latest first). A later unsubscribe or a
-- new answer at a booking is in marketing_status, which is what senders read.
-- m.market = 'mad' is always true for these rows (marketing_optins_permission_chk);
-- it is there so the view depends on the column and 20261201's DOWN cannot
-- drop it while this migration is applied (see "Rollback order" above).
create view public.permission_email_status with (security_invoker = true) as
select s.request_id,
       s.claimed_at,
       s.sent_at,
       s.error,
       coalesce(a.action, 'not answered') as answer,
       a.created_at as answered_at
  from public.permission_email_sends s
  left join lateral (
    select m.action, m.created_at
      from public.marketing_optins m
     where m.source = 'permission_email' and m.request_id = s.request_id and m.market = 'mad'
     order by m.created_at desc, m.id desc
     limit 1) a on true;
revoke all on public.permission_email_status from public, anon, authenticated;
grant select on public.permission_email_status to service_role;
comment on view public.permission_email_status is
  'Per request of the one-time permission email: when it was sent and the latest answer given through it (yes, no, not answered). Silence stays not answered.';

-- 6. Checks before commit -----------------------------------------------------------------
do $check$
begin
  if (select count(*) from pg_constraint where conrelid = 'public.marketing_optins'::regclass
       and conname in ('marketing_optins_source_chk', 'marketing_optins_channel_chk', 'marketing_optins_permission_chk')) <> 3 then
    raise exception 'expected the three marketing_optins constraints';
  end if;
  if exists (select 1 from public.marketing_optins where source = 'permission_email') then
    raise exception 'permission_email rows exist before this migration';
  end if;
end
$check$;

notify pgrst, 'reload schema';

commit;

-- =============================================================================
-- DOWN (rollback). The migration tool never runs this. To roll back: copy the
-- lines between DOWN-BEGIN and DOWN-END, remove the leading "-- ", and run them
-- as one script. It refuses while a permission answer or a send is recorded
-- (those are consent records and the never-twice guard: keep them), and puts
-- the two constraints back exactly as 20261201_markets.sql created them.
-- DOWN-BEGIN
-- begin;
-- set local lock_timeout = '5s';
-- do $down$
-- begin
--   if exists (select 1 from public.marketing_optins where source = 'permission_email')
--      or exists (select 1 from public.permission_email_sends) then
--     raise exception 'rollback refused: permission email answers or sends are recorded; they are consent records and the never-twice guard';
--   end if;
-- end
-- $down$;
-- drop view public.permission_email_status;
-- drop table public.permission_email_sends;
-- drop function public.permission_email_sends_frozen();
-- alter table public.marketing_optins drop constraint marketing_optins_permission_chk;
-- alter table public.marketing_optins drop constraint marketing_optins_channel_chk;
-- alter table public.marketing_optins add constraint marketing_optins_channel_chk check (
--   (channel = 'email+whatsapp'::text)
--   or (market = 'mnl' and channel in ('email', 'email+messenger')));
-- alter table public.marketing_optins drop constraint marketing_optins_source_chk;
-- alter table public.marketing_optins add constraint marketing_optins_source_chk check (
--   (source = ANY (ARRAY['go_page'::text, 'studio_booking'::text, 'studio_request'::text, 'payment'::text, 'review_page'::text, 'profile'::text, 'bot'::text, 'quiz'::text, 'unsubscribe'::text]))
--   or (market = 'mnl' and source = 'messenger'));
-- notify pgrst, 'reload schema';
-- commit;
-- DOWN-END

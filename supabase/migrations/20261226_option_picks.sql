-- A pick of 1, 2 or 3 on WhatsApp (Jordan, 26 Dec: "Just get that done. That's
-- so pivotal. Why can't the bot read that?").
--
-- The three-options email goes to a customer whose studio has not answered.
-- wa-bot did not know which studios it offered, so "2" sent to the bot was read
-- as a new customer. wa-bot runs from a loader that holds keys, so this works
-- beside it, without a wa-bot deploy:
--   1. wa_option_sets keeps the studios each email offered. The options-email
--      function writes the exact list; the trigger below fills it in for an
--      email sent by stuck-booking-rescue v18 or older.
--   2. wa-bot logs every message BEFORE it reads the chat's step. The trigger
--      on wa_messages reads a pick there and puts the chat on step 'muted' with
--      data.pickHold, the one step wa-bot says nothing on. So the customer
--      never gets two answers. A step 'muted' without pickHold (Jordan's
--      shutdown rule) is never touched.
--   3. The option-pick function lets go of the chat, asks the picked studio and
--      answers the customer. If it never ran, the customer's next message or
--      the 5 minute sweep lets go of the chat.
-- No trigger here can stop a message or a request from being saved: any error
-- is swallowed and wa-bot answers as before.
--
-- DOWN (stop it at once: the first two lines are enough):
--   drop trigger if exists trg_mc_option_pick_in on public.wa_messages;
--   drop trigger if exists trg_mc_option_set on public.whatsapp_requests;
--   select cron.unschedule('option-pick-sweep'); select cron.unschedule('options-email');

create table if not exists public.wa_option_sets (
  request_id bigint primary key references public.whatsapp_requests(id) on delete cascade,
  picks jsonb not null,                 -- [{id, name, svc, duration, price}], in the email's order
  code text not null default substr(md5(gen_random_uuid()::text), 1, 6), -- in the email's WhatsApp link
  source text not null default 'email', -- 'email' (exact) or 'recomputed'
  sent_at timestamptz not null default now()
);
create table if not exists public.wa_option_picks (
  id bigint generated always as identity primary key,
  request_id bigint references public.whatsapp_requests(id) on delete cascade,
  phone text not null,
  option_nos int[] not null default '{}',
  kind text not null,                   -- pick, which, bad_number, with_note, closed, unmatched
  said text,
  status text not null default 'new',   -- new, working, queued (studios are shut), waiting_email, done, failed
  detail jsonb not null default '{}'::jsonb,
  reply text,
  created_at timestamptz not null default now(),
  handled_at timestamptz
);
create index if not exists wa_option_picks_open_idx on public.wa_option_picks (status, created_at);
create index if not exists wa_option_picks_phone_idx on public.wa_option_picks (phone, created_at desc);
alter table public.wa_option_sets enable row level security;
alter table public.wa_option_picks enable row level security;
revoke all on public.wa_option_sets, public.wa_option_picks from anon, authenticated;
grant select, insert, update, delete on public.wa_option_sets, public.wa_option_picks to service_role;

-- The words around a pick, taken off, so that only the pick is left.
create or replace function public.mc_option_strip(p text) returns text
language sql stable set search_path to 'public', 'extensions' as $$
  select btrim(regexp_replace(regexp_replace(regexp_replace(
    translate(unaccent(lower(coalesce(p, ''))), chr(65039) || chr(8419) || chr(8217), '  '''),
    '[^a-z0-9''&/, ]+', ' ', 'g'),
    '\m(i''?d|i''?ll|i|would|will|want|like|love|to|take|go|with|choose|pick|prefer|please|pls|thanks|thank|you|hi|hello|hey|hola|buenas|buenos|dias|tardes|noches|good|morning|afternoon|evening|there|ok|okay|yes|si|vale|perfect|perfecto|great|let''?s|do|book|reserve|the|one|option|options|number|for|my|massage|request|is|me|quiero|quisiera|querria|prefiero|elijo|escojo|quedo|con|la|opcion|numero|gustaria|por|favor|gracias|para|mi|masaje|solicitud|reserva|reservar)\M', ' ', 'g'),
    '\s+', ' ', 'g'), ' ,/&')
$$;

-- What a message picks. {nums, explicit, clean}, or null when it is no pick.
-- "2", "option 2", "la segunda", "I'd like option 2 please", "1 or 3".
-- Not a pick: "2pm", "at 2", "2 people", "1 hour", "el 3" (a date).
create or replace function public.mc_read_option_pick(p text) returns jsonb
language plpgsql stable set search_path to 'public', 'extensions' as $$
declare
  t text := translate(unaccent(lower(coalesce(p, ''))), chr(65039) || chr(8419) || chr(8217), '  ''');
  explicit boolean;
  rest text;
  nums int[];
begin
  if length(t) = 0 or length(t) > 220 then return null; end if;
  t := regexp_replace(t, '\(?#\s*\d+(-[0-9a-f]{4,8})?\)?', ' ', 'g');
  t := regexp_replace(t, '\m(option|opcion|number|numero)\s+(one|uno|una)\M', '\1 1', 'g');
  t := regexp_replace(t, '\m(option|opcion|number|numero)\s+(two|dos)\M', '\1 2', 'g');
  t := regexp_replace(t, '\m(option|opcion|number|numero)\s+(three|tres)\M', '\1 3', 'g');
  t := regexp_replace(t, '\m(the|la|el)\s+(first|primera|primero|primer)\M(\s+(one|option|opcion|studio|centro)\M)?', 'option 1', 'g');
  t := regexp_replace(t, '\m(the|la|el)\s+(second|segunda|segundo)\M(\s+(one|option|opcion|studio|centro)\M)?', 'option 2', 'g');
  t := regexp_replace(t, '\m(the|la|el)\s+(third|tercera|tercero|tercer)\M(\s+(one|option|opcion|studio|centro)\M)?', 'option 3', 'g');
  if btrim(t, ' .!') in ('one', 'uno', 'una') then t := '1';
  elsif btrim(t, ' .!') in ('two', 'dos') then t := '2';
  elsif btrim(t, ' .!') in ('three', 'tres') then t := '3'; end if;
  explicit := t ~ '\m(option|opcion|number|numero)\s+\d{1,2}\M' and t !~ '\m(option|opcion|number|numero)\s+\d{1,2}[:.]\d';
  if not explicit and t ~ '\mel\s+\d' then return null; end if;
  rest := mc_option_strip(t);
  if rest ~ '^\d{1,2}(\s*(,|/|&|\mand\M|\mor\M|\my\M|\mo\M)\s*\d{1,2})*$' then
    select array_agg(m[1]::int) into nums from regexp_matches(rest, '\d{1,2}', 'g') m;
    return jsonb_build_object('nums', to_jsonb(nums), 'explicit', explicit, 'clean', true);
  end if;
  if explicit then
    select array_agg(m[2]::int) into nums from regexp_matches(t, '\m(option|opcion|number|numero)\s+(\d{1,2})\M', 'g') m;
    return jsonb_build_object('nums', to_jsonb(nums), 'explicit', true, 'clean', false);
  end if;
  return null;
end $$;

-- The studios an options email offered, when the function that sent it did not
-- say (stuck-booking-rescue v18): the same match_studios call, at the moment it
-- marks the email as sent. options-email overwrites this with the exact list.
create or replace function public.mc_capture_option_set() returns trigger
language plpgsql security definer set search_path to 'public', 'extensions' as $$
declare
  a text; note text; got jsonb;
begin
  begin
    a := nullif(btrim((regexp_match(coalesce(new.studio_name, ''), '\(([^)]+)\)'))[1]), '');
    if a ~* 'por asignar' then a := null; end if;
    if a is null then a := nullif(btrim((regexp_match(coalesce(new.message_text, ''), 'Zona:\s*([^|]+)', 'i'))[1]), ''); end if;
    if a is null and new.partner_id is not null then
      select nullif(btrim(coalesce(p.neighbourhood, p.city, '')), '') into a from partners p where p.id = new.partner_id;
    end if;
    -- the rescue run reads stage_note before its own "widened to" is added
    note := lower(coalesce(new.stage_note, ''));
    if new.followup_sent_at > now() - interval '3 minutes' then note := regexp_replace(note, '; widened to: [^;]*$', ''); end if;
    select jsonb_agg(jsonb_build_object('id', q.id, 'name', q.business_name, 'svc', q.svc, 'duration', q.duration, 'price', q.price) order by q.o) into got
      from (select m.*, row_number() over () o from match_studios(a, new.service_name, new.partner_id, 6) m) q
      where position(lower(q.business_name) in note) = 0;
    if got is null and a is not null and not exists (select 1 from match_studios(a, new.service_name, new.partner_id, 6)) then
      select jsonb_agg(jsonb_build_object('id', q.id, 'name', q.business_name, 'svc', q.svc, 'duration', q.duration, 'price', q.price) order by q.o) into got
        from (select m.*, row_number() over () o from match_studios(null, new.service_name, new.partner_id, 6) m) q
        where position(lower(q.business_name) in note) = 0;
    end if;
    if got is not null then
      insert into wa_option_sets (request_id, picks, source, sent_at)
      values (new.id, (select jsonb_agg(e order by i) from jsonb_array_elements(got) with ordinality x(e, i) where i <= 3), 'recomputed', new.alternatives_sent_at)
      on conflict (request_id) do nothing;
    end if;
  exception when others then
    raise warning 'mc_capture_option_set #%: %', new.id, sqlerrm;
  end;
  return null;
end $$;

-- Reads every inbound text before wa-bot does.
create or replace function public.mc_option_pick_in() returns trigger
language plpgsql security definer set search_path to 'public', 'extensions' as $$
declare
  ph text := regexp_replace(coalesce(new.phone, ''), '\D', '', 'g');
  s wa_sessions%rowtype;
  st text; idle boolean; rd jsonb; nums int[]; k text; ref text[]; em text; words text;
  os record; w record; pid bigint; hit int; hits int := 0;
begin
  if new.direction is distinct from 'in' or length(ph) < 8 then return null; end if;
  begin
    select null::bigint as id, null::text as stage, null::jsonb as picks, null::timestamptz as sent_at into os;
    select * into s from wa_sessions where phone = new.phone;
    -- an earlier pick is still holding this chat: let go, wa-bot reads this one
    if s.step = 'muted' and s.data ? 'pickHold' then
      update wa_sessions set step = 'done', data = data - 'pickHold' where phone = new.phone returning * into s;
    end if;
    if s.step = 'muted' or coalesce(new.msg_type, 'text') <> 'text' or coalesce(new.reply_id, '') <> '' or coalesce(new.body, '') = '' then return null; end if;
    st := coalesce(s.step, 'start');

    -- someone we asked "which email did you book with?" in the last day
    em := lower((regexp_match(new.body, '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}'))[1]);
    if em is not null then
      select * into w from wa_option_picks p where p.phone = ph and p.status = 'waiting_email' and p.created_at > now() - interval '24 hours' order by p.created_at desc limit 1;
      if found then
        select r.id, r.stage, o.picks, o.sent_at into os from wa_option_sets o join whatsapp_requests r on r.id = o.request_id
          where lower(btrim(r.contact_email)) = em and o.sent_at > now() - interval '7 days' order by o.sent_at desc limit 1;
        if found then
          update wa_option_picks set status = 'done', handled_at = now() where id = w.id;
          nums := w.option_nos; k := 'pick';
        end if;
      end if;
    end if;

    if k is null then
      rd := mc_read_option_pick(new.body);
      ref := regexp_match(new.body, '#\s*(\d{1,7})(?:-([0-9a-fA-F]{4,8}))?');
      -- the code from the email's own link names the request, whatever the phone
      if ref[2] is not null then
        select r.id, r.stage, o.picks, o.sent_at into os from wa_option_sets o join whatsapp_requests r on r.id = o.request_id
          where o.request_id = ref[1]::bigint and o.code = lower(ref[2]);
      end if;
      if os.id is null then
        select r.id, r.stage, o.picks, o.sent_at into os from wa_option_sets o join whatsapp_requests r on r.id = o.request_id
          where o.sent_at > now() - interval '7 days' and length(regexp_replace(coalesce(r.client_phone, ''), '\D', '', 'g')) >= 8
            and regexp_replace(r.client_phone, '\D', '', 'g') = ph
          order by (r.id::text = coalesce(ref[1], '')) desc, o.sent_at desc limit 1;
      end if;
      if os.id is not null then
        -- the studio's own name is a pick too, when it is the whole message
        if rd is null and length(new.body) <= 80 then
          words := mc_option_strip(new.body);
          for n in 1 .. jsonb_array_length(os.picks) loop
            if length(words) >= 4 and (words = mc_option_strip(os.picks -> (n - 1) ->> 'name')
               or words = btrim(regexp_replace(mc_option_strip(os.picks -> (n - 1) ->> 'name'), '\m(madrid|spa|massages|masajes|studio|centro)\M', '', 'g'))) then hit := n; hits := hits + 1; end if;
          end loop;
          if hits = 1 then rd := jsonb_build_object('nums', jsonb_build_array(hit), 'explicit', true, 'clean', true); end if;
        end if;
        if rd is null then return null; end if;
        -- a bare "2" answers the bot's own question when it asked one since the email
        idle := st in ('start', 'done', 'menu', 'human', 'returning_choice', 'blocked') or s.updated_at < os.sent_at;
        if not idle and (not (rd ->> 'explicit')::boolean or st in ('await_offer', 'await_change', 'await_reconfirm', 'await_sameday', 'await_go')) then return null; end if;
        select array_agg(distinct x::int order by x::int) into nums from jsonb_array_elements_text(rd -> 'nums') x;
        k := case
          when os.stage not in ('new', 'dispatching', 'needs_contact', 'studio_asked', 'studio_replied', 'offered', 'bidding') then 'closed'
          when not (nums <@ (select array_agg(g) from generate_series(1, jsonb_array_length(os.picks)) g)) then 'bad_number'
          when array_length(nums, 1) > 1 then 'which'
          when not (rd ->> 'clean')::boolean then 'with_note'
          else 'pick' end;
      elsif rd is not null then
        -- no request with options for this phone. Theirs may be under another
        -- number: ask, never sell them a new massage.
        if exists (select 1 from whatsapp_requests r where regexp_replace(coalesce(r.client_phone, ''), '\D', '', 'g') = ph and r.created_at > now() - interval '14 days') then return null; end if;
        if not exists (select 1 from wa_option_sets o join whatsapp_requests r on r.id = o.request_id where o.sent_at > now() - interval '72 hours' and r.stage <> 'confirmed') then return null; end if;
        if not ((rd ->> 'explicit')::boolean and st in ('start', 'done', 'menu', 'returning_choice') or s.phone is null) then return null; end if;
        select array_agg(distinct x::int order by x::int) into nums from jsonb_array_elements_text(rd -> 'nums') x;
        k := 'unmatched';
      else
        return null;
      end if;
    end if;

    -- a studio's number is a studio talking, never a pick
    if exists (select 1 from partners p where regexp_replace(coalesce(p.whatsapp, ''), '\D', '', 'g') = ph or regexp_replace(coalesce(p.phone, ''), '\D', '', 'g') = ph) then return null; end if;

    insert into wa_option_picks (request_id, phone, option_nos, kind, said)
      values (case when k = 'unmatched' then null else os.id end, ph, coalesce(nums, '{}'), k, left(new.body, 300)) returning id into pid;
    insert into wa_sessions (phone, step, data, updated_at)
      values (new.phone, 'muted', jsonb_build_object('pickHold', jsonb_build_object('pick', pid, 'was', st, 'at', now())), now())
      on conflict (phone) do update set step = 'muted', data = coalesce(wa_sessions.data, '{}'::jsonb) || excluded.data, updated_at = now();
    perform net.http_post(url := 'https://jglftdstrowwckwqmpue.supabase.co/functions/v1/option-pick', headers := '{"Content-Type":"application/json"}'::jsonb, body := jsonb_build_object('pick', pid), timeout_milliseconds := 60000);
  exception when others then
    raise warning 'mc_option_pick_in %: %', new.id, sqlerrm;
  end;
  return null;
end $$;

-- Lets go of a chat a pick was holding, and leaves it knowing the request.
create or replace function public.mc_option_pick_release(p_phone text, p_pick bigint, p_data jsonb default '{}'::jsonb) returns boolean
language sql security definer set search_path to 'public' as $$
  with u as (update wa_sessions set step = 'done', data = (data - 'pickHold') || coalesce(p_data, '{}'::jsonb), updated_at = now()
    where phone = p_phone and step = 'muted' and data -> 'pickHold' ->> 'pick' = p_pick::text returning 1)
  select exists (select 1 from u)
$$;

revoke all on function public.mc_option_strip(text), public.mc_read_option_pick(text), public.mc_capture_option_set(), public.mc_option_pick_in(), public.mc_option_pick_release(text, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.mc_option_strip(text), public.mc_read_option_pick(text), public.mc_option_pick_release(text, bigint, jsonb) to service_role;

drop trigger if exists trg_mc_option_set on public.whatsapp_requests;
create trigger trg_mc_option_set after update of alternatives_sent_at on public.whatsapp_requests
  for each row when (old.alternatives_sent_at is null and new.alternatives_sent_at is not null and new.market = 'mad' and new.contact_email is not null)
  execute function public.mc_capture_option_set();
drop trigger if exists trg_mc_option_pick_in on public.wa_messages;
create trigger trg_mc_option_pick_in after insert on public.wa_messages
  for each row when (new.direction = 'in') execute function public.mc_option_pick_in();

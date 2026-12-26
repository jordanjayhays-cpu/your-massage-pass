create temp table t (msg text, want text);
insert into t values
 ('2','2 c'),('2.','2 c'),('2️⃣','2 c'),(' 3 !','3 c'),('Option 2','2 xc'),('option two please','2 xc'),('Opción 1','1 xc'),('opcion 1 por favor','1 xc'),
 ('Hi, I''d like option 2 for my massage request (#140-7f3a9b)','2 xc'),('Hola, quiero la opción 3 para mi masaje (#140-7f3a9b)','3 xc'),
 ('I’d like option 2','2 xc'),('The second one','2 xc'),('la segunda','2 xc'),('La 3','3 c'),('I''ll take 1 thanks','1 c'),('two','2 c'),('dos','2 c'),('number 3','3 xc'),
 ('1 or 3','1,3 c'),('1 y 2','1,2 c'),('Option 1 or option 2?','1,2 xc'),('4','4 c'),('option 7','7 xc'),
 ('Option 2 but at 17:00','2 x'),('opción 2 para dos personas','2 x'),('Option 1, is parking included?','1 x'),
 ('2pm',null),('at 2',null),('a las 2',null),('2 people',null),('1 hour',null),('el 3',null),('18:00',null),('Hi',null),('hola',null),('I want a massage',null),
 ('tomorrow at 3',null),('60 min',null),('no',null),('gracias',null),('I asked for a massage on the website (#133).',null),('',null),('Cancel request 133',null);
do $$ declare r record; g jsonb; got text; bad int := 0; begin
  for r in select * from t loop
    g := mc_read_option_pick(r.msg);
    got := case when g is null then null else (select string_agg(x, ',') from jsonb_array_elements_text(g->'nums') x) || ' ' || case when (g->>'explicit')::boolean then 'x' else '' end || case when (g->>'clean')::boolean then 'c' else '' end end;
    if got is distinct from r.want then bad := bad + 1; raise warning 'READ % got % want %', r.msg, got, r.want; end if;
  end loop;
  if bad > 0 then raise exception '% readings wrong', bad; end if;
end $$;

insert into partners (business_name, whatsapp, neighbourhood) values ('Alba Spa', '34600111111', 'Sol'), ('Bosque Masajes', '34600111112', 'Sol'), ('Calma Madrid Spa', '34600111113', 'Sol'), ('Duna', '34600111114', 'Sol');
create function run(p_phone text, p_msg text, p_type text default 'text', p_reply text default null) returns text language plpgsql as $$
declare b bigint; r record; begin
  select coalesce(max(id), 0) into b from wa_option_picks;
  insert into wa_messages (phone, direction, msg_type, body, reply_id) values (p_phone, 'in', p_type, p_msg, p_reply);
  select * into r from wa_option_picks where id > b;
  if not found then return 'bot'; end if;
  if not exists (select 1 from wa_sessions where phone = p_phone and step = 'muted' and data->'pickHold'->>'pick' = r.id::text) then return 'NO HOLD'; end if;
  if not exists (select 1 from net.calls where (body->>'pick')::bigint = r.id) then return 'NO CALL'; end if;
  return r.kind || ' ' || coalesce(r.request_id::text, '-') || ' ' || array_to_string(r.option_nos, ',');
end $$;
create function want(p_got text, p_want text, p_what text) returns void language plpgsql as $$ begin if p_got is distinct from p_want then raise exception '%: got %, want %', p_what, p_got, p_want; end if; end $$;
create function free(p_phone text) returns void language sql as $$ select mc_option_pick_release(p_phone, (data->'pickHold'->>'pick')::bigint, '{"webRequest":1}') from wa_sessions where phone = p_phone $$;

insert into whatsapp_requests (id, first_name, contact_email, client_phone, stage, studio_name, service_name, stage_note) values
 (201, 'Ana', 'ana@x.co', '+34611000001', 'studio_asked', 'Por asignar', 'Relax', 'dispatched to 1: Bosque Masajes'),
 (202, 'Bo', 'bo@x.co', null, 'studio_asked', 'Duna (Sol)', 'Relax', null),
 (203, 'Cy', 'cy@x.co', '+34611000003', 'studio_asked', 'Por asignar', 'Relax', null),
 (204, 'Di', null, '+34611000004', 'studio_asked', 'Por asignar', 'Relax', null);
select want(run('34611000001', '2'), 'bot', 'no options email yet: the bot answers');
update whatsapp_requests set alternatives_sent_at = now();
select want((select string_agg(e->>'name', ',' order by i) from wa_option_sets, jsonb_array_elements(picks) with ordinality x(e, i) where request_id = 201), 'Alba Spa,Calma Madrid Spa,Duna', 'recomputed list skips the studio already asked');
select want((select count(*)::text from wa_option_sets where request_id = 204), '0', 'no email, no set');

select want(run('34611000001', '2'), 'pick 201 2', 'a bare number');
select want((select step || ' ' || (data->'pickHold'->>'was') from wa_sessions where phone = '34611000001'), 'muted start', 'chat held');
select want(mc_option_pick_release('34611000001', 999)::text, 'false', 'another pick cannot let go of it');
select free('34611000001');
select want((select step || ' ' || (data ? 'pickHold')::text || ' ' || (data->>'webRequest') from wa_sessions where phone = '34611000001'), 'done false 1', 'let go');
select want(run('34611000001', 'thanks'), 'bot', 'thanks goes to the bot');
select want(run('34611000001', 'Calma'), 'pick 201 2', 'the studio name');
select want(run('34611000001', 'what time do they open?'), 'bot', 'next message lets go of the chat and goes to the bot');
select want((select step from wa_sessions where phone = '34611000001'), 'done', 'not left muted');
select want(run('34611000001', '5'), 'bad_number 201 5', 'no such option');
select want(run('34611000001', '1 or 3'), 'which 201 1,3', 'two at once');
select want(run('34611000001', 'Option 3 but at 18:00'), 'with_note 201 3', 'a pick with a condition');
select free('34611000001');
select want(run('34611000001', '2', 'text', 'offer_yes_x'), 'bot', 'a button tap is never read');
select want(run('34611000001', '2', 'audio'), 'bot', 'only typed text');
update wa_sessions set step = 'await_offer', updated_at = now() + interval '1 minute' where phone = '34611000001';
select want(run('34611000001', '1'), 'bot', '1 to a live offer is the bot''s');
select want(run('34611000001', 'option 1'), 'bot', 'an offer is on the table');
update wa_sessions set step = 'await_time', updated_at = now() + interval '1 minute' where phone = '34611000001';
select want(run('34611000001', '3'), 'bot', '3 answers the bot''s own question');
select want(run('34611000001', 'option 3'), 'pick 201 3', 'said outright, it is a pick');
select free('34611000001');
update wa_sessions set step = 'await_day', updated_at = now() - interval '3 days' where phone = '34611000001';
select want(run('34611000001', '1'), 'pick 201 1', 'a chat left at a question before the email');
select free('34611000001');
update whatsapp_requests set stage = 'cancelled' where id = 201;
select want(run('34611000001', '1'), 'closed 201 1', 'closed request');
select free('34611000001');
update wa_sessions set step = 'muted', data = '{}' where phone = '34611000001';
select want(run('34611000001', 'option 1'), 'bot', 'Jordan''s shutdown stays');
select want((select step from wa_sessions where phone = '34611000001'), 'muted', 'still muted');

select want(run('34699000009', 'Hi, I''d like option 2 for my massage request (#202-' || (select code from wa_option_sets where request_id = 202) || ')'), 'pick 202 2', 'the email link, from any phone');
select want(run('34699000008', 'Hi, I''d like option 2 for my massage request (#202-000000)'), 'unmatched - 2', 'a wrong code names nobody');
update wa_option_picks set status = 'waiting_email' where phone = '34699000008';
select want(run('34699000008', 'it was Cy@x.co'), 'pick 203 2', 'the email they booked with');
select want(run('34699000007', '2'), 'unmatched - 2', 'a first message that is only a number');
select want(run('34699000006', 'Hi, I want a massage tomorrow at 2'), 'bot', 'a new customer');
select want(run('34600111111', 'option 2'), 'bot', 'a studio is never a customer');
select want(run('34611000004', '2'), 'bot', 'a customer with a request and no email');
update wa_option_sets set sent_at = now() - interval '8 days';
select want(run('34611000003', '2'), 'bot', 'an old email');
select want(run('34699000005', '2'), 'bot', 'no options email lately');
\echo all option pick checks pass

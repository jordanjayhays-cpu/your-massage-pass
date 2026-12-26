create role anon; create role authenticated; create role service_role;
create schema extensions; create extension unaccent schema extensions;
create schema net; create table net.calls (body jsonb);
create function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds int) returns bigint language sql as 'insert into net.calls values (body) returning 1::bigint';
create table partners (id uuid primary key default gen_random_uuid(), business_name text, whatsapp text, phone text, neighbourhood text, city text);
create table whatsapp_requests (id bigint primary key, first_name text, contact_email text, client_phone text, stage text, stage_note text, studio_name text, message_text text, service_name text, partner_id uuid, languages text, market text default 'mad', followup_sent_at timestamptz, alternatives_sent_at timestamptz, created_at timestamptz default now());
create table wa_sessions (phone text primary key, step text, data jsonb default '{}', wa_name text, created_at timestamptz default now(), updated_at timestamptz default now());
create table wa_messages (id bigint generated always as identity primary key, phone text, direction text, msg_type text default 'text', body text, reply_id text, created_at timestamptz default now());
create function match_studios(p_area text, p_want text, p_exclude uuid, p_limit int) returns table (id uuid, business_name text, svc text, duration int, price numeric) language sql stable as
 $$ select p.id, p.business_name, 'Relax', 60, 50::numeric from partners p where p.whatsapp is not null and (p_area is null or p.neighbourhood ilike '%'||p_area||'%') and (p_exclude is null or p.id <> p_exclude) order by p.business_name limit p_limit $$;

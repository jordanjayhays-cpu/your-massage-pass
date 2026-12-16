with
areas(a, o) as (select * from unnest(array[null,'','Malasaña','Chamberí','Salamanca','Retiro','Centro','La Latina','Chamartín','Chueca','Sol','Makati','anywhere','Madrid','Lavapiés','Tetuán','Argüelles','Moncloa','Getafe','Pozuelo']::text[]) with ordinality as t(a, o)),
wants(w, w_o) as (select * from unnest(array[null,'thai','deep tissue','relax','couples massage']::text[]) with ordinality as t(w, w_o)),
grid(g_o, lat, lng) as (
  select row_number() over (order by la, lo), la, lo
  from generate_series(0, 10) i, generate_series(0, 6) j,
       lateral (select 40.38 + i * 0.01 as la, -3.75 + j * 0.02 as lo) x
  union all select 1000, 14.5547, 121.0244),
pfp as (
  select count(*) n, md5(string_agg(concat_ws('|', p.id, p.business_name, coalesce(p.neighbourhood,'~'), coalesce(p.city,'~'),
    coalesce(p.whatsapp,'~'), coalesce(p.phone,'~'), coalesce(p.google_rating::text,'~'), coalesce(p.google_reviews::text,'~'),
    coalesce(p.venue_type,'~'), p.match_boost::text, coalesce(p.outreach_status,'~'), coalesce(p.status,'~'),
    coalesce(p.latitude::text,'~'), coalesce(p.longitude::text,'~'), (p.opted_out_at is not null)::text,
    coalesce(p.slug,'~'), coalesce(p.email,'~'), coalesce(p.mc_discount_pct::text,'~'), coalesce(p.booking_mode,'~'), coalesce(p.address,'~'),
    (p.booking_email is not null)::text, (coalesce(p.booking_email, p.email, '') like '%_@_%.%')::text,
    coalesce(p.fee_eur::text,'~'), coalesce(p.fee_pct::text,'~'),
    array_to_string(array(select t from unnest(array['thai','tailand','descontractur','deep','fisio','osteopat','deport','relax','relaj','piedra','stone','pareja','reflex','aroma','balin','shiatsu','facial','embaraz']) t
      where lower(unaccent_simple(coalesce(p.description,''))) like '%'||t||'%'), ' ')), E'\n' order by p.id)) h
  from partners p),
sfp as (
  select count(*) n, md5(string_agg(concat_ws('|', s.id, s.partner_id, s.name, coalesce(s.type,'~'), coalesce(s.name_en,'~'),
    coalesce(s.duration::text,'~'), s.price::text, coalesce(s.is_active::text,'~')), E'\n' order by s.id)) h
  from partner_services s),
rfp as (
  select count(*) n, md5(string_agg(concat_ws('|', x.partner_id, x.asks, x.replies, x.offers, x.wins, x.avgm, x.a24), E'\n' order by x.partner_id)) h
  from (select d.partner_id,
          count(*) filter (where d.sent_at is not null) asks,
          count(*) filter (where d.replied_at is not null) replies,
          count(*) filter (where d.sent_at is not null and (d.offered_time is not null or d.quoted_price is not null or d.outcome in ('accepted','won'))) offers,
          count(*) filter (where d.outcome = 'won') wins,
          round(avg(extract(epoch from (d.replied_at - d.sent_at))/60) filter (where d.replied_at is not null and d.sent_at is not null), 2) avgm,
          count(*) filter (where d.sent_at > now() - interval '24 hours') a24
        from request_dispatch d group by d.partner_id) x),
wfp as (
  select md5(string_agg(p.id || ':' || coalesce(mc_wa_number(p.whatsapp),'~') || ':' || coalesce(mc_wa_number(p.phone),'~') || ':' || coalesce(mc_wa_number(coalesce(p.whatsapp, p.phone)),'~'), ',' order by p.id)) h,
         count(mc_wa_number(coalesce(p.whatsapp, p.phone))) wa_ok,
         count(*) filter (where nullif(btrim(coalesce(p.whatsapp, p.phone, '')), '') is not null and mc_wa_number(coalesce(p.whatsapp, p.phone)) is null) wa_null_with_number
  from partners p),
dc as (
  select a.o, w.w_o, (select md5(coalesce(string_agg(r::text, '|' order by r.rank), '')) || ':' || count(*) from dispatch_candidates(a.a, w.w, 12) r) h
  from areas a cross join wants w),
-- match_studios and offer_studios pick one service per studio among equal
-- prices without a full tie-break (live behaviour), so the service columns can
-- differ between PostgreSQL builds. Compare the studios, their order and the
-- other columns.
ms as (
  select a.o, w.w_o, (select md5(coalesce(string_agg((r.id, r.business_name, r.slug, r.area, r.google_rating, r.google_reviews, r.venue_type, r.wa, r.registered, r.discount_pct)::text, '|'), '')) || ':' || count(*) from match_studios(a.a, w.w, null, 12) r) h
  from areas a cross join wants w),
os as (
  select a.o, w.w_o, (select md5(coalesce(string_agg((r.id, r.business_name, r.slug, r.area, r.registered, r.score, r.km)::text, '|'), '')) || ':' || count(*) from offer_studios(a.a, w.w, 5) r) h
  from areas a cross join wants w),
na as (select g.g_o, nearest_area(g.lat::float8, g.lng::float8) v from grid g),
ac as (select a.o, (select r::text from mc_area_centre(a.a) r) v from areas a)
select json_build_object(
  'partners', (select row_to_json(pfp) from pfp),
  'services', (select row_to_json(sfp) from sfp),
  'dispatch', (select row_to_json(rfp) from rfp),
  'wa', (select row_to_json(wfp) from wfp),
  'dc', (select md5(string_agg(h, ',' order by o, w_o)) from dc),
  'dc_rows', (select string_agg(split_part(h, ':', 2), ',' order by o, w_o) from dc),
  'ms', (select md5(string_agg(h, ',' order by o, w_o)) from ms),
  'ms_rows', (select string_agg(split_part(h, ':', 2), ',' order by o, w_o) from ms),
  'os', (select md5(string_agg(h, ',' order by o, w_o)) from os),
  'cc', (select md5(coalesce(string_agg(r::text, '|' order by r.rank), '')) || ':' || count(*) from cheapest_candidates(10) r),
  'na', (select md5(string_agg(coalesce(v,'~'), ',' order by g_o)) from na),
  'na_distinct', (select string_agg(distinct coalesce(v,'~'), ',') from na),
  'ac', (select md5(string_agg(coalesce(v,'~'), ',' order by o)) from ac)
) as fp;

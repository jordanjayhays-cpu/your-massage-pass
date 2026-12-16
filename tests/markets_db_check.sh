#!/usr/bin/env bash
# tests/markets_db_check.sh
#
# Checks migration supabase/migrations/20261201_markets.sql (Massage Club
# Manila, phase P1) on a throwaway local PostgreSQL. It never connects to the
# live database: it builds its own cluster in a new directory, loads a copy
# of the live definitions (tests/markets/schema_pre.sql, md5-checked against
# live) and of the live studios (the fixture), then:
#   1. compares the copy with the live fingerprint (if live_fp.json is given),
#   2. saves the 30 Nov functions' answers (tests/markets/capture_pre.sql),
#   3. proves the guard refuses a database whose functions (or the INSERT
#      policies it narrows) drifted,
#   4. applies the migration (and checks NOTIFY pgrst was sent),
#   5. proves a second apply is refused,
#   6. runs tests/markets/checks_post.sql (Madrid identical, Manila correct,
#      the public key limited to Madrid rows, a city that is off parked),
#   7. proves the DOWN block refuses while Manila rows exist, then runs it
#      and checks every definition is back (tests/markets/checks_rollback.sql),
#   8. applies the migration again on the rolled-back database.
#
# Usage:
#   MARKETS_FIXTURE=/path/to/fixture tests/markets_db_check.sh
#
# Environment:
#   MARKETS_FIXTURE  directory with partners_pub.json, partners_hidden.json,
#                    services_pub.json, rd_groups.tsv, booking_email.txt and
#                    confirmed.tsv (see tests/markets/fixture_load.sql), and
#                    optionally live_fp.json (tests/markets/fingerprint.sql run
#                    on the live database with SELECT only). Business data
#                    only; it is not kept in the repository.
#   MARKETS_WORK     a NEW directory for the cluster (default: mktemp -d)
#   MARKETS_PGPORT   TCP port on 127.0.0.1 (default 55492)
#   PGBIN            server binaries (default /usr/lib/postgresql/16/bin)
#   MARKETS_KEEP=1   leave the cluster running at the end
#
# Run as root, the server runs inside a user namespace as uid 1000 (Postgres
# refuses to run as root). Exit status 0 only when every check passed.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
# MARKETS_MIG: another copy of the migration (mutation runs); the default is the real one.
MIG=${MARKETS_MIG:-"$ROOT/supabase/migrations/20261201_markets.sql"}
T="$ROOT/tests/markets"
PGBIN=${PGBIN:-/usr/lib/postgresql/16/bin}
PORT=${MARKETS_PGPORT:-55492}
FIX=${MARKETS_FIXTURE:?set MARKETS_FIXTURE to the fixture directory (see the header of this script)}
WORK=${MARKETS_WORK:-$(mktemp -d "${TMPDIR:-/tmp}/markets_db_check.XXXXXX")}

for f in partners_pub.json partners_hidden.json services_pub.json rd_groups.tsv booking_email.txt confirmed.tsv; do
  [ -f "$FIX/$f" ] || { echo "missing fixture file $FIX/$f" >&2; exit 2; }
done
mkdir -p "$WORK"
if [ -n "$(ls -A "$WORK")" ]; then echo "MARKETS_WORK=$WORK is not empty; give a new directory" >&2; exit 2; fi

as_pg() {
  if [ "$(id -u)" = 0 ]; then unshare --user --map-user=1000 --map-group=1000 "$@"; else "$@"; fi
}
PSQL=(psql -h 127.0.0.1 -p "$PORT" -U postgres -X -q -v ON_ERROR_STOP=1)

declare -a SCRIPT_RESULTS=()
rec() { # rec PASS|FAIL "name" "detail"
  SCRIPT_RESULTS+=("$1 | $2 | ${3:-}")
}

echo "cluster: $WORK (port $PORT)"
as_pg "$PGBIN/initdb" -D "$WORK/data" -U postgres --auth=trust -E UTF8 --locale=C.UTF-8 >"$WORK/initdb.log" 2>&1
as_pg "$PGBIN/pg_ctl" -D "$WORK/data" -o "-k '' -p $PORT -c listen_addresses=127.0.0.1" -l "$WORK/pg.log" -w start >/dev/null
stop_cluster() {
  if [ "${MARKETS_KEEP:-0}" != 1 ]; then
    as_pg "$PGBIN/pg_ctl" -D "$WORK/data" -m fast -w stop >/dev/null 2>&1 || true
  fi
}
trap stop_cluster EXIT

"${PSQL[@]}" -d postgres -c "create database mc" >/dev/null

echo "== load the copy of the live schema and studios"
"${PSQL[@]}" -d mc -f "$T/schema_pre.sql"
"${PSQL[@]}" -d mc -At -v fixture="$FIX" -f "$T/fixture_load.sql"

# Definitions copied from live must be byte for byte (md5 of the body).
copy_bad=$("${PSQL[@]}" -d mc -At -c "
  select string_agg(x.sig, ' ') from (values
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
    ('bookings_needing_reminders()', 'a4ad6d865b24a71acdc757574f402c3e'),
    ('mc_want_terms(text)', 'ab2858edba17860f2a9ed7d21ef37880'),
    ('unaccent_simple(text)', 'c9c6ff26824ddf403cf24724a748604c'),
    ('mc_km(numeric,numeric,numeric,numeric)', '495aa08fdbd9bd5a3946f1920559f3ee')) x(sig, h)
  left join pg_proc p on p.oid = to_regprocedure('public.' || x.sig)
  where md5(p.prosrc) is distinct from x.h")
if [ -z "$copy_bad" ]; then rec PASS "S1 local copies of the 15 live functions match the live md5 of their bodies"
else rec FAIL "S1 local copies of the live functions match live" "$copy_bad"; fi

if [ -f "$FIX/live_fp.json" ] && command -v python3 >/dev/null; then
  "${PSQL[@]}" -d mc -At -f "$T/fingerprint.sql" >"$WORK/local_fp.json"
  parity=$(python3 -I - "$FIX/live_fp.json" "$WORK/local_fp.json" <<'PY'
import json, sys
a = json.load(open(sys.argv[1])); b = json.load(open(sys.argv[2]))
bad = [k for k in a if a[k] != b.get(k)]
print("OK " + str(len(a)) if not bad else "DIFF " + ",".join(bad))
PY
)
  if [ "${parity%% *}" = OK ]; then rec PASS "S2 the local copy answers like live (fingerprint: studios, services, dispatch history, 100 dispatch_candidates calls, match_studios, offer_studios, cheapest, nearest_area, mc_area_centre, mc_wa_number)" "${parity#OK } keys equal"
  else rec FAIL "S2 the local copy answers like live" "$parity"; fi
else
  rec PASS "S2 live fingerprint parity skipped (no live_fp.json)" ""
fi

echo "== save the 30 Nov answers"
"${PSQL[@]}" -d mc -At -f "$T/capture_pre.sql" | grep -v '^[0-9]*$' || true

echo "== guard: a database whose functions drifted is refused"
"${PSQL[@]}" -d postgres -c "create database mc_guard template mc" >/dev/null
"${PSQL[@]}" -d mc_guard -c "create or replace function public.mc_wa_number(raw text) returns text language sql immutable as \$\$ select raw \$\$" >/dev/null
if out=$("${PSQL[@]}" -d mc_guard -f "$MIG" 2>&1); then
  rec FAIL "S3 guard refuses a drifted database" "migration ran"
else
  if grep -q "differ from the 30 Nov live definitions" <<<"$out" && grep -q "mc_wa_number" <<<"$out" \
     && [ "$("${PSQL[@]}" -d mc_guard -At -c "select to_regclass('public.markets') is null and to_regclass('public.markets_rollback_20261201') is null and (select count(*) from pg_proc where proname = 'dispatch_candidates') = 1")" = t ]; then
    rec PASS "S3 guard refuses a database whose mc_wa_number drifted, and changes nothing" "$(grep -o 'written against:[^ ]*' <<<"$out" | head -1)"
  else
    rec FAIL "S3 guard refuses a drifted database" "$(tail -2 <<<"$out")"
  fi
fi
"${PSQL[@]}" -d postgres -c "drop database mc_guard" >/dev/null
# The same for an INSERT policy the migration narrows (review, 30 Nov).
"${PSQL[@]}" -d postgres -c "create database mc_guard template mc" >/dev/null
"${PSQL[@]}" -d mc_guard -c "alter policy \"anyone can log a whatsapp request\" on public.whatsapp_requests with check (first_name is not null)" >/dev/null
if out=$("${PSQL[@]}" -d mc_guard -f "$MIG" 2>&1); then
  rec FAIL "S3b guard refuses a drifted INSERT policy" "migration ran"
elif grep -q 'policy "anyone can log a whatsapp request"' <<<"$out" \
     && [ "$("${PSQL[@]}" -d mc_guard -At -c "select to_regclass('public.markets') is null")" = t ]; then
  rec PASS "S3b guard refuses a database whose whatsapp_requests INSERT policy drifted, and changes nothing"
else
  rec FAIL "S3b guard refuses a drifted INSERT policy" "$(tail -2 <<<"$out")"
fi
"${PSQL[@]}" -d postgres -c "drop database mc_guard" >/dev/null

echo "== apply the migration"
mig_out=$("${PSQL[@]}" -d mc -c "LISTEN pgrst" -f "$MIG" 2>&1) || { echo "$mig_out"; rec FAIL "S4 migration applies" "$(grep -m1 ERROR <<<"$mig_out")"; }
if grep -q 'Asynchronous notification "pgrst" with payload "reload schema"' <<<"$mig_out"; then
  rec PASS "S4 migration applies in one transaction and sends NOTIFY pgrst 'reload schema' at commit"
else
  rec FAIL "S4 migration applies and notifies PostgREST" "$(tail -3 <<<"$mig_out")"
fi

if out=$("${PSQL[@]}" -d mc -f "$MIG" 2>&1); then
  rec FAIL "S5 a second apply is refused" "it ran"
elif grep -q "already exists (applied twice?)" <<<"$out"; then
  rec PASS "S5 a second apply is refused before it changes anything"
else
  rec FAIL "S5 a second apply is refused" "$(tail -2 <<<"$out")"
fi

echo "== post-migration checks"
"${PSQL[@]}" -d mc -At -f "$T/checks_post.sql" | grep -v '^[0-9]*$' || true

echo "== rollback (DOWN block)"
sed -n '/^-- DOWN-BEGIN$/,/^-- DOWN-END$/p' "$MIG" | sed '1d;$d' | sed -E 's/^-- ?//' >"$WORK/down.sql"
if out=$("${PSQL[@]}" -d mc -f "$WORK/down.sql" 2>&1); then
  rec FAIL "S6 DOWN refuses while Manila rows exist" "it ran"
elif grep -q "rollback refused: rows outside Madrid exist" <<<"$out"; then
  rec PASS "S6 DOWN refuses while Manila rows exist (they would turn into Madrid rows)"
else
  rec FAIL "S6 DOWN refuses while Manila rows exist" "$(tail -2 <<<"$out")"
fi
"${PSQL[@]}" -d mc -c "
  set session_replication_role = replica;
  delete from public.bookings where market <> 'mad';
  delete from public.whatsapp_requests where market <> 'mad';
  delete from public.marketing_optins where market <> 'mad';
  delete from public.released_slots where partner_id in (select id from public.partners where market <> 'mad');
  delete from public.partner_services where partner_id in (select id from public.partners where market <> 'mad');
  delete from public.studio_invoices where partner_id in (select id from public.partners where market <> 'mad');
  delete from public.partners where market <> 'mad';" >/dev/null
if out=$("${PSQL[@]}" -d mc -f "$WORK/down.sql" 2>&1); then
  rec PASS "S7 DOWN runs once only Madrid rows are left"
else
  rec FAIL "S7 DOWN runs" "$(grep -m1 ERROR <<<"$out")"
fi
"${PSQL[@]}" -d mc -At -f "$T/checks_rollback.sql" | grep -v '^[0-9]*$' || true

echo "== apply again after the rollback"
if out=$("${PSQL[@]}" -d mc -f "$MIG" 2>&1); then
  again=$("${PSQL[@]}" -d mc -At -c "
    select (select count(*) from ((select ao, wo, ord, row_txt from t.dc except all
              select a.o, w.o, r.ordinality, (r.id, r.business_name, r.area, r.wa, r.km, r.fit, r.rank, r.widened, r.score, r.registered)::text
                from t.areas a cross join t.wants w cross join lateral public.dispatch_candidates(a.a, w.w, 12) with ordinality r)
             union all
             (select a.o, w.o, r.ordinality, (r.id, r.business_name, r.area, r.wa, r.km, r.fit, r.rank, r.widened, r.score, r.registered)::text
                from t.areas a cross join t.wants w cross join lateral public.dispatch_candidates(a.a, w.w, 12) with ordinality r
              except all select ao, wo, ord, row_txt from t.dc)) z)
         + (select count(*) from t.wa_partners w join public.partners p on p.id = w.id
             where public.mc_wa_number(coalesce(p.whatsapp, p.phone)) is distinct from w.w3)")
  if [ "$again" = 0 ]; then rec PASS "S8 up, down, up again: applies cleanly and Madrid answers are still the 30 Nov ones"
  else rec FAIL "S8 apply again after rollback" "$again differences"; fi
else
  rec FAIL "S8 apply again after rollback" "$(grep -m1 ERROR <<<"$out")"
fi

echo "== static checks on the files"
if grep -n $'\xe2\x80\x94' "$MIG" "$T"/*.sql "$0" >/dev/null; then rec FAIL "S9 no em dash in the migration or the tests" "$(grep -c $'\xe2\x80\x94' "$MIG")"
else rec PASS "S9 no em dash in the migration or the tests"; fi
if grep -nE 'eyJ[A-Za-z0-9_-]{20,}|sb_secret_|sk_live|re_[A-Za-z0-9]{20,}' "$MIG" >/dev/null; then rec FAIL "S10 no key text in the migration"
else rec PASS "S10 no key text in the migration (the trigger headers are rebuilt from the live definitions)"; fi
todo=$(grep -c 'TODO(jordan)' "$MIG")
if grep -q "TODO(jordan): Manila partner fee" "$MIG" && grep -q "TODO(jordan): Manila studio sending hours" "$MIG" && grep -q "TODO(jordan): Manila goes live only at P5" "$MIG"; then
  rec PASS "S11 the three unanswered defaults are marked TODO(jordan) (fee 0, 09:00-21:00 Manila, mnl disabled)" "$todo markers"
else rec FAIL "S11 TODO(jordan) markers" "$todo markers"; fi

echo
echo "================ results ================"
printf '%s\n' "${SCRIPT_RESULTS[@]}"
"${PSQL[@]}" -d mc -At -F' | ' -c "select case when ok then 'PASS' else 'FAIL' end, phase || ' ' || name, detail from t.results order by id"
db_fail=$("${PSQL[@]}" -d mc -At -c "select count(*) from t.results where not ok")
db_pass=$("${PSQL[@]}" -d mc -At -c "select count(*) from t.results where ok")
s_fail=$(printf '%s\n' "${SCRIPT_RESULTS[@]}" | grep -c '^FAIL' || true)
s_pass=$(printf '%s\n' "${SCRIPT_RESULTS[@]}" | grep -c '^PASS' || true)
echo "========================================="
echo "TOTAL: $((db_pass + s_pass)) passed, $((db_fail + s_fail)) failed"
[ $((db_fail + s_fail)) -eq 0 ]

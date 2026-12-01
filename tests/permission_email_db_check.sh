#!/usr/bin/env bash
# tests/permission_email_db_check.sh
#
# Checks migration supabase/migrations/20261202_permission_email.sql (the
# Kelly rule's one permission email, Jordan, 1 Dec 2026) on a throwaway local
# PostgreSQL. It never connects to the live database: it builds its own
# cluster in a new directory and loads tests/markets/schema_pre.sql (the copy
# of the live definitions used for the Manila P1 check), then:
#   1. proves the migration refuses a database without 20261201_markets.sql,
#   2. applies 20261201_markets.sql, then proves the guard refuses when a
#      constraint it replaces drifted,
#   3. applies the migration (NOTIFY pgrst at commit) and proves a second
#      apply is refused,
#   4. checks rows: a Madrid permission answer passes only for an email of
#      one of the four requests, as a yes or a no, channel 'email'; every
#      other Madrid and Manila row passes or fails exactly as after P1,
#   5. checks the never-twice table, its frozen rows, the status view and
#      that anon and authenticated can read none of it,
#   6. runs the DOWN block (it refuses while answers exist, then restores
#      P1's definitions byte for byte), and applies the migration again.
#
# Usage: tests/permission_email_db_check.sh
# Environment: PERM_WORK (a NEW directory, default mktemp -d), PERM_PGPORT
# (default 55494), PGBIN (default /usr/lib/postgresql/16/bin), PERM_KEEP=1.
# Run as root, the server runs inside a user namespace as uid 1000.
# Exit status 0 only when every check passed. Invented addresses only.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
MIG="$ROOT/supabase/migrations/20261202_permission_email.sql"
P1="$ROOT/supabase/migrations/20261201_markets.sql"
PGBIN=${PGBIN:-/usr/lib/postgresql/16/bin}
PORT=${PERM_PGPORT:-55494}
WORK=${PERM_WORK:-$(mktemp -d "${TMPDIR:-/tmp}/permission_db_check.XXXXXX")}
mkdir -p "$WORK"; chmod 777 "$WORK"
if [ -n "$(ls -A "$WORK")" ]; then echo "PERM_WORK=$WORK is not empty; give a new directory" >&2; exit 2; fi

as_pg() { if [ "$(id -u)" = 0 ]; then unshare --user --map-user=1000 --map-group=1000 "$@"; else "$@"; fi; }
PSQL=(psql -h 127.0.0.1 -p "$PORT" -U postgres -X -q -v ON_ERROR_STOP=1)
pass=0; fail=0
ok() { pass=$((pass + 1)); echo "PASS $1"; }
ko() { fail=$((fail + 1)); echo "FAIL $1${2:+ :: $2}"; }
# expect_ok DB "name" SQL / expect_err DB "name" "error text" SQL
expect_ok() { if out=$("${PSQL[@]}" -d "$1" -c "$3" 2>&1); then ok "$2"; else ko "$2" "$(grep -m1 ERROR <<<"$out")"; fi; }
expect_err() { if out=$("${PSQL[@]}" -d "$1" -c "$4" 2>&1); then ko "$2" "it ran"; elif grep -q "$3" <<<"$out"; then ok "$2"; else ko "$2" "$(grep -m1 ERROR <<<"$out")"; fi; }
val() { "${PSQL[@]}" -d "$1" -At -c "$2"; }

echo "cluster: $WORK (port $PORT)"
as_pg "$PGBIN/initdb" -D "$WORK/data" -U postgres --auth=trust -E UTF8 --locale=C.UTF-8 >"$WORK/initdb.log" 2>&1
as_pg "$PGBIN/pg_ctl" -D "$WORK/data" -o "-k '' -p $PORT -c listen_addresses=127.0.0.1" -l "$WORK/pg.log" -w start >/dev/null
trap '[ "${PERM_KEEP:-0}" = 1 ] || as_pg "$PGBIN/pg_ctl" -D "$WORK/data" -m fast -w stop >/dev/null 2>&1 || true' EXIT

"${PSQL[@]}" -d postgres -c "create database mc" >/dev/null
"${PSQL[@]}" -d mc -f "$ROOT/tests/markets/schema_pre.sql" >/dev/null

# 1. Before P1 ------------------------------------------------------------------------
if out=$("${PSQL[@]}" -d mc -f "$MIG" 2>&1); then ko "1 refuses a database without 20261201_markets" "it ran"
elif grep -q "20261201_markets.sql is not applied yet" <<<"$out" && [ "$(val mc "select to_regclass('public.permission_email_sends') is null")" = t ]; then
  ok "1 refuses a database without 20261201_markets, and changes nothing"
else ko "1 refuses a database without 20261201_markets" "$(grep -m1 ERROR <<<"$out")"; fi

# 2. P1, then a drifted constraint ------------------------------------------------------
"${PSQL[@]}" -d mc -f "$P1" >/dev/null 2>&1 || { echo "20261201_markets.sql did not apply on the local copy" >&2; exit 1; }
ok "2 20261201_markets.sql applies on the local copy"
want_src=$(val mc "select md5(pg_get_constraintdef(oid)) from pg_constraint where conname = 'marketing_optins_source_chk'")
want_chn=$(val mc "select md5(pg_get_constraintdef(oid)) from pg_constraint where conname = 'marketing_optins_channel_chk'")
grep -q "'marketing_optins_source_chk', '$want_src'" "$MIG" && grep -q "'marketing_optins_channel_chk', '$want_chn'" "$MIG" \
  && ok "2 the guard's md5s are the definitions P1 creates" || ko "2 the guard's md5s are the definitions P1 creates" "source $want_src channel $want_chn"
p1_src=$(val mc "select pg_get_constraintdef(oid) from pg_constraint where conname = 'marketing_optins_source_chk'")
p1_chn=$(val mc "select pg_get_constraintdef(oid) from pg_constraint where conname = 'marketing_optins_channel_chk'")
p1_view=$(val mc "select md5(pg_get_viewdef('public.marketing_status'::regclass, true))")
"${PSQL[@]}" -d postgres -c "create database mc_drift template mc" >/dev/null
"${PSQL[@]}" -d mc_drift -c "alter table public.marketing_optins drop constraint marketing_optins_channel_chk; alter table public.marketing_optins add constraint marketing_optins_channel_chk check (channel is not null)" >/dev/null
if out=$("${PSQL[@]}" -d mc_drift -f "$MIG" 2>&1); then ko "2 guard refuses a drifted channel constraint" "it ran"
elif grep -q "differ from the definitions 20261201_markets.sql creates: marketing_optins_channel_chk" <<<"$out" && [ "$(val mc_drift "select to_regclass('public.permission_email_sends') is null")" = t ]; then
  ok "2 guard refuses a drifted channel constraint, and changes nothing"
else ko "2 guard refuses a drifted channel constraint" "$(grep -m1 ERROR <<<"$out")"; fi
"${PSQL[@]}" -d postgres -c "drop database mc_drift" >/dev/null

# 3. Apply --------------------------------------------------------------------------
mig_out=$("${PSQL[@]}" -d mc -c "LISTEN pgrst" -f "$MIG" 2>&1) || true
if grep -q 'Asynchronous notification "pgrst" with payload "reload schema"' <<<"$mig_out"; then ok "3 applies in one transaction and sends NOTIFY pgrst"
else ko "3 applies" "$(grep -m1 ERROR <<<"$mig_out")"; fi
if out=$("${PSQL[@]}" -d mc -f "$MIG" 2>&1); then ko "3 a second apply is refused" "it ran"
elif grep -q "already applied" <<<"$out"; then ok "3 a second apply is refused"; else ko "3 a second apply is refused" "$(grep -m1 ERROR <<<"$out")"; fi
[ "$(val mc "select md5(pg_get_viewdef('public.marketing_status'::regclass, true))")" = "$p1_view" ] \
  && ok "3 marketing_status (what senders read) is untouched" || ko "3 marketing_status is untouched"

# 4. Rows -----------------------------------------------------------------------------
INS="insert into public.marketing_optins (email, phone, psid, user_id, source, request_id, channel, action, wording, wording_lang, market) values"
W="'Would you like Massage Club to email you occasional offers?', 'en'"
expect_ok  mc "4 permission yes: an email, request 50, channel email" "$INS ('cliente.uno@correo.invalid', null, null, null, 'permission_email', 50, 'email', 'yes', $W, 'mad')"
expect_ok  mc "4 permission no: request 126" "$INS ('cliente.dos@correo.invalid', null, null, null, 'permission_email', 126, 'email', 'no', $W, 'mad')"
expect_ok  mc "4 the market default is Madrid" "insert into public.marketing_optins (email, source, request_id, channel, action, wording) values ('cliente.tres@correo.invalid', 'permission_email', 67, 'email', 'yes', 'x')"
expect_err mc "4 refused: request 51 (not one of the four)" "marketing_optins_permission_chk" "$INS ('cliente.uno@correo.invalid', null, null, null, 'permission_email', 51, 'email', 'yes', $W, 'mad')"
expect_err mc "4 refused: no request id" "marketing_optins_permission_chk" "$INS ('cliente.uno@correo.invalid', null, null, null, 'permission_email', null, 'email', 'yes', $W, 'mad')"
expect_err mc "4 refused: channel email+whatsapp (the email asks about email only)" "marketing_optins_permission_chk" "$INS ('cliente.uno@correo.invalid', null, null, null, 'permission_email', 50, 'email+whatsapp', 'yes', $W, 'mad')"
expect_err mc "4 refused: a phone on the row" "marketing_optins_permission_chk" "$INS ('cliente.uno@correo.invalid', '34600111222', null, null, 'permission_email', 50, 'email', 'yes', $W, 'mad')"
expect_err mc "4 refused: no email" "marketing_optins_permission_chk" "$INS (null, '34600111222', null, null, 'permission_email', 50, 'email', 'yes', $W, 'mad')"
expect_err mc "4 refused: withdraw (the unsubscribe path writes those)" "marketing_optins_permission_chk" "$INS ('cliente.uno@correo.invalid', null, null, null, 'permission_email', 50, 'email', 'withdraw', $W, 'mad')"
expect_err mc "4 refused: a signed-in account on the row" "marketing_optins_permission_chk" "$INS ('cliente.uno@correo.invalid', null, null, '11111111-2222-3333-4444-555555555555', 'permission_email', 50, 'email', 'yes', $W, 'mad')"
expect_err mc "4 refused: a Manila permission row" "violates check constraint" "$INS ('cliente.uno@correo.invalid', null, null, null, 'permission_email', 50, 'email', 'yes', $W, 'mnl')"
expect_err mc "4 Madrid unchanged: go_page with channel email is still refused" "marketing_optins_channel_chk" "$INS ('cliente.uno@correo.invalid', null, null, null, 'go_page', 512, 'email', 'yes', $W, 'mad')"
expect_ok  mc "4 Madrid unchanged: go_page email+whatsapp" "$INS ('cliente.uno@correo.invalid', null, null, null, 'go_page', 512, 'email+whatsapp', 'yes', $W, 'mad')"
expect_ok  mc "4 Madrid unchanged: an unsubscribe withdraw" "$INS ('cliente.uno@correo.invalid', null, null, null, 'unsubscribe', null, 'email+whatsapp', 'withdraw', $W, 'mad')"
expect_err mc "4 Madrid unchanged: messenger is Manila only" "violates check constraint" "$INS (null, null, '1234567', null, 'messenger', null, 'email+messenger', 'yes', $W, 'mad')"
expect_ok  mc "4 Manila unchanged: a Messenger yes under a PSID" "$INS (null, null, '1234567', null, 'messenger', null, 'email+messenger', 'yes', $W, 'mnl')"
expect_ok  mc "4 Manila unchanged: a Messenger yes with channel email" "$INS (null, null, '1234567', null, 'messenger', null, 'email', 'yes', $W, 'mnl')"

# 5. The never-twice table and the view -------------------------------------------------------
expect_ok  mc "5 a send is claimed for request 50" "insert into public.permission_email_sends (request_id) values (50)"
expect_err mc "5 a second claim for request 50 is refused (never twice)" "permission_email_sends_pkey" "insert into public.permission_email_sends (request_id) values (50)"
expect_err mc "5 a claim for request 51 is refused" "permission_email_sends_who_chk" "insert into public.permission_email_sends (request_id) values (51)"
expect_ok  mc "5 the claim is marked sent" "update public.permission_email_sends set sent_at = now(), resend_id = 're_1' where request_id = 50 and sent_at is null"
expect_err mc "5 a sent row cannot change" "already sent" "update public.permission_email_sends set sent_at = null where request_id = 50"
expect_ok  mc "5 a failed claim keeps its error" "insert into public.permission_email_sends (request_id) values (110); update public.permission_email_sends set error = 'resend 500' where request_id = 110"
expect_err mc "5 the service role cannot delete a claim (only the owner, by hand)" "permission denied" "set role service_role; delete from public.permission_email_sends where request_id = 110"
v=$(val mc "select string_agg(request_id || ':' || answer || ':' || (sent_at is not null), ',' order by request_id) from public.permission_email_status")
[ "$v" = "50:yes:true,110:not answered:false" ] && ok "5 permission_email_status: sent and answered, claimed and silent" || ko "5 permission_email_status" "$v"
expect_ok  mc "5 a later no is the latest answer" "insert into public.marketing_optins (email, source, request_id, channel, action, wording) values ('cliente.uno@correo.invalid', 'permission_email', 50, 'email', 'no', 'x')"
[ "$(val mc "select answer from public.permission_email_status where request_id = 50")" = no ] && ok "5 the view shows the latest answer" || ko "5 the view shows the latest answer"
for role in anon authenticated; do
  expect_err mc "5 $role cannot read permission_email_sends" "permission denied" "set role $role; select * from public.permission_email_sends"
  expect_err mc "5 $role cannot read permission_email_status" "permission denied" "set role $role; select * from public.permission_email_status"
  expect_err mc "5 $role cannot write marketing_optins" "permission denied" "set role $role; $INS ('cliente.uno@correo.invalid', null, null, null, 'permission_email', 50, 'email', 'yes', $W, 'mad')"
done
expect_ok  mc "5 the service role reads the view" "set role service_role; select * from public.permission_email_status"
[ "$(val mc "select action from public.marketing_status where kind = 'email' and contact = 'cliente.uno@correo.invalid'")" = no ] \
  && ok "5 marketing_status counts the permission answer like any other" || ko "5 marketing_status counts the permission answer"

# 6. DOWN, then apply again ----------------------------------------------------------------
# 20261201's DOWN must refuse while this migration is applied (rollback order:
# this DOWN first). Without the view's dependency on marketing_optins.market it
# ran and silently dropped marketing_optins_permission_chk with the column.
sed -n '/^-- DOWN-BEGIN$/,/^-- DOWN-END$/p' "$P1" | sed '1d;$d' | sed -E 's/^-- ?//' >"$WORK/p1_down.sql"
"${PSQL[@]}" -d postgres -c "create database mc_p1down template mc" >/dev/null
# (Section 4's Manila rows go too: 20261201's DOWN refuses while any exist, for its own reason.)
"${PSQL[@]}" -d mc_p1down -c "delete from public.marketing_optins where source = 'permission_email' or market <> 'mad'; alter table public.permission_email_sends disable trigger permission_email_sends_frozen; delete from public.permission_email_sends;" >/dev/null
if out=$("${PSQL[@]}" -d mc_p1down -f "$WORK/p1_down.sql" 2>&1); then ko "6 20261201's DOWN refuses while this migration is applied" "it ran"
elif grep -q "depend" <<<"$out" && [ "$(val mc_p1down "select count(*) from pg_constraint where conname = 'marketing_optins_permission_chk'")" = 1 ] \
     && [ "$(val mc_p1down "select to_regclass('public.markets') is not null")" = t ]; then
  ok "6 20261201's DOWN refuses while this migration is applied (nothing dropped)"
else ko "6 20261201's DOWN refuses while this migration is applied" "$(grep -m1 ERROR <<<"$out")"; fi
"${PSQL[@]}" -d postgres -c "drop database mc_p1down" >/dev/null
sed -n '/^-- DOWN-BEGIN$/,/^-- DOWN-END$/p' "$MIG" | sed '1d;$d' | sed -E 's/^-- ?//' >"$WORK/down.sql"
if out=$("${PSQL[@]}" -d mc -f "$WORK/down.sql" 2>&1); then ko "6 DOWN refuses while answers exist" "it ran"
elif grep -q "rollback refused" <<<"$out"; then ok "6 DOWN refuses while answers or sends exist"; else ko "6 DOWN refuses" "$(grep -m1 ERROR <<<"$out")"; fi
"${PSQL[@]}" -d mc -c "delete from public.marketing_optins where source = 'permission_email'; alter table public.permission_email_sends disable trigger permission_email_sends_frozen; delete from public.permission_email_sends;" >/dev/null
if "${PSQL[@]}" -d mc -f "$WORK/down.sql" >/dev/null 2>&1; then ok "6 DOWN runs once nothing is recorded"; else ko "6 DOWN runs"; fi
[ "$(val mc "select pg_get_constraintdef(oid) from pg_constraint where conname = 'marketing_optins_source_chk'")" = "$p1_src" ] \
  && [ "$(val mc "select pg_get_constraintdef(oid) from pg_constraint where conname = 'marketing_optins_channel_chk'")" = "$p1_chn" ] \
  && [ "$(val mc "select count(*) from pg_constraint where conname = 'marketing_optins_permission_chk'")" = 0 ] \
  && [ "$(val mc "select to_regclass('public.permission_email_sends') is null and to_regclass('public.permission_email_status') is null")" = t ] \
  && ok "6 DOWN restores P1's two constraints byte for byte and removes the rest" || ko "6 DOWN restores P1's definitions"
if "${PSQL[@]}" -d mc -f "$MIG" >/dev/null 2>&1; then ok "6 the migration applies again after DOWN"; else ko "6 the migration applies again after DOWN"; fi
# Rollback in the documented order: this DOWN, then 20261201's, back to the pre-P1 copy.
"${PSQL[@]}" -d postgres -c "create database mc_order template mc" >/dev/null
"${PSQL[@]}" -d mc_order -c "delete from public.marketing_optins where market <> 'mad'" >/dev/null
if "${PSQL[@]}" -d mc_order -f "$WORK/down.sql" >/dev/null 2>&1 && "${PSQL[@]}" -d mc_order -f "$WORK/p1_down.sql" >/dev/null 2>&1 \
   && [ "$(val mc_order "select to_regclass('public.markets') is null and to_regclass('public.permission_email_sends') is null")" = t ]; then
  ok "6 rollback in order (this DOWN, then 20261201's) runs and removes both"
else ko "6 rollback in order"; fi
"${PSQL[@]}" -d postgres -c "drop database mc_order" >/dev/null

echo
echo "permission_email_db_check: $pass passed, $fail failed"
[ "$fail" = 0 ]

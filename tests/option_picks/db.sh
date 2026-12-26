#!/usr/bin/env bash
# The pick reader (supabase/migrations/20261226_option_picks.sql) on a throwaway
# local PostgreSQL. Never connects to the live database.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-/usr/lib/postgresql/16/bin}; PORT=${PORT:-55496}
W=$(mktemp -d); chmod 777 "$W"
as_pg() { if [ "$(id -u)" = 0 ]; then unshare --user --map-user=1000 --map-group=1000 "$@"; else "$@"; fi; }
trap 'as_pg "$PGBIN/pg_ctl" -D "$W/d" -m immediate stop >/dev/null 2>&1 || true' EXIT
as_pg "$PGBIN/initdb" -D "$W/d" -U postgres -A trust -E UTF8 --locale=C.UTF-8 >/dev/null
as_pg "$PGBIN/pg_ctl" -D "$W/d" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=" -l "$W/log" -w start >/dev/null
P=(psql -h 127.0.0.1 -p "$PORT" -U postgres -X -q -v ON_ERROR_STOP=1)
"${P[@]}" -f tests/option_picks/stub.sql
"${P[@]}" -f supabase/migrations/20261226_option_picks.sql
"${P[@]}" -f tests/option_picks/cases.sql

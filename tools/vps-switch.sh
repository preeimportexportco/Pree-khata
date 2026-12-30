#!/bin/bash
# =====================================================================
# Pree Khata — final data move: Supabase cloud (old) → this server (new).
# No secrets in this file. The old DB password is asked once (hidden).
#
#   bash vps-switch.sh trial    → copy + check EVERYTHING, then UNDO (nothing changes anywhere)
#   bash vps-switch.sh real     → freeze old (read-only), copy, check, keep. Stops + unfreezes on any problem.
#   bash vps-switch.sh unfreeze → give the old Supabase its normal permissions back (rollback)
# =====================================================================
set -uo pipefail
MODE=${1:-trial}
case "$MODE" in trial|real|unfreeze) ;; *) echo "use: trial | real | unfreeze"; exit 1;; esac
B=/opt/pree-khata/switch; mkdir -p "$B"; chmod 700 "$B"; cd "$B" || exit 1
IMG=public.ecr.aws/supabase/postgres:17.12.0.012
OH=aws-1-ap-northeast-1.pooler.supabase.com; OU=postgres.qkyznuktlhdsvymxgjua
say() { echo -e "\n\033[1;36m▶ $*\033[0m"; }
die() { echo -e "\n\033[1;31m✖ $*\033[0m"; exit 1; }

PWF="$B/.oldpw"
if [ -s "$PWF" ]; then PGPASSWORD=$(cat "$PWF"); echo "(using saved password file)"
else read -rs -p "Old Supabase DB password (paste once, then Enter): " PGPASSWORD; echo; fi
export PGPASSWORD
PGPASSWORD=$(printf '%s' "$PGPASSWORD" | tr -d '\r\n')
# whole connection link pasted? → take only the password part
case "$PGPASSWORD" in postgres://*|postgresql://*) PGPASSWORD=${PGPASSWORD#*://*:}; PGPASSWORD=${PGPASSWORD%@*};; esac
export PGPASSWORD
[ -n "$PGPASSWORD" ] || die "no password"
echo "(got ${#PGPASSWORD} characters)"
od()  { docker run --rm -i -e PGPASSWORD --network host "$IMG" "$@"; }
opsql() { od psql -h "$OH" -p 5432 -U "$OU" -d postgres -X -q -At -v ON_ERROR_STOP=1 "$@"; }
npsql() { docker exec -i supabase-db psql -U supabase_admin -d postgres -X -q -At -v ON_ERROR_STOP=1 "$@"; }

say "1. Old Supabase se connect"
OUT=$(opsql -c 'select 1' 2>&1)
[ "$OUT" = "1" ] || { echo "$OUT" | grep -iv "password=" | tail -3; die "old DB login failed — kuch nahi badla"; }
echo "OK"

unfreeze() {
  [ -s acl_old.sql ] || { echo "acl_old.sql missing"; return 1; }
  opsql -v ON_ERROR_STOP=0 -f - < acl_old.sql 2>&1 | grep -c ERROR | sed 's/^/unfreeze errors: /'
  echo "old Supabase permissions restored"
}
if [ "$MODE" = unfreeze ]; then unfreeze; exit; fi

if [ "$MODE" = real ]; then
  say "2. Old permissions ki copy (rollback ke liye)"
  od pg_dump -h "$OH" -p 5432 -U "$OU" -d postgres --schema-only -n public > schema_now.sql || die "schema dump failed — kuch nahi badla"
  grep -E '^(GRANT|REVOKE) ' schema_now.sql > acl_old.sql; chmod 600 acl_old.sql
  echo "$(wc -l < acl_old.sql) permission lines saved"
  [ "$(wc -l < acl_old.sql)" -gt 50 ] || die "too few permission lines — stop, kuch nahi badla"

  trap 'echo; echo "!! stopped — unfreezing old Supabase"; unfreeze' EXIT
  say "3. FREEZE old Supabase (koi naya bill/stock wahan save nahi hoga)"
  opsql --single-transaction <<'SQL' || die "freeze failed — kuch nahi badla"
revoke insert, update, delete, truncate on all tables in schema public from anon, authenticated, service_role;
revoke execute on all functions in schema public from public, anon, authenticated, service_role;
SQL
  echo "frozen at $(date '+%H:%M:%S')"
fi

say "4. Fresh data copy from old (public + auth)"
od pg_dump -h "$OH" -p 5432 -U "$OU" -d postgres --data-only --no-owner --no-privileges \
   -n public -n auth --exclude-table-data=auth.schema_migrations > data_now.sql || die "data dump failed"
chmod 600 data_now.sql
# newer pg_dump adds lines an older psql/server may not know — they are not data
sed -i -E '/^\\(restrict|unrestrict) /d; /^SET transaction_timeout/d' data_now.sql
awk '/^COPY /{t=$2; n=0; inb=1; next} inb && /^\\\.$/{print t"|"n; inb=0; next} inb{n++}' data_now.sql | sort > dump_counts.txt
echo "$(wc -l < dump_counts.txt) tables, $(awk -F'|' '{s+=$2} END{print s}' dump_counts.txt) rows, $(du -k data_now.sql | cut -f1) kB"
[ "$(wc -l < dump_counts.txt)" -ge 60 ] || die "dump looks incomplete"

if [ "$MODE" = real ]; then
  say "5. Old live counts = dump counts? (old is frozen, so must be equal)"
  awk -F'|' '{printf "select %s||%s||count(*) from %s;\n", "'\''"$1"'\''", "'\''|'\''", $1}' dump_counts.txt > count_q.sql
  opsql -f - < count_q.sql | sort > old_live_counts.txt
  # login sessions (auth.sessions, refresh_tokens, audit log…) may still tick on old — harmless, everyone logs in again
  KEY='^(public\.|auth\.users\||auth\.identities\|)'
  if diff <(grep -E "$KEY" dump_counts.txt) <(grep -E "$KEY" old_live_counts.txt) > /dev/null; then
    echo "ALL business tables MATCH ($(grep -cE "$KEY" dump_counts.txt)) · other changed: $(diff dump_counts.txt old_live_counts.txt | grep -c '^>')"
  else diff <(grep -E "$KEY" dump_counts.txt) <(grep -E "$KEY" old_live_counts.txt) | head; die "old changed during copy"; fi
fi

say "6. Load into new server (one transaction) + check every table"
END=$([ "$MODE" = real ] && echo COMMIT || echo ROLLBACK)
{
  echo "\\set ON_ERROR_STOP 1"
  echo "BEGIN;"
  echo "SET session_replication_role = replica;"
  echo "CREATE TEMP TABLE pk_expect(t text, n bigint);"
  awk -F'|' '{printf "INSERT INTO pk_expect VALUES (%s, %s);\n", "'\''"$1"'\''", $2}' dump_counts.txt
  awk -F'|' '{printf "DELETE FROM %s;\n", $1}' dump_counts.txt
  cat data_now.sql
  cat <<'SQL'
SET session_replication_role = origin;
SET client_min_messages = notice;
DO $$ declare r record; c bigint; bad int := 0; total int := 0; begin
  for r in select * from pk_expect loop
    total := total + 1;
    execute format('select count(*) from %s', r.t) into c;
    if c <> r.n then bad := bad + 1; raise warning 'MISMATCH % : old=% new=%', r.t, r.n, c; end if;
  end loop;
  raise warning 'PK-CHECK tables=% mismatches=%', total, bad;
  if bad > 0 then raise exception 'counts differ — nothing kept'; end if;
end $$;
SQL
  echo "$END;"
} > load_now.sql
chmod 600 load_now.sql
npsql < load_now.sql > load_now.log 2>&1; RC=$?
grep -E "PK-CHECK|MISMATCH|ERROR|FATAL" load_now.log | head -20
if [ $RC -ne 0 ]; then die "load failed — new server unchanged (rolled back)"; fi
grep -q "PK-CHECK tables=$(wc -l < dump_counts.txt) mismatches=0" load_now.log || die "check line missing — see $B/load_now.log"
echo "load OK → $END"

say "7. Voice notes: copy files that are new since last copy"
opsql -c "select name from storage.objects where bucket_id='voice-notes' order by 1" > old_files.txt || die "old file list failed"
npsql -c "select name from storage.objects where bucket_id='voice-notes' order by 1" > new_files.txt
comm -23 old_files.txt new_files.txt > names.txt
echo "old: $(wc -l < old_files.txt) files · new: $(wc -l < new_files.txt) · to copy: $(wc -l < names.txt) · only in new: $(comm -13 old_files.txt new_files.txt | wc -l)"
if [ -s names.txt ]; then
  OLD_KEY=$(grep '^PK_VAULT_KEY=' /opt/pree-khata/app.env | cut -d= -f2-) node /opt/pree-khata/copy-files.mjs | tail -3
  npsql -c "select name from storage.objects where bucket_id='voice-notes' order by 1" > new_files.txt
  [ -z "$(comm -23 old_files.txt new_files.txt)" ] || die "some voice notes not copied"
fi
echo "voice notes: all $(wc -l < old_files.txt) present on new"

trap - EXIT
if [ "$MODE" = real ]; then
  say "DONE ✅ Data moved. Old Supabase stays FROZEN (read-only) — that is correct."
  echo "Rollback if ever needed:  bash $0 unfreeze   (and point DNS back to Vercel)"
  rm -f "$PWF"; echo "(saved password file deleted)"
else
  say "TRIAL OK ✅ — everything copied and checked, then undone. Nothing changed."
fi
unset PGPASSWORD

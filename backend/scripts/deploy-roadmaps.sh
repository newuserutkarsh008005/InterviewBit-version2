#!/usr/bin/env bash
# Puts the roadmaps on a database: 1) backup, 2) migrations, 3) import the four roadmap files, then checks the counts.
# It touches whatever DATABASE_URL / DIRECT_URL point at, so it prints the host and waits for you to type it before changing anything.
#   Rehearsal on a local database:  DATABASE_URL=... DIRECT_URL=... ./scripts/deploy-roadmaps.sh
#   Real run (reads ../.env):       ./scripts/deploy-roadmaps.sh --env-file
set -euo pipefail
cd "$(dirname "$0")/.."
# Read only the two keys, as text: sourcing the file would cut a URL at its "&".
if [ "${1:-}" = "--env-file" ]; then
  for key in DATABASE_URL DIRECT_URL; do
    val=$(grep -m1 "^$key=" ../.env | cut -d= -f2- | sed -E "s/^[\"']//; s/[\"']\$//")
    export "$key=$val"
  done
fi
: "${DATABASE_URL:?DATABASE_URL is not set}"; : "${DIRECT_URL:?DIRECT_URL is not set}"
host=$(node -e 'const u=new URL(process.argv[1]);console.log(u.hostname+u.pathname)' "$DIRECT_URL")
echo "Target database: $host"
echo "Migrations waiting:"; npx prisma migrate status 2>&1 | grep -E "have not yet been applied|^[0-9]{14}_|up to date|Following" || true
if [ -z "${CONFIRM_HOST:-}" ]; then read -r -p "Type the host/database above to continue: " typed; else typed="$CONFIRM_HOST"; fi
[ "$typed" = "$host" ] || { echo "Not the same. Nothing was changed."; exit 1; }

mkdir -p ../backups; file="../backups/$(date +%Y%m%d-%H%M%S)-$(echo "$host" | tr '/.' '__').dump"
# pg_dump must be at least as new as the server, so use the newest one installed.
server=$(psql "$DIRECT_URL" -Atc "show server_version_num" | cut -c1-2)
dump=pg_dump; best=$(pg_dump --version | grep -oE '[0-9]+' | head -1)
for d in /opt/homebrew/opt/postgresql@*/bin/pg_dump /usr/local/opt/postgresql@*/bin/pg_dump; do
  [ -x "$d" ] || continue; v=$("$d" --version | grep -oE '[0-9]+' | head -1); [ "$v" -gt "$best" ] && { best=$v; dump=$d; }
done
[ "$best" -ge "$server" ] || { echo "pg_dump is version $best but the server is $server. Install a newer one (brew install postgresql@$server) and run again. Nothing was changed."; exit 1; }
echo "1/3 Backup (pg_dump $best, server $server) -> $file"; "$dump" --format=custom --no-owner --file "$file" "$DIRECT_URL"
restore="${dump%pg_dump}pg_restore"; "$restore" --list "$file" >/dev/null && echo "    backup readable"

echo "2/3 Migrations"; npx prisma migrate deploy

echo "3/3 Import roadmaps"
for r in fullstack cloud ml cloud-ml; do npx tsx src/modules/roadmaps/import.cli.ts "../docs/roadmap/$r.json" | tail -1; done

echo "Check:"; psql "$DIRECT_URL" -At -c "select r.slug, count(distinct s.id) stages from \"Roadmap\" r left join \"RoadmapStage\" s on s.\"roadmapId\"=r.id group by 1 order by 1" 2>&1 || true
echo "Done. Backup kept at $file"

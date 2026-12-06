#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
case "${1:-modes}" in
  modes) database=tide_reply_modes_test; suite=tests/reply-modes.test.ts ;;
  voice) database=tide_voice_test; suite=tests/live-voice-queue.test.ts ;;
  desktop) database=tide_desktop_modes_test; suite=desktop.integration.test.mjs ;;
  *) exit 2 ;;
esac
pgbin=$(pg_config --bindir)
scratch=$(mktemp -d /tmp/tide-voice-pg.XXXXXXXX)
runner=()
if (( EUID == 0 )); then
  chown postgres "$scratch"
  runner=(runuser -u postgres --)
fi
pgctl() {
  (cd "$scratch" && "${runner[@]}" "$pgbin/pg_ctl" -D "$scratch/data" "$@")
}
cleanup() {
  if [[ -s "$scratch/data/postmaster.pid" ]]; then pgctl -w -m fast stop >/dev/null || return 1; fi
  if [[ "$scratch" == /tmp/tide-voice-pg.???????? ]]; then rm -rf -- "$scratch"; fi
}
trap cleanup EXIT
pguser=$(id -un)
(cd "$scratch" && "${runner[@]}" "$pgbin/initdb" -D "$scratch/data" -U "$pguser" \
  --auth-local=peer --auth-host=reject --encoding=UTF8 --no-locale --no-sync >/dev/null)
pgctl -w -l "$scratch/postgres.log" -o "-c listen_addresses='' -c unix_socket_directories='$scratch' -c unix_socket_permissions=0700 -p 15414" start >/dev/null
psql=(env -i PATH="$PATH" "$pgbin/psql" -X -q -v ON_ERROR_STOP=1 -h "$scratch" -p 15414 -U "$pguser")
"${psql[@]}" -d postgres -c "CREATE DATABASE $database"
if [[ "$pguser" != tide_copilot ]]; then "${psql[@]}" -d "$database" -c 'CREATE ROLE tide_copilot'; fi
# The live workspace snapshot also reads the most recent speech segment (empty in this fixture).
for migration in schema.sql agent.sql desktop-replies.sql participants.sql next_plans.sql postlive/schema.sql postlive/live-asr.sql review_archives.sql; do
  "${psql[@]}" -d "$database" -f "$migration"
done
if [[ "$database" != tide_reply_modes_test ]]; then "${psql[@]}" -d "$database" -f reply-modes.sql; fi
if [[ "$database" == tide_desktop_modes_test ]]; then
  env -i PATH="$PATH" TZ=Asia/Shanghai TMPDIR="$scratch" TIDE_DB="$database" TIDE_VOICE_TEST_SOCKET="$scratch" TIDE_FORECAST="$scratch/no-forecast" \
    node --input-type=module - <<'JS'
import { userInfo } from "node:os";
import { db } from "./workspace.ts";
Object.assign(db.options,{ host:process.env.TIDE_VOICE_TEST_SOCKET, port:15414, user:userInfo().username });
await import("./desktop.integration.test.mjs");
JS
  exit
fi
env -i PATH="$PATH" TZ=Asia/Shanghai TIDE_DB="$database" TIDE_VOICE_TEST_SOCKET="$scratch" TIDE_FORECAST="$scratch/forecast.json" \
  TIDE_HUB_SOCKET="$scratch/no-collector" node --test "$suite"

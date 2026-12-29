#!/bin/sh
# Checks the running system the way a person uses it. CI runs it on a throw-away copy:
# it replaces the database with a backup, so do not run it on data you want to keep.
set -eu
url=http://localhost:3000
file=local/demo-accounts.txt
jar=$(mktemp)

password=$(tr -d '\r' < "$file" | grep '^סיסמה: ' | tail -1 | cut -d' ' -f2)
call() { curl -fsS -b "$jar" -c "$jar" -H "origin: $url" -H 'content-type: application/json' "$@"; }
sign_in() { call -d "{\"email\":\"dana@macharkach.local\",\"password\":\"$password\"}" "$url/api/auth/login" > /dev/null; }
tasks() {
  call -d '{"query":null,"category":null,"status":null,"date":null,"today":"2027-01-01","deleted":false,"cursor":null,"limit":100}' \
    "$url/api/tasks/search" | grep -o '"title"' | wc -l | tr -d ' '
}
add_task() {
  call -d "{\"id\":null,\"fields\":{\"title\":\"$1\"},\"expectedVersion\":null,\"operationId\":\"$(cat /proc/sys/kernel/random/uuid)\"}" \
    "$url/api/tasks/save" > /dev/null
}
expect() { [ "$2" = "$3" ] || { echo "FAILED: $1 (expected $2, got $3)"; exit 1; }; echo "ok: $1"; }

curl -fsS "$url/" | grep -q '<html' && echo 'ok: the app opens'
sign_in
expect 'example tasks' 4 "$(tasks)"
add_task 'after start'

docker compose restart
docker compose up -d --wait
expect 'tasks survive a restart' 5 "$(tasks)"

docker compose exec -T db sh /scripts/backup.sh
dump=$(docker compose exec -T db sh -c 'ls -t /backups | head -1' | tr -d '\r')
add_task 'after backup'
expect 'one more task after the backup' 6 "$(tasks)"

docker compose exec -T db sh -c 'echo broken > /backups/broken.dump'
if docker compose exec -T db sh /scripts/restore.sh broken.dump 2> /dev/null; then echo 'FAILED: a broken backup was accepted'; exit 1; fi
docker compose exec -T db rm /backups/broken.dump
expect 'a broken backup changes nothing' 6 "$(tasks)"

docker compose stop app
docker compose exec -T db sh /scripts/restore.sh "$dump"
docker compose up -d --wait
expect 'restore brings back the saved state' 5 "$(tasks)"

docker compose exec -T app npm run -s demo:reset-passwords
password=$(tr -d '\r' < "$file" | grep '^סיסמה: ' | tail -1 | cut -d' ' -f2)
sign_in
echo 'ok: new demo passwords work'
docker compose exec -T app npm run -s demo:fill -- --yes
expect 'the demo data is ready' 18 "$(tasks)"
rm -f "$jar"

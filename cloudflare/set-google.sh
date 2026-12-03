#!/bin/bash
# Turns on Sign in with Google (README, "Sign in with Google"): asks for the OAuth
# client's id and secret (the secret without echo), writes the id to .env and stores the
# secret as the Worker secret GOOGLE_CLIENT_SECRET. Then run ./deploy.sh.
#
#   ./set-google.sh          set both
#   ./set-google.sh --off    back to the password login (removes the secret; deploy after)
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
cd "$HERE"

set_id() {
  if grep -q '^GOOGLE_CLIENT_ID=' .env; then
    sed -i "s|^GOOGLE_CLIENT_ID=.*|GOOGLE_CLIENT_ID=$1|" .env
  else
    printf 'GOOGLE_CLIENT_ID=%s\n' "$1" >> .env
  fi
}

if [[ "${1:-}" == --off ]]; then
  set_id ''
  ./wr secret delete GOOGLE_CLIENT_SECRET </dev/null || true
  echo "Google sign-in off; ./deploy.sh to apply"
  exit 0
fi

read -rp 'Google OAuth client id: ' id
[[ "$id" =~ ^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$ ]] || { echo "that is not a client id, nothing changed" >&2; exit 1; }
read -rsp 'Client secret: ' secret; echo
[[ -n "$secret" ]] || { echo "empty, nothing changed" >&2; exit 1; }

printf '%s' "$secret" | WR_STDIN=1 ./wr secret put GOOGLE_CLIENT_SECRET >/dev/null
unset secret
set_id "$id"
echo "stored; now ./deploy.sh"

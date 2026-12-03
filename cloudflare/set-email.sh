#!/bin/bash
# Links a profile to the email it signs in with under Sign in with Google (README,
# "Sign in with Google"). The address lives only in D1, never in this public repo.
#
#   ./set-email.sh --remote                       list profiles and their emails
#   ./set-email.sh --remote <profile> <email>     set it (profile by name, any case)
#   ./set-email.sh --remote <profile> -           clear it
#   (--local: wrangler dev's local D1)
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
cd "$HERE"

where="${1:-}"
[[ "$where" == --remote || "$where" == --local ]] || { echo "say --remote or --local first" >&2; exit 1; }

list() {
  ./wr d1 execute DB "$where" --json --command 'SELECT name, email FROM profiles ORDER BY created_at' </dev/null |
    python3 -c 'import json,sys
for r in json.load(sys.stdin)[0]["results"]: print("%-16s %s" % (r["name"], r["email"] or "-"))'
}

if [[ $# -eq 1 ]]; then list; exit 0; fi
[[ $# -eq 3 ]] || { echo "usage: $0 --remote|--local [<profile> <email>|-]" >&2; exit 1; }

name="$2"
email=$(printf '%s' "$3" | tr '[:upper:]' '[:lower:]')
if [[ "$email" == - ]]; then
  value=NULL
else
  [[ "$email" =~ ^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$ ]] || { echo "not an email address: $3" >&2; exit 1; }
  value="'$email'"
fi
[[ "$name" =~ ^[[:alnum:][:space:]._-]+$ ]] || { echo "odd profile name, nothing changed" >&2; exit 1; }

n=$(./wr d1 execute DB "$where" --json \
  --command "SELECT COUNT(*) AS n FROM profiles WHERE lower(name) = lower('$name')" </dev/null |
  python3 -c 'import json,sys; print(json.load(sys.stdin)[0]["results"][0]["n"])')
[[ "$n" == 1 ]] || { echo "no single profile named $name; profiles:" >&2; list >&2; exit 1; }

./wr d1 execute DB "$where" --command "UPDATE profiles SET email = $value WHERE lower(name) = lower('$name')" \
  </dev/null >/dev/null
list

#!/usr/bin/env bash
# Stream the custom-format dump straight to the recipient. No plaintext dump
# or private key is written on the database host. Only complete files appear.
set -euo pipefail
umask 077
if [[ $# != 4 || ! -s "$3" || -e "$4" || -L "$4" ]]; then
  echo "Usage: $0 postgres-container database recipient-public-key.asc new-file.dump.gpg" >&2
  exit 2
fi
case "$2" in mdm|fesmu_salaria) ;; *) echo "Expected mdm or fesmu_salaria" >&2; exit 2;; esac
tmp=$(mktemp "$4.XXXXXXXX")
trap 'rm -f -- "$tmp"' EXIT
docker exec "$1" pg_dump -U postgres --format=custom --dbname="$2" |
  gpg --batch --no-options --no-default-recipient --no-encrypt-to --recipient-file "$3" --encrypt >"$tmp"
ln "$tmp" "$4"

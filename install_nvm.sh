#!/usr/bin/env bash
set -eo pipefail
cd "$(dirname "$0")"
export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
if [ ! -s "$NVM_DIR/nvm.sh" ]; then
  installer="$(mktemp)"
  trap 'rm -f -- "$installer"' EXIT
  version=v0.40.4
  digest=4b7412c49960c7d31e8df72da90c1fb5b8cccb419ac99537b737028d497aba4f
  curl -fsSL "https://raw.githubusercontent.com/nvm-sh/nvm/$version/install.sh" -o "$installer"
  if command -v sha256sum >/dev/null; then
    printf '%s  %s\n' "$digest" "$installer" | sha256sum -c -
  else
    printf '%s  %s\n' "$digest" "$installer" | shasum -a 256 -c -
  fi
  mkdir -p "$NVM_DIR"
  NVM_INSTALL_VERSION="$version" bash "$installer"
fi
. "$NVM_DIR/nvm.sh" --no-use
nvm install

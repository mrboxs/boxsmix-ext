#!/usr/bin/env bash
set -euo pipefail
: "${GITHUB_REPOSITORY:?Missing GitHub repository}"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# Check even when sync was a no-op. A previous run may have timed out after pushing.
git fetch --depth=1 origin refs/heads/marketplace
git show FETCH_HEAD:dist/boxsmix.js > "$work/bundle.js"

verify_cdn() {
  local path="gh/$GITHUB_REPOSITORY@$1/dist/boxsmix.js"
  local expected=$2
  curl -fsS --max-time 30 "https://purge.jsdelivr.net/$path" || echo "::warning::Purge failed for $path"
  for attempt in {1..12}; do
    if curl -fsSL --max-time 15 "https://cdn.jsdelivr.net/$path?time=$(date +%s%3N)" -o "$work/cdn.js" &&
      cmp -s "$expected" "$work/cdn.js"; then
      echo "Verified $path"
      return 0
    fi
    sleep 15
  done
  echo "::error::CDN verification failed for $path"
  return 1
}

verify_cdn marketplace "$work/bundle.js"
verify_cdn master dist/boxsmix.js

#!/usr/bin/env bash
# Run from a clean master checkout. Only the distribution branch is written.
set -euo pipefail
: "${GITHUB_REPOSITORY:?Missing GitHub repository}"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

jq -e '
  .branch == "marketplace" and .main == "dist/boxsmix.js" and
  .readme == "marketplace/README.md" and .preview == "assets/preview.png"
' manifest.json >/dev/null

# Resolve latest on every invocation, including retries of old release jobs.
release=$(gh api "repos/$GITHUB_REPOSITORY/releases/latest")
tag=$(jq -er 'select(.draft == false and .prerelease == false) | .tag_name' <<<"$release")
[[ $tag =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]
digest=$(jq -er '.assets[] | select(.name == "boxsmix.js" and .state == "uploaded") | .digest' <<<"$release")
[[ $digest =~ ^sha256:[0-9a-f]{64}$ ]]

mkdir "$work/dist"
gh release download "$tag" --repo "$GITHUB_REPOSITORY" --pattern boxsmix.js --dir "$work/dist"
if [[ $tag == v0.2.2 ]]; then
  # Last release before checksum files. Pin the exact bundle from its tag.
  echo '54ecfd1fb98d3e438831131b5e4ce11f066548055ff4f8ea1c9d1bd223111025  boxsmix.js' > "$work/dist/boxsmix.js.sha256"
else
  gh release download "$tag" --repo "$GITHUB_REPOSITORY" --pattern boxsmix.js.sha256 --dir "$work/dist"
fi
(
  cd "$work/dist"
  printf '%s  boxsmix.js\n' "${digest#sha256:}" | cmp - boxsmix.js.sha256
  sha256sum boxsmix.js | cmp - boxsmix.js.sha256
)

# The legacy script in master has the same path as the published bundle.
# Stage only listing assets and the two verified downloads in a private index.
export GIT_INDEX_FILE="$work/index"
git read-tree --empty
git add manifest.json marketplace/README.md assets/preview.png LICENSE THIRD_PARTY_LICENSES
for file in dist/boxsmix.js dist/boxsmix.js.sha256; do
  git update-index --add --cacheinfo "100644,$(git hash-object -w "$work/$file"),$file"
done
tree=$(git write-tree)
parent=()
remote=$(git ls-remote origin refs/heads/marketplace)
if [[ -n $remote ]]; then
  git fetch --depth=1 origin refs/heads/marketplace
  if [[ $(git rev-parse 'FETCH_HEAD^{tree}') == "$tree" ]]; then
    echo "Marketplace already matches $tag"
    exit 0
  fi
  parent=(-p FETCH_HEAD)
fi

commit=$(git -c user.name='github-actions[bot]' \
  -c user.email='41898282+github-actions[bot]@users.noreply.github.com' \
  commit-tree "$tree" "${parent[@]}" -m "Publish Boxsmix $tag to Marketplace")
git push origin "$commit:refs/heads/marketplace"

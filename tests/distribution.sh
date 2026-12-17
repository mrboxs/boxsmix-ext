#!/usr/bin/env bash
# Exercise the production sync against a private local remote, without GitHub credentials.
set -euo pipefail
root=$(pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE
export GITHUB_REPOSITORY=mrboxs/boxsmix-ext

mkdir "$work/bin" "$work/release" "$work/source"
export PATH="$work/bin:$PATH" FIXTURE="$work/release"
cp build/extension/boxsmix.js "$FIXTURE"
(
  cd "$FIXTURE"
  sha256sum boxsmix.js > boxsmix.js.sha256
)
export TAG=v0.2.3 DIGEST
DIGEST=$(cut -d' ' -f1 "$FIXTURE/boxsmix.js.sha256")
cat > "$work/bin/gh" <<'MOCK'
#!/usr/bin/env bash
set -eu
if [[ $1 == api ]]; then
  [[ $2 == "repos/$GITHUB_REPOSITORY/releases/latest" ]]
  printf '{"tag_name":"%s","draft":false,"prerelease":false,"assets":[{"name":"boxsmix.js","state":"uploaded","digest":"sha256:%s"}]}' "$TAG" "$DIGEST"
else
  [[ "$*" == "release download $TAG --repo $GITHUB_REPOSITORY --pattern "* ]]
  cp "$FIXTURE/$7" "$9"
fi
MOCK
cat > "$work/bin/curl" <<'MOCK'
#!/usr/bin/env bash
set -eu
case "$4" in
  https://purge.jsdelivr.net/*) exit 0 ;;
  https://cdn.jsdelivr.net/gh/mrboxs/boxsmix-ext@master/dist/boxsmix.js\?*) cp dist/boxsmix.js "$6" ;;
  https://cdn.jsdelivr.net/gh/mrboxs/boxsmix-ext@marketplace/dist/boxsmix.js\?*) cp "$FIXTURE/boxsmix.js" "$6" ;;
  *) exit 1 ;;
esac
MOCK
printf '#!/usr/bin/env bash\nexit 0\n' > "$work/bin/sleep"
chmod +x "$work/bin/"*
git init -q --bare "$work/remote"
cp --parents manifest.json marketplace/README.md assets/preview.png LICENSE THIRD_PARTY_LICENSES dist/boxsmix.js "$work/source"
cd "$work/source"
git init -q -b master
git remote add origin "$work/remote"
git add .
git -c user.name=test -c user.email=test@example.org commit -qm initial

sync_release() { bash "$root/scripts/sync-marketplace.sh"; }
marketplace_head() { git --git-dir="$work/remote" rev-parse refs/heads/marketplace; }
expect_failure() {
  if "$@" > "$work/failure.log" 2>&1; then
    echo "Unexpected success: $*" >&2
    exit 1
  fi
}

sync_release
published=$(marketplace_head)
git show "$published:dist/boxsmix.js" | cmp - "$FIXTURE/boxsmix.js"
git show "$published:dist/boxsmix.js.sha256" | cmp - "$FIXTURE/boxsmix.js.sha256"
test "$(git ls-tree -r --name-only "$published" | wc -l)" = 7
git diff --exit-code HEAD
sync_release
test "$(marketplace_head)" = "$published"
bash "$root/scripts/verify-cdn.sh"

TAG=v0.2.4-beta expect_failure sync_release
DIGEST=$(printf '%064d' 0) expect_failure sync_release
echo corrupt >> "$FIXTURE/boxsmix.js"
expect_failure sync_release
expect_failure bash "$root/scripts/verify-cdn.sh"
test "$(marketplace_head)" = "$published"

# A new verified release advances the branch without rewriting its history.
printf '/* new release */\n' > "$FIXTURE/boxsmix.js"
(cd "$FIXTURE" && sha256sum boxsmix.js > boxsmix.js.sha256)
DIGEST=$(cut -d' ' -f1 "$FIXTURE/boxsmix.js.sha256")
TAG=v0.2.4 sync_release
test "$(git rev-parse "$(marketplace_head)^")" = "$published"
bash "$root/scripts/verify-cdn.sh"
echo "Distribution checks passed"

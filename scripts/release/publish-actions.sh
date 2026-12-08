#!/usr/bin/env bash
# Publishes the preview action to github.com/hot-updater/actions, where
# workflows use it as hot-updater/actions/preview@v<version>.
#
# Run it after a release is on npm, from a checkout of that release, with your
# own `gh` sign-in: the repository holds no key that can write there.
#
#   bash scripts/release/publish-actions.sh 1.2.0
#
# It copies actions/preview and actions/shared without their specs, commits
# them as `hot-updater v<version>`, tags v<version>, and moves v<major> to it.
set -euo pipefail

version="${1:?usage: publish-actions.sh <version>}"
major="v${version%%.*}"
root="$(cd "$(dirname "$0")/../.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

gh repo clone hot-updater/actions "$work/actions" -- --quiet
cd "$work/actions"
if git rev-parse --verify --quiet "refs/tags/v$version" >/dev/null; then
  echo "hot-updater/actions already has v$version." >&2
  exit 1
fi

git rm -rq --ignore-unmatch preview shared
mkdir -p preview/src shared
cp "$root/actions/preview/action.yml" preview/
find "$root/actions/preview/src" -maxdepth 1 -name '*.mjs' -exec cp {} preview/src/ \;
find "$root/actions/shared" -maxdepth 1 -name '*.mjs' -exec cp {} shared/ \;
cp "$root/LICENSE" LICENSE
cat >README.md <<EOF
# Hot Updater GitHub Actions

\`\`\`yaml
- uses: hot-updater/actions/preview@v$version
\`\`\`

[Pull request previews](https://hot-updater.dev/docs/guides/pull-request-previews)
describes the inputs and a complete workflow. Use the tag of the hot-updater
release your project installs.

This repository is published from
[gronxb/hot-updater](https://github.com/gronxb/hot-updater/tree/main/actions),
where issues and pull requests go.
EOF

git add -A
git commit -qm "hot-updater v$version" --allow-empty
git tag "v$version"
git tag -f "$major" >/dev/null
git push -q origin HEAD:main "v$version"
git push -qf origin "$major"
echo "Published hot-updater/actions v$version ($major)."

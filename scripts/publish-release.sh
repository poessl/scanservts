#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 4 ]]; then
  echo "Usage: $0 VERSION RELEASE_NOTES OCI_ARCHIVE SOURCE_ARCHIVE" >&2
  exit 1
fi
version=$1
notes=$2
oci=$3
source_archive=$4
node scripts/release-notes.mjs "$version" --check
[[ "${GITHUB_REPOSITORY:?}" == poessl/scanservts ]]
image="ghcr.io/$GITHUB_REPOSITORY"
asset="${source_archive##*/}"
[[ "$asset" == "scanservts-$version-source.tar.gz" ]]
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT

lookup_manifest() {
  local tag=$1
  if skopeo inspect --raw "docker://$image:$tag" > "$work/$tag.json" 2> "$work/error"; then
    return 0
  fi
  if grep -qi 'manifest unknown' "$work/error"; then
    return 1
  fi
  cat "$work/error" >&2
  exit 1
}

skopeo inspect --raw "oci-archive:$oci" > "$work/expected.json"
if lookup_manifest "$version"; then
  cmp "$work/expected.json" "$work/$version.json"
fi

source_digest="sha256:$(sha256sum "$source_archive" | cut -d' ' -f1)"
gh api --paginate --slurp "/repos/$GITHUB_REPOSITORY/releases?per_page=100" > "$work/releases.json"
release=$(jq -c --arg tag "$version" '[.[][] | select(.tag_name == $tag)] | first // empty' "$work/releases.json")
if [[ -z "$release" ]]; then
  gh release create --repo "$GITHUB_REPOSITORY" --draft --verify-tag \
    --title "$version" --notes-file "$notes" "$version"
  release_id=$(gh release view --repo "$GITHUB_REPOSITORY" "$version" --json databaseId --jq '.databaseId')
  release=$(gh api "/repos/$GITHUB_REPOSITORY/releases/$release_id")
fi
[[ "$(jq -r '.body' <<<"$release")" == "$(cat "$notes")" ]]
release_id=$(jq -r '.id' <<<"$release")
release_asset() {
  jq -c --arg asset "$asset" '[.assets[] | select(.name == $asset)] | first // empty'
}
existing=$(release_asset <<<"$release")
if [[ -n "$existing" && "$(jq -r '.state' <<<"$existing")" == starter &&
      "$(jq -r '.draft' <<<"$release")" == true ]]; then
  asset_id=$(jq -er '.id' <<<"$existing")
  gh api --method DELETE "/repos/$GITHUB_REPOSITORY/releases/assets/$asset_id"
  existing=
fi
if [[ -z "$existing" ]]; then
  [[ "$(jq -r '.draft' <<<"$release")" == true ]]
  gh release upload --repo "$GITHUB_REPOSITORY" "$version" "$source_archive"
  existing=$(gh api "/repos/$GITHUB_REPOSITORY/releases/$release_id" | release_asset)
fi
jq -e --arg digest "$source_digest" '.state == "uploaded" and .digest == $digest' <<<"$existing" > /dev/null

if [[ "$(jq -r '.draft' <<<"$release")" == true ]]; then
  mark_latest=true
  while IFS= read -r other; do
    if node scripts/release-notes.mjs "$other" --check &&
      node scripts/release-notes.mjs "$version" --older-than "$other"; then
      mark_latest=false
      break
    fi
  done < <(jq -r '.[][] | select(.draft == false and .prerelease == false) | .tag_name' "$work/releases.json")
  gh release edit --repo "$GITHUB_REPOSITORY" "$version" --draft=false "--latest=$mark_latest"
fi
curl --fail --silent --show-error --location --head --retry 4 --retry-all-errors \
  "https://github.com/$GITHUB_REPOSITORY/releases/download/$version/$asset" > /dev/null

if [[ ! -s "$work/$version.json" ]]; then
  skopeo copy --all --preserve-digests --retry-times 3 "oci-archive:$oci" "docker://$image:$version"
fi
lookup_manifest "$version"
cmp "$work/expected.json" "$work/$version.json"

if lookup_manifest latest; then
  if cmp -s "$work/$version.json" "$work/latest.json"; then
    exit 0
  fi
  current=$(skopeo inspect --config "docker://$image:latest" |
    jq -er '.config.Labels["org.opencontainers.image.version"]')
  node scripts/release-notes.mjs "$current" --check
  if node scripts/release-notes.mjs "$version" --older-than "$current"; then
    printf 'Leaving latest on %s.\n' "$current"
    exit 0
  fi
  if [[ "$current" == "$version" ]]; then
    echo "latest and the version tag have different digests for $version" >&2
    exit 1
  fi
fi
skopeo copy --all --preserve-digests --retry-times 3 "docker://$image:$version" "docker://$image:latest"
lookup_manifest latest
cmp "$work/$version.json" "$work/latest.json"

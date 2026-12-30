#!/usr/bin/env bash
set -euo pipefail
umask 022

if [[ $# != 5 ]]; then
  echo "Usage: $0 VERSION REVISION OUTPUT_FILE NATIVE_IMAGE OTHER_IMAGE" >&2
  exit 1
fi

version=$1
revision=$2
output=$3
shift 3
if ! [[ "$version" =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ &&
        "$revision" =~ ^[0-9a-f]{40}$ && "${output##*/}" == "scanservts-${version}-source.tar.gz" ]]; then
  echo "Expected a stable version, full commit SHA and versioned archive filename." >&2
  exit 1
fi
if [[ -n "$(git ls-tree "$revision" -- tasks.md)" ]]; then
  echo "Local tasks.md must be absent from the source commit." >&2
  exit 1
fi

source_url="https://github.com/poessl/scanservts/releases/download/$version/${output##*/}"
for image in "$@"; do
  labels=$(docker image inspect --format '{{json .Config.Labels}}' "$image")
  jq -e --arg version "$version" --arg revision "$revision" --arg url "$source_url" '
    .["org.opencontainers.image.version"] == $version and
    .["org.opencontainers.image.revision"] == $revision and
    .["dev.poessl.scanservts.corresponding-source"] == $url
  ' <<<"$labels" > /dev/null
done

mkdir -p "$(dirname "$output")"
stage=$(mktemp -d "$(dirname "$output")/.source.XXXXXX")
trap 'rm -rf -- "$stage"' EXIT
directory="scanservts-$version"
root="$stage/$directory"
git archive --prefix="$directory/" "$revision" | tar -xf - -C "$stage"
mkdir "$root/component-source"
source_dir="$root/component-source"
printf 'Version: %s\nRevision: %s\nCorresponding source: %s\n' \
  "$version" "$revision" "$source_url" > "$root/SOURCE-METADATA.txt"

"$root/scripts/collect-debian-source.sh" "$source_dir/debian" "$@"
node "$root/scripts/collect-js-source.mjs" "$source_dir/javascript" "$@"

base=$(sed -n 's/^ARG NODE_IMAGE=//p' "$root/Dockerfile")
if ! [[ "$base" =~ @sha256:[0-9a-f]{64}$ ]]; then
  echo "The release Docker base must be pinned by digest." >&2
  exit 1
fi
docker buildx imagetools inspect --raw "$base" > "$source_dir/node-base-index.json"
jq -e '[.manifests[] | select(.platform.os == "linux" and
  (.platform.architecture == "amd64" or .platform.architecture == "arm64"))] | length == 2' \
  "$source_dir/node-base-index.json" > /dev/null
jq -r '.manifests[] | select(.platform.os == "linux" and
  (.platform.architecture == "amd64" or .platform.architecture == "arm64")) |
  .annotations["org.opencontainers.image.revision"]' "$source_dir/node-base-index.json" \
  | sort -u > "$stage/base-revisions"
while IFS= read -r base_revision; do
  [[ "$base_revision" =~ ^[0-9a-f]{40}$ ]]
  curl --fail --silent --show-error --location --retry 3 \
    "https://codeload.github.com/nodejs/docker-node/tar.gz/$base_revision" \
    --output "$source_dir/docker-node-$base_revision.tar.gz"
done < "$stage/base-revisions"

if [[ -d "$root/tests" && -f "$root/LICENSE" && -f "$root/pnpm-lock.yaml" &&
      -x "$root/docker/entrypoint.sh" && ! -e "$root/tasks.md" ]]; then
  epoch=$(git show -s --format=%ct "$revision")
  python3 - "$stage" "$directory" "$epoch" <<'PYTHON'
import gzip
from pathlib import Path
import sys
import tarfile

stage, directory, epoch = sys.argv[1:]
stage = Path(stage)

def normalize(member):
    member.mtime = int(epoch)
    member.uid = member.gid = 0
    member.uname = member.gname = "root"
    member.pax_headers = {}
    return member

with (stage / "source.tar.gz").open("wb") as file:
    with gzip.GzipFile(filename="", mode="wb", fileobj=file, mtime=0, compresslevel=1) as compressed:
        with tarfile.open(fileobj=compressed, mode="w|") as archive:
            archive.add(stage / directory, arcname=directory, filter=normalize)
PYTHON
else
  echo "The archived commit is missing required project source or contains tasks.md." >&2
  exit 1
fi
bytes=$(wc -c < "$stage/source.tar.gz")
if (( bytes >= 2147483648 )); then
  echo "The source asset exceeds GitHub's 2 GiB limit." >&2
  exit 1
fi
mv "$stage/source.tar.gz" "$output"
printf '%s (%s bytes)\n' "$output" "$bytes"

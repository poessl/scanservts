#!/bin/sh
set -eu
export LC_ALL=C

die() {
  printf '%s\n' "$*" >&2
  exit 1
}

[ "$#" -ge 2 ] || die "Usage: $0 OUTPUT_DIR IMAGE [IMAGE...]"
output=$1
shift
mkdir -p -- "$output"
output=$(cd -- "$output" && pwd -P)
staging=$output/.collecting
mkdir -- "$staging"
trap 'rm -rf -- "$staging"' EXIT
[ "$(ls -A -- "$output")" = .collecting ] || die "Output directory must be empty: $output"

format='${db:Status-Status}\t${binary:Package}\t${Version}\t${Architecture}\t${source:Package}\t${source:Version}\n'
printf 'image\tplatform\timage_id\n' > "$staging/images.tsv"
: > "$staging/source-versions"
for image do
  image_id=$(docker image inspect --format '{{.Id}}' -- "$image")
  platform=$(docker image inspect --format '{{.Os}}/{{.Architecture}}' -- "$image_id")
  case "$platform" in
    linux/amd64|linux/arm64) arch=${platform#linux/} ;;
    *) die "Unsupported image platform: $platform ($image)" ;;
  esac
  inventory=$staging/packages-$arch.tsv
  [ ! -e "$inventory" ] || die "Provide one image per architecture ($arch)."

  docker run --rm --network none --platform "$platform" --entrypoint /usr/bin/dpkg-query \
    "$image_id" -W "-f=$format" > "$staging/dpkg-status"
  awk -F '\t' '
    BEGIN { OFS = FS }
    $1 == "installed" {
      if ($5 !~ /^[a-z0-9][a-z0-9+.-]*$/ || $6 !~ /^[0-9][a-zA-Z0-9.+:~-]*$/) exit 1
      print $2, $3, $4, $5, $6
    }
  ' "$staging/dpkg-status" > "$staging/packages"
  [ -s "$staging/packages" ] || die "No installed Debian packages found in $image."
  printf 'binary_package\tbinary_version\tbinary_architecture\tsource_package\tsource_version\n' > "$inventory"
  sort "$staging/packages" >> "$inventory"
  cut -f4,5 "$staging/packages" >> "$staging/source-versions"

  docker run --rm --network none --platform "$platform" --entrypoint /bin/cat \
    "$image_id" /etc/apt/sources.list.d/debian.sources > "$staging/apt.sources"
  if [ -f "$staging/debian.sources" ]; then
    cmp -s "$staging/debian.sources" "$staging/apt.sources" ||
      die "The images use different Debian archives ($image)."
  else
    cp "$staging/apt.sources" "$staging/debian.sources"
    download_image=$image_id
    download_platform=$platform
  fi
  printf '%s\t%s\t%s\n' "$image" "$platform" "$image_id" >> "$staging/images.tsv"
done
printf 'source_package\tsource_version\n' > "$staging/sources.tsv"
sort -u "$staging/source-versions" >> "$staging/sources.tsv"
rm -- "$staging/dpkg-status" "$staging/packages" "$staging/source-versions" "$staging/apt.sources"
mkdir -- "$staging/pool"

docker run --rm -i --platform "$download_platform" \
  --mount "type=bind,src=$staging,dst=/out" --entrypoint /bin/sh \
  "$download_image" -s -- "$(id -u)" "$(id -g)" <<'DOWNLOAD'
set -eu
export LC_ALL=C
uid=$1
gid=$2

# The slim runtime lacks a system CA bundle. Use Node's bundled roots for HTTPS
# while APT verifies Debian's signed indexes and each downloaded file.
node --input-type=module -e '
  import { rootCertificates } from "node:tls";
  process.stdout.write(rootCertificates.join("\n") + "\n");
' > /tmp/source-ca.pem
sed -e 's/^Types:.*/Types: deb-src/' -e '/^URIs:/s|http://|https://|g' \
  /out/debian.sources > /tmp/debian-source.sources

source_apt() {
  apt-get -o Dir::Etc::sourcelist=/tmp/debian-source.sources \
    -o Dir::Etc::sourceparts=- -o Acquire::https::CaInfo=/tmp/source-ca.pem \
    -o Acquire::Retries=3 "$@"
}
source_apt -o APT::Update::Error-Mode=any update -q

tab=$(printf '\t')
{
  read -r header
  while IFS="$tab" read -r package version; do
    printf 'Collecting Debian source %s=%s\n' "$package" "$version" >&2
    work=$(mktemp -d)
    chown _apt "$work"
    cd "$work"
    source_apt source --download-only --only-source -qq "$package=$version"

    set -- ./*.dsc
    if [ "$#" -ne 1 ] || [ ! -f "$1" ] ||
       [ "$(sed -n 's/^Source: //p' "$1")" != "$package" ] ||
       [ "$(sed -n 's/^Version: //p' "$1")" != "$version" ]; then
      printf 'Unexpected Debian source descriptor for %s=%s\n' "$package" "$version" >&2
      exit 1
    fi
    awk '
      /^Checksums-Sha256:$/ { checksums = 1; next }
      checksums && /^[^[:space:]]/ { exit }
      checksums && NF == 3 { print $1 "  " $3 }
    ' "$1" > /tmp/source.sha256
    sha256sum --check --strict --quiet /tmp/source.sha256

    # Debian epochs use a colon, which cannot appear in filenames on Windows.
    version_dir=$(printf '%s' "$version" | tr ':' '_')
    destination=/out/pool/$package/$version_dir
    install -d -o "$uid" -g "$gid" -- "/out/pool/$package" "$destination"
    install -m 0644 -o "$uid" -g "$gid" -- ./* "$destination/"
    cd /
    rm -rf -- "$work"
  done
} < /out/sources.tsv
DOWNLOAD

for path in "$staging"/*; do
  mv -- "$path" "$output/"
done
rmdir -- "$staging"
trap - EXIT

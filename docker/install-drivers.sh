#!/bin/sh
set -eu
export DEBIAN_FRONTEND=noninteractive

set -f
set -- ${SCANSERVTS_DRIVERS:-}
set +f
for driver do
  case "$driver" in
    airscan|hplip|brscan4|brscan5) ;;
    *) echo "Unsupported scanner driver: $driver" >&2; exit 1 ;;
  esac
done

apt_updated=false
staging=
trap '[ -z "$staging" ] || rm -rf "$staging"' EXIT

installed() {
  [ "$(dpkg-query -W -f='${db:Status-Status}' "$1" 2>/dev/null)" = installed ]
}

update_apt() {
  if [ "$apt_updated" = false ]; then
    apt-get update -o APT::Update::Error-Mode=any
    apt_updated=true
  fi
}

install_packages() {
  apt-get install -y --no-install-recommends "$@"
}

enable_backend() {
  if ! grep -qsxF "$1" /etc/sane.d/dll.conf /etc/sane.d/dll.d/*; then
    printf '%s\n' "$1" > "/etc/sane.d/dll.d/scanservts-$1.conf"
  fi
}

download_package() (
  ulimit -f 32768
  node --input-type=module -e '
    import { createWriteStream } from "node:fs";
    import { pipeline } from "node:stream/promises";
    const [url, path] = process.argv.slice(1);
    const response = await fetch(url, {
      redirect: "error",
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) throw new Error(`Brother driver download failed (HTTP ${response.status})`);
    await pipeline(response.body, createWriteStream(path, { flags: "wx" }));
  ' "$1" "$2"
)

install_brother() {
  backend=$1
  sha256=$2
  if [ "$(dpkg --print-architecture)" != amd64 ]; then
    echo "$backend requires a linux/amd64 container." >&2
    exit 1
  fi
  if installed "$backend"; then
    return
  fi
  if [ -z "$staging" ]; then
    staging=$(mktemp -d)
    chmod 755 "$staging"
  fi
  package=$staging/$backend.deb
  mounted=/drivers/$backend.deb
  if [ -e "$mounted" ] || [ -n "$sha256" ]; then
    if [ ! -r "$mounted" ] || [ "${#sha256}" -ne 64 ]; then
      echo "Mount $mounted and provide its SHA-256 checksum." >&2
      exit 1
    fi
    case "$sha256" in
      *[!0-9a-fA-F]*) echo "Invalid SHA-256 checksum for $backend." >&2; exit 1 ;;
    esac
    cp "$mounted" "$package"
  else
    sha256=$4
    echo "Downloading $backend from Brother."
    download_package "$3" "$package"
  fi
  chmod 644 "$package"
  printf '%s  %s\n' "$sha256" "$package" | sha256sum -c -
  if [ "$(dpkg-deb -f "$package" Package)" != "$backend" ] ||
     [ "$(dpkg-deb -f "$package" Architecture)" != amd64 ]; then
    echo "Expected the amd64 Debian package for $backend." >&2
    exit 1
  fi
  if ! install_packages "$package"; then
    update_apt
    install_packages "$package"
  fi
}

for driver do
  case "$driver" in
    airscan) package=sane-airscan backend=airscan ;;
    hplip) package=libsane-hpaio backend=hpaio ;;
    brscan4|brscan5)
      case "$driver" in
        brscan4)
          install_brother "$driver" "${BRSCAN4_SHA256:-}" \
            https://download.brother.com/welcome/dlf105200/brscan4-0.4.11-1.amd64.deb \
            027b73648722ac8c8eb1a9c419d284a6562cc763feac9740a2b75a683b092972
          ;;
        brscan5)
          install_brother "$driver" "${BRSCAN5_SHA256:-}" \
            https://download.brother.com/welcome/dlf104033/brscan5-1.7.0-0.amd64.deb \
            9c3a200db3dc7b2b3332dff8c5226b4f3ee560d20b2e1f4918b1faf7124517b2
          if ! installed python3; then
            update_apt
            install_packages python3
          fi
          ;;
      esac
      enable_backend "$driver"
      "$(dirname "$0")/configure-brother.sh" "$driver"
      continue
      ;;
  esac
  if ! installed "$package"; then
    update_apt
    install_packages "$package"
  fi
  enable_backend "$backend"
done

if [ "$apt_updated" = true ]; then
  rm -rf /var/lib/apt/lists/*
fi

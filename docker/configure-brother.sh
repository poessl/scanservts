#!/bin/sh
set -eu

case "${1:-}" in
  brscan4)
    config=brsaneconfig4 prefix=BRSCAN4
    devices=${BRSCAN4_DEVICES:-} model=${BRSCAN4_MODEL:-} ip=${BRSCAN4_IP:-}
    ;;
  brscan5)
    config=brsaneconfig5 prefix=BRSCAN5
    devices=${BRSCAN5_DEVICES:-} model=${BRSCAN5_MODEL:-} ip=${BRSCAN5_IP:-}
    ;;
  *) echo "Unsupported Brother backend." >&2; exit 1 ;;
esac

register() {
  "$config" -r "$1" >/dev/null 2>&1 || true
  "$config" -a "name=$1" "model=$2" "ip=$3"
}

if [ -n "$devices" ]; then
  if [ -n "$ip$model" ]; then
    echo "Use either ${prefix}_DEVICES or ${prefix}_IP and ${prefix}_MODEL." >&2
    exit 1
  fi
  while [ -n "$devices" ]; do
    device=${devices%%;*}
    case "$devices" in
      *';'*) devices=${devices#*;} ;;
      *) devices= ;;
    esac
    case "$device" in
      *,*,*,*|,*|*,,*|*,)
        echo "Each Brother scanner needs name,model,ip." >&2
        exit 1
        ;;
      *,*,*) ;;
      *)
        echo "Each Brother scanner needs name,model,ip." >&2
        exit 1
        ;;
    esac
    name=${device%%,*}
    model_and_ip=${device#*,}
    register "$name" "${model_and_ip%%,*}" "${model_and_ip#*,}"
  done
elif [ -n "$ip" ] || [ -n "$model" ]; then
  if [ -z "$ip" ]; then
    echo "Set the Brother scanner address." >&2
    exit 1
  fi
  if [ -z "$model" ]; then
    echo "Set the Brother scanner model." >&2
    exit 1
  fi
  register scanservts "$model" "$ip"
fi

#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")"
project_dir="$(pwd -P)"
original_dir="$(cd .. && pwd -P)/work/toolchain/node-v24.24.0-darwin-arm64/bin"
if [[ -x "$original_dir/node" ]]; then
  export PATH="$original_dir:$PATH"
fi

test_port=8092
test_url="http://127.0.0.1:$test_port/"

for pid in $(lsof -tiTCP:"$test_port" -sTCP:LISTEN || true); do
  server_dir="$(lsof -a -p "$pid" -d cwd -Fn | sed -n 's/^n//p')"
  case "$server_dir" in
    "$project_dir")
      open "$test_url"
      exit 0
      ;;
    *)
      printf 'Port %s bruges allerede af en anden tjeneste.\n' "$test_port" >&2
      exit 1
      ;;
  esac
done

exec node scripts/preview-web.cjs "$test_port"

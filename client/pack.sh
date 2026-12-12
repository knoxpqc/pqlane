#!/usr/bin/env bash
# Build the CLI tarball served at /cli/. Usage: pack.sh <lane URL>
set -euo pipefail
cd "$(dirname "$0")"
url="${1:?lane URL}"
printf '{"url":"%s"}\n' "$url" > lane.json
python3 - <<'PY'
import json; p='package.json'; d=json.load(open(p)); d['files']=['cli.mjs','pqlane.mjs','lane.json']; json.dump(d,open(p,'w'),indent=2)
PY
mkdir -p ../web/public/cli
npm pack --silent --pack-destination ../web/public/cli >/dev/null
ls -la ../web/public/cli

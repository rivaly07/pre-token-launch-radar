#!/usr/bin/env bash
# Render the three screenshots the dossier needs, from the built dashboard, and prove they differ.
# Usage: scripts/shots.sh <out-dir-with-dashboard> <repo-dir>
set -euo pipefail
OUT="${1:?out dir}"
REPO="${2:?repo dir}"
SHOTS="$REPO/screenshots"
mkdir -p "$SHOTS"
rm -f "$SHOTS"/*.png "$SHOTS"/*.jpg

FARM_SLUG=$(python3 - "$OUT/data.js" <<'PY'
import json, sys
raw = open(sys.argv[1]).read()
data = json.loads(raw[raw.index('{'):raw.rindex('}') + 1])
farm = [r for r in data['rows'] if r['verdict'] == 'FARM']
farm.sort(key=lambda r: -r['implied_value_usd'])
print(farm[0]['slug'])
PY
)
echo "top FARM row: $FARM_SLUG"

shot () {  # name, url-suffix
  local name="$1" suffix="$2"
  /usr/bin/chromium --headless --no-sandbox --disable-gpu --hide-scrollbars \
    --virtual-time-budget=8000 --window-size=1440,1400 \
    --screenshot="/tmp/$name.png" "file://$OUT/dashboard/index.html$suffix" >/dev/null 2>&1
  convert "/tmp/$name.png" -quality 82 "$SHOTS/$name.jpg"
  identify "$SHOTS/$name.jpg"
}

shot "1-board" ""
shot "2-detail" "?mode=detail&slug=$FARM_SLUG"
shot "3-filtered" "?mode=filter&verdict=FARM"

python3 - "$SHOTS" <<'PY'
import hashlib, os, sys
d = sys.argv[1]
files = sorted(f for f in os.listdir(d) if f.endswith('.jpg'))
sizes, sums = [], []
for f in files:
    b = open(os.path.join(d, f), 'rb').read()
    sizes.append(len(b)); sums.append(hashlib.md5(b).hexdigest())
    if len(b) > 512 * 1024:
        sys.exit(f"FAIL {f} is {len(b)} bytes, over the 512 KiB cap")
    print(f"{f}: {len(b)} bytes md5={sums[-1][:10]}")
if len(set(sums)) != len(sums) or len(set(sizes)) != len(sizes):
    sys.exit("FAIL screenshots are not distinct")
print("ALL PASS: 3 distinct screenshots, each under 512 KiB")
PY

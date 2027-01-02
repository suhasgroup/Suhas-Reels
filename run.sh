#!/usr/bin/env bash
# Fetch the latest daily post, render the videos, hand them to the publisher.
set -euo pipefail
API="https://ehvgxbifqtyajeersnvq.supabase.co/functions/v1/aitech-reels"
token() { curl -fsS -H "Authorization: bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=aitech-reels" | python3 -c 'import json,sys;print(json.load(sys.stdin)["value"])'; }
SLOT="${SLOT:-auto}"; DRY="${DRY:-0}"
curl -fsS -H "Authorization: Bearer $(token)" "$API?a=job&slot=$SLOT&dry=$DRY" -o job.json
if python3 -c 'import json,sys;j=json.load(open("job.json"));print(j.get("skip",""));sys.exit(0 if j.get("skip") else 1)'; then exit 0; fi
# install only when there is a video to make
if [ -n "${CI:-}" ]; then
  sudo apt-get update -qq
  sudo apt-get install -y -qq ffmpeg fonts-noto-core libfribidi0 libcairo2 >/dev/null
  python3 -m pip install -q --break-system-packages pillow cairosvg
fi
python3 render.py
KEY=$(python3 -c 'import json;print(json.load(open("job.json"))["key"])')
curl -sS --max-time 400 -H "Authorization: Bearer $(token)" -F "key=$KEY" -F "dry=$DRY" -F tiktok=@tiktok.mp4 -F youtube=@youtube.mp4 "$API?a=publish" | tee result.json
echo
python3 -c 'import json,sys;sys.exit(0 if json.load(open("result.json")).get("ok") else 1)'

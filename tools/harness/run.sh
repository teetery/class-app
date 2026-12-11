#!/bin/sh
# Usage: tools/harness/run.sh tour1.py   (starts the app, runs a browser script against it, stops the app)
cd "$(dirname "$0")"
PORT=${PORT:-4010}
node --disable-warning=ExperimentalWarning server.mjs $PORT > /tmp/harness.log 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
for i in $(seq 1 40); do curl -s -m 1 localhost:$PORT/api/health >/dev/null 2>&1 && break; sleep 0.5; done
python3 "$@"

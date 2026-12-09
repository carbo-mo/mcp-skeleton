#!/bin/sh
# App Service (Linux, Node 22) startup: the example MCP server on loopback, then the chat app on $PORT.
# Settings come from App Service app settings, not from .env files.
cd /home/site/wwwroot || exit 1
# The chat is public here: never start it without sign-in (APP_PASSWORD 8+ and SESSION_SECRET 32+ characters).
if [ "${#APP_PASSWORD}" -lt 8 ] || [ "${#SESSION_SECRET}" -lt 32 ]; then
  echo "Set APP_PASSWORD (8+ chars) and SESSION_SECRET (32+ chars) in App Service settings; not starting without sign-in" >&2
  exit 1
fi
mkdir -p /home/data

# Document search (RAG_BACKEND=qdrant): Qdrant on loopback with an API key. Its data lives on local disk, because
# Qdrant can't run on the network-mounted /home. After a restart the index is rebuilt from the embedding cache in
# /home/data (unchanged text is not sent to Foundry again).
if [ "${RAG_BACKEND:-sqlite}" = "qdrant" ]; then
  if [ -z "$QDRANT_API_KEY" ]; then
    echo "RAG_BACKEND=qdrant needs QDRANT_API_KEY; document search will fail" >&2
  else
    chmod +x bin/qdrant 2>/dev/null
    mkdir -p /tmp/qdrant/storage /tmp/qdrant/snapshots
    (
      while true; do
        QDRANT__SERVICE__API_KEY="$QDRANT_API_KEY" QDRANT__STORAGE__STORAGE_PATH=/tmp/qdrant/storage \
          QDRANT__STORAGE__SNAPSHOTS_PATH=/tmp/qdrant/snapshots QDRANT__TELEMETRY_DISABLED=true \
          ./bin/qdrant --config-path deploy/qdrant/config.yaml
        echo "qdrant exited ($?); restarting in 2s" >&2
        sleep 2
      done
    ) &
    for _ in $(seq 1 30); do
      node -e "fetch('http://127.0.0.1:6333/readyz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))" && break
      sleep 1
    done
  fi
fi

# The MCP server reads PORT/HOST too, so give it its own; restart it if it stops.
(
  while true; do
    PORT=8001 HOST=127.0.0.1 node servers/example/dist/http.js
    echo "MCP server exited ($?); restarting in 2s" >&2
    sleep 2
  done
) &

cd apps/chat || exit 1
export NEXT_DIST_DIR=.next-appservice

# Recreate the links Turbopack makes for external packages (mammoth, unpdf); zip deploy drops them.
mkdir -p "$NEXT_DIST_DIR/node_modules"
while read -r name target; do
  [ -n "$name" ] || continue
  mkdir -p "$(dirname "$NEXT_DIST_DIR/node_modules/$name")"
  ln -sfn "$target" "$NEXT_DIST_DIR/node_modules/$name"
done < "$NEXT_DIST_DIR/external-links.txt"
exec node ../../node_modules/next/dist/bin/next start -p "${PORT:-8080}" -H 0.0.0.0

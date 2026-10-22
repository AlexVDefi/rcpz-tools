#!/usr/bin/env bash
# Ships the roster bake, renderer and lite viewer to the Project '97 box: bash tools/deploy-roster-bake.sh
set -euo pipefail

HOST="${ROSTER_HOST:?set ROSTER_HOST to the roster box as user@host}"
KEY="${ROSTER_KEY:-$HOME/.ssh/pz-hosting}"
DEST="${ROSTER_BAKE_DIR:-/srv/p97-roster/bake}"
NODE_BIN="${ROSTER_NODE_BIN:-/opt/node/bin}"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

(cd "$REPO/web" && npm run build:lite >/dev/null)

mkdir -p "$STAGE/tools" "$STAGE/viewer"
cp -r "$REPO/shared" "$STAGE/shared"
cp "$REPO"/tools/{bake-roster,render-roster,roster-save-clothes,mod-layout,glb-optimize}.mjs "$STAGE/tools/"
cp "$REPO/web/dist-lite/roster-viewer.js" "$STAGE/viewer/"
grep -oE "RENDER_VERSION = [0-9]+" "$REPO/tools/render-roster.mjs" | grep -oE "[0-9]+$" > "$STAGE/RENDER_VERSION"
node -e '
const root = require(process.argv[1] + "/package.json");
const all = { ...root.dependencies, ...root.devDependencies };
const want = ["assimpjs", "@gltf-transform/core", "@gltf-transform/extensions", "@gltf-transform/functions", "meshoptimizer"];
const deps = Object.fromEntries(want.map((n) => [n, all[n]]));
require("fs").writeFileSync(process.argv[2] + "/package.json", JSON.stringify({ name: "p97-roster-bake", private: true, type: "module", dependencies: deps }, null, 2));
' "$REPO" "$STAGE"

tar -C "$STAGE" -cf - . | ssh -i "$KEY" "$HOST" "mkdir -p '$DEST' && rm -rf '$DEST/shared' '$DEST/tools' '$DEST/viewer' && tar -C '$DEST' -xf - && cd '$DEST' && PATH='$NODE_BIN':\$PATH npm install --omit=dev --no-audit --no-fund --silent && rm -f /srv/p97-roster/state/looks.baked.sha256"
echo "deployed to $HOST:$DEST; the next timer run rebakes and publishes the new viewer"

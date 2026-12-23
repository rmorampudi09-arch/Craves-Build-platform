#!/usr/bin/env bash
# Own map + live rider position: the production steps, for Azure Cloud Shell signed in as the account that owns
# subscription cae6fb0e (rg-craves-prod). Follows docs/runbooks/deploy-container-apps.md.
#   bash go-live.sh web <main commit>   build the website from that commit and deploy it
#   bash go-live.sh feed                switch on the customer position feed, 5-second interval (integration app)
#   bash go-live.sh engine              create Craves' own route engine (Valhalla), inside the environment only
#   bash go-live.sh status              what runs now (read-only)
# Prints no secret value. Each step prints its own roll-back line.
set -euo pipefail
SUB=cae6fb0e-2208-4485-abb7-df794a122536; RG=rg-craves-prod; ACR=cravesacrcae6fb
GH=rmorampudi09-arch/Craves-Build-platform; IMG=craves/customer-web-next
ENV=cae-craves-vnet; ENGINE=valhalla
# Where the website's server finds the route engine: its address inside the environment, never public.
engine_url() { echo "https://$ENGINE.internal.$(az containerapp env show -g "$RG" -n "$ENV" --query properties.defaultDomain -o tsv)"; }

image() { az containerapp show -g "$RG" -n "$1" --query "properties.template.containers[0].image" -o tsv; }
state() {
  az containerapp revision list -g "$RG" -n "$1" \
    --query "[?properties.active].{rev:name,state:properties.runningState,health:properties.healthState,created:properties.createdTime}" -o table
  az containerapp replica list -g "$RG" -n "$1" --query "[].[name,properties.runningState,properties.containers[0].restartCount]" -o tsv
}
# Waits until the app's newest revision is the one serving, or fails after ~6 minutes.
settle() {
  local app=$1 rev i
  rev=$(az containerapp show -g "$RG" -n "$app" --query properties.latestRevisionName -o tsv)
  for i in $(seq 1 36); do
    [ "$(az containerapp show -g "$RG" -n "$app" --query properties.latestReadyRevisionName -o tsv)" = "$rev" ] && { echo "READY $rev"; return 0; }
    sleep 10
  done
  echo "NOT READY: $rev did not become ready; the previous revision keeps serving. Roll back with the line above."; return 1
}
site() { for u in "$@"; do echo "$(curl -s -m 20 -o /dev/null -w '%{http_code}' "$u" || true) $u"; done; }

az account set -s "$SUB"
case "${1:-}" in
status)
  for a in web integration; do echo "== $a: $(image $a)"; state $a; done
  az containerapp show -g "$RG" -n integration \
    --query "properties.template.containers[0].env[?starts_with(name,'CRAVES_FLEET_CUSTOMER_POSITION')].[name,value]" -o tsv
  site https://craves.in/ https://craves.in/media/maps/style.json
  echo "version page: $(curl -s -m 20 https://craves.in/api/version || true)"
  if az containerapp show -g "$RG" -n "$ENGINE" -o none 2>/dev/null; then
    echo "== $ENGINE: $(image $ENGINE)"; state $ENGINE
    az containerapp logs show -g "$RG" -n "$ENGINE" --tail 300 2>/dev/null | grep -oE 'Starting valhalla service|Tile extract successfully loaded[^"]*|Building[^"]{0,60}|[Ee]rror[^"]{0,80}' | tail -4 || true
  else
    echo "== $ENGINE: not created"
  fi
  ;;
engine)
  # One always-on copy, 1 vCPU / 2 Gi (about Rs 3-6k a month). On start it downloads the Telangana OpenStreetMap
  # extract (104 MB) and builds its road graph, a few minutes; it does so again after any restart.
  az containerapp create -g "$RG" -n "$ENGINE" --environment "$ENV" --workload-profile-name Consumption \
    --image ghcr.io/valhalla/valhalla-scripted:latest --ingress internal --target-port 8002 \
    --min-replicas 1 --max-replicas 1 --cpu 1 --memory 2Gi \
    --env-vars tile_urls=https://download.openstreetmap.fr/extracts/asia/india/telangana-latest.osm.pbf \
      build_elevation=False build_admins=False build_time_zones=False serve_tiles=True server_threads=1 \
    --query "{rev:properties.latestRevisionName,state:properties.provisioningState}" -o tsv
  echo "ENGINE CREATED at $(engine_url). Remove with: az containerapp delete -g $RG -n $ENGINE"
  echo "It answers once its log says 'Starting valhalla service': bash go-live.sh status"
  ;;
web)
  SHA=${2:?give the commit on main to deploy}
  case "$SHA" in *[!0-9a-f]*) echo "not a commit id: $SHA"; exit 1;; esac
  [ ${#SHA} -eq 40 ] || { echo "give the full 40-character commit id"; exit 1; }
  # 0. The commit is on main and its required check passed.
  # Read whole before matching: an early match must not cut the download short and fail the pipe.
  ONMAIN=$(curl -fsS "https://api.github.com/repos/$GH/compare/$SHA...main")
  grep -Eq '"status": *"(ahead|identical)"' <<<"$ONMAIN" || { echo "STOP: $SHA is not on main"; exit 1; }
  CHECK=$(curl -fsS "https://api.github.com/repos/$GH/commits/$SHA/check-runs?check_name=Exact-SHA%20complete%20regression%20evidence" \
    | grep -o '"conclusion": *"[a-z_]*"' | head -1 || true)
  echo "required check: ${CHECK:-not finished}"
  echo "$CHECK" | grep -q success || { echo "STOP: the required check on $SHA is not green yet"; exit 1; }
  TAG=${SHA:0:12}
  # 1. What runs now.
  PREV=$(image web); echo "PREV $PREV"
  echo "ROLL BACK WITH: az containerapp update -g $RG -n web --image $PREV"
  # 3. Build in the registry (ACR Tasks bills the build time, a few rupees), unless the tag is already there.
  tags() { az acr repository show-tags -n "$ACR" --repository "$IMG" -o tsv; }
  if grep -qx "$TAG" <<<"$(tags)"; then
    echo "image $TAG already in the registry"
  else
    D=$(mktemp -d); git -C "$D" init -q; git -C "$D" remote add origin "https://github.com/$GH.git"
    git -C "$D" sparse-checkout set --no-cone /apps/customer-web-next/
    git -C "$D" fetch -q --depth 1 --filter=blob:none origin "$SHA"; git -C "$D" checkout -q FETCH_HEAD
    [ "$(git -C "$D" rev-parse HEAD)" = "$SHA" ] || { echo "STOP: checkout is not $SHA"; exit 1; }
    # The pages compile these in; they are read from the live app, never typed or printed.
    # Two of them (Firebase API key and auth domain) are secret references: their value comes from the app's secrets.
    # On 7 Dec 2026 a build without them went live and nobody could sign in (claude/web-signin-firebase-build-gap.md).
    Q="properties.template.containers[0].env[?starts_with(name,'NEXT_PUBLIC_')"
    ARGS=()
    while IFS= read -r kv; do case "$kv" in *=|*=None) ;; *) ARGS+=(--build-arg "$kv");; esac
    done < <(az containerapp show -g "$RG" -n web --query "$Q && value!=null].join('=',[name,value])" -o tsv)
    while read -r name ref; do
      ARGS+=(--build-arg "$name=$(az containerapp secret show -g "$RG" -n web --secret-name "$ref" --query value -o tsv)")
    done < <(az containerapp show -g "$RG" -n web --query "$Q && secretRef!=null].[name,secretRef]" -o tsv)
    [ ${#ARGS[@]} -ge 16 ] || { echo "STOP: expected at least 8 NEXT_PUBLIC_ settings on the live app, found $(( ${#ARGS[@]} / 2 ))"; exit 1; }
    for need in NEXT_PUBLIC_RAZORPAY_MODE NEXT_PUBLIC_FIREBASE_API_KEY NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN \
                NEXT_PUBLIC_FIREBASE_PROJECT_ID NEXT_PUBLIC_FIREBASE_APP_ID; do
      printf '%s\n' "${ARGS[@]}" | grep -Eq "^$need=." || { echo "STOP: $need has no value for the build"; exit 1; }
    done
    if printf '%s\n' "${ARGS[@]}" | grep -Eq '=(None)?$'; then echo "STOP: a NEXT_PUBLIC_ setting has no value"; exit 1; fi
    az acr build -r "$ACR" -t "$IMG:$TAG" "${ARGS[@]}" --no-logs "$D/apps/customer-web-next" --query "{run:runId,status:status}" -o tsv
    rm -rf "$D"
    grep -qx "$TAG" <<<"$(tags)" || { echo "STOP: the build did not produce $TAG"; exit 1; }
  fi
  # 4. Deploy: the image, the commit it was built from (shown at /api/version) and the route engine's address.
  az containerapp update -g "$RG" -n web --image "$ACR.azurecr.io/$IMG:$TAG" \
    --set-env-vars "CRAVES_BUILD_SHA=$SHA" "CRAVES_ROUTE_ENGINE_BASE_URL=$(engine_url)" \
    --query properties.latestRevisionName -o tsv
  # 5. Check.
  settle web; state web
  site https://craves.in/ https://craves.in/home https://craves.in/sign-in https://craves.in/chef/sign-in https://craves.in/orders \
    https://craves.in/media/maps/style.json https://admin.craves.in/admin
  echo "DEPLOYED web $TAG (was $PREV). Check the restart count again in five minutes: bash go-live.sh status"
  ;;
feed)
  echo "PREV revision: $(az containerapp show -g "$RG" -n integration --query properties.latestRevisionName -o tsv)  image: $(image integration)"
  echo "ROLL BACK WITH: az containerapp update -g $RG -n integration --set-env-vars CRAVES_FLEET_CUSTOMER_POSITION_ENABLED=false"
  az containerapp update -g "$RG" -n integration \
    --set-env-vars CRAVES_FLEET_CUSTOMER_POSITION_ENABLED=true CRAVES_FLEET_CUSTOMER_POSITION_TICK_MS=5000 \
    --query properties.latestRevisionName -o tsv
  settle integration; state integration
  az containerapp logs show -g "$RG" -n integration --tail 300 2>/dev/null \
    | grep -E 'Started [A-Za-z]*Application|LIVE_RUNTIME_LOCK|FLEET_CUSTOMER_POSITION_FAILED|APPLICATION FAILED' | tail -5 || true
  echo "FEED ON, 5-second interval"
  ;;
*) sed -n '2,7p' "$0"; exit 2 ;;
esac

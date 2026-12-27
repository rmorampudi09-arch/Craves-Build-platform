#!/usr/bin/env bash
# Deploy one app (admin, auth, user-chef or integration) to production from a commit on main. Image only; no setting is touched.
#   bash rel.sh status                 what the three apps run now (read-only)
#   bash rel.sh admin <main commit>    admin.craves.in (Dockerfile.admin; build settings read from the live web app, as go-live.sh does)
#   bash rel.sh auth <main commit>
#   bash rel.sh user-chef <main commit>
#   bash rel.sh integration <main commit>
# Follows docs/runbooks/deploy-container-apps.md. Prints no secret value.
set -euo pipefail
SUB=cae6fb0e-2208-4485-abb7-df794a122536; RG=rg-craves-prod; ACR=cravesacrcae6fb
GH=rmorampudi09-arch/Craves-Build-platform
image() { az containerapp show -g "$RG" -n "$1" --query "properties.template.containers[0].image" -o tsv; }
state() {
  az containerapp revision list -g "$RG" -n "$1" \
    --query "[?properties.active].{rev:name,state:properties.runningState,health:properties.healthState}" -o tsv
  az containerapp replica list -g "$RG" -n "$1" --query "[].[properties.runningState,properties.containers[0].restartCount]" -o tsv
}
az account set -s "$SUB"
APP=${1:-}
case "$APP" in
status) for a in admin auth user-chef integration; do echo "== $a: $(image $a | sed 's#.*/craves/##')"; state $a; done
  echo "$(curl -s -m 20 -o /dev/null -w '%{http_code}' https://admin.craves.in/admin || true) https://admin.craves.in/admin"; exit 0 ;;
admin) IMG=craves/admin-web; DIR=apps/customer-web-next ;;
auth) IMG=craves/auth-service; DIR=services/auth-service ;;
user-chef) IMG=craves/user-chef-service; DIR=services/user-chef-service ;;
integration) IMG=craves/integration-service; DIR=services/integration-service ;;
*) sed -n '2,8p' "$0"; exit 2 ;;
esac
SHA=${2:?give the commit on main}
[ ${#SHA} -eq 40 ] || { echo "give the full 40-character commit id"; exit 1; }
case "$SHA" in *[!0-9a-f]*) echo "not a commit id"; exit 1;; esac
ONMAIN=$(curl -fsS "https://api.github.com/repos/$GH/compare/$SHA...main")
grep -Eq '"status": *"(ahead|identical)"' <<<"$ONMAIN" || { echo "STOP: $SHA is not on main"; exit 1; }
CHECK=$(curl -fsS "https://api.github.com/repos/$GH/commits/$SHA/check-runs?check_name=Exact-SHA%20complete%20regression%20evidence" \
  | grep -o '"conclusion": *"[a-z_]*"' | head -1 || true)
echo "$CHECK" | grep -q success || { echo "STOP: the required check on $SHA is not green: ${CHECK:-not finished}"; exit 1; }
TAG=${SHA:0:12}
PREV=$(image "$APP"); echo "PREV $PREV"
echo "ROLL BACK WITH: az containerapp update -g $RG -n $APP --image $PREV"
tags() { az acr repository show-tags -n "$ACR" --repository "$IMG" -o tsv; }
if grep -qx "$TAG" <<<"$(tags)"; then echo "image $TAG already in the registry"; else
  D=$(mktemp -d); git -C "$D" init -q; git -C "$D" remote add origin "https://github.com/$GH.git"
  git -C "$D" sparse-checkout set --no-cone "/$DIR/"
  git -C "$D" fetch -q --depth 1 --filter=blob:none origin "$SHA"; git -C "$D" checkout -q FETCH_HEAD
  [ "$(git -C "$D" rev-parse HEAD)" = "$SHA" ] || { echo "STOP: checkout is not $SHA"; exit 1; }
  ARGS=()
  if [ "$APP" = admin ]; then
    # The pages compile these in; they are read from the live web app, never typed or printed (same as go-live.sh).
    Q="properties.template.containers[0].env[?starts_with(name,'NEXT_PUBLIC_')"
    while IFS= read -r kv; do case "$kv" in *=|*=None) ;; *) ARGS+=(--build-arg "$kv");; esac
    done < <(az containerapp show -g "$RG" -n web --query "$Q && value!=null].join('=',[name,value])" -o tsv)
    while read -r name ref; do
      ARGS+=(--build-arg "$name=$(az containerapp secret show -g "$RG" -n web --secret-name "$ref" --query value -o tsv)")
    done < <(az containerapp show -g "$RG" -n web --query "$Q && secretRef!=null].[name,secretRef]" -o tsv)
    for need in NEXT_PUBLIC_RAZORPAY_MODE NEXT_PUBLIC_FIREBASE_API_KEY NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN \
                NEXT_PUBLIC_FIREBASE_PROJECT_ID NEXT_PUBLIC_FIREBASE_APP_ID; do
      printf '%s\n' "${ARGS[@]}" | grep -Eq "^$need=." || { echo "STOP: $need has no value for the build"; exit 1; }
    done
    ARGS+=(--file "$D/$DIR/Dockerfile.admin")
  fi
  az acr build -r "$ACR" -t "$IMG:$TAG" "${ARGS[@]}" --no-logs "$D/$DIR" --query "{run:runId,status:status}" -o tsv
  rm -rf "$D"
  grep -qx "$TAG" <<<"$(tags)" || { echo "STOP: the build did not produce $TAG"; exit 1; }
fi
az containerapp update -g "$RG" -n "$APP" --image "$ACR.azurecr.io/$IMG:$TAG" --query properties.latestRevisionName -o tsv
REV=$(az containerapp show -g "$RG" -n "$APP" --query properties.latestRevisionName -o tsv)
for i in $(seq 1 48); do
  [ "$(az containerapp show -g "$RG" -n "$APP" --query properties.latestReadyRevisionName -o tsv)" = "$REV" ] && { echo "READY $REV"; break; }
  [ "$i" = 48 ] && { echo "NOT READY: $REV; the previous revision keeps serving. Roll back with the line above."; exit 1; }
  sleep 10
done
state "$APP"
if [ "$APP" = admin ]; then
  echo "$(curl -s -m 20 -o /dev/null -w '%{http_code}' https://admin.craves.in/admin || true) https://admin.craves.in/admin"
else
  az containerapp logs show -g "$RG" -n "$APP" --tail 300 2>/dev/null \
    | grep -oE 'Started [A-Za-z]*Application|LIVE_RUNTIME_LOCK[^"]{0,60}|APPLICATION FAILED|Successfully applied [0-9]+ migration[^"]{0,40}|up to date' | sort | uniq -c | tail -6 || true
fi
echo "DEPLOYED $APP $TAG (was $PREV)"

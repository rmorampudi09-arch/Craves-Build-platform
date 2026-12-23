#!/usr/bin/env bash
# Deploy one backend app (user-chef or voice) to production from a commit on main. Image only; no setting is touched.
#   bash svc.sh status            what the three apps run now (read-only)
#   bash svc.sh user-chef <main commit>
#   bash svc.sh voice <main commit>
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
status) for a in web user-chef voice; do echo "== $a: $(image $a | sed 's#.*/craves/##')"; state $a; done; exit 0 ;;
user-chef) IMG=craves/user-chef-service ;;
voice) IMG=craves/voice-support-gateway ;;
*) sed -n '2,6p' "$0"; exit 2 ;;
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
  git -C "$D" sparse-checkout set --no-cone /services/user-chef-service/ /services/voice-support-gateway/
  git -C "$D" fetch -q --depth 1 --filter=blob:none origin "$SHA"; git -C "$D" checkout -q FETCH_HEAD
  [ "$(git -C "$D" rev-parse HEAD)" = "$SHA" ] || { echo "STOP: checkout is not $SHA"; exit 1; }
  if [ "$APP" = voice ]; then
    az acr build -r "$ACR" -t "$IMG:$TAG" --no-logs --file "$D/services/voice-support-gateway/Dockerfile" "$D" --query "{run:runId,status:status}" -o tsv
  else
    az acr build -r "$ACR" -t "$IMG:$TAG" --no-logs "$D/services/user-chef-service" --query "{run:runId,status:status}" -o tsv
  fi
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
az containerapp logs show -g "$RG" -n "$APP" --tail 300 2>/dev/null \
  | grep -oE 'Started [A-Za-z]*Application|LIVE_RUNTIME_LOCK[^"]{0,60}|APPLICATION FAILED|Successfully applied [0-9]+ migration[^"]{0,40}|up to date' | sort | uniq -c | tail -6 || true
echo "DEPLOYED $APP $TAG (was $PREV)"

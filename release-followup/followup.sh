#!/usr/bin/env bash
# Follow-up calls release helpers (Cloud Shell, subscription cae6fb0e). Prints no secret value.
#   bash followup.sh status              what gw and user-chef run, and which follow-up settings exist (names only)
#   bash followup.sh gw                  build gateway:v15 (v14 + one rule) and put it on the internal gateway app gw
#   bash followup.sh settings <caller-id> <app-id> <account-sid>
#                                        the settings that are not secret, the test-number list bound from auth; calls stay OFF
#   bash followup.sh secrets             asks for the Exotel API key and token (typed by a person, not shown, not stored in history)
#   bash followup.sh sarvam [since]      asks for the Sarvam API key (typed by a person, hidden), then sets the follow-up agent's settings;
#                                        with a start time (e.g. 2026-12-23T18:30:00Z) it also switches calls on for people active since then
#   bash followup.sh on <since ISO time> switch calls on for people active on or after that time
#   bash followup.sh off                 switch calls off
set -euo pipefail
SUB=cae6fb0e-2208-4485-abb7-df794a122536; RG=rg-craves-prod; ACR=cravesacrcae6fb; APP=user-chef
GH=rmorampudi09-arch/Craves-Build-platform; BR=tmp/followup-release
az account set -s "$SUB"
image() { az containerapp show -g "$RG" -n "$1" --query "properties.template.containers[0].image" -o tsv; }
ready() { # waits until the app's newest revision is the one serving
  local rev; rev=$(az containerapp show -g "$RG" -n "$1" --query properties.latestRevisionName -o tsv)
  for i in $(seq 1 48); do
    [ "$(az containerapp show -g "$RG" -n "$1" --query properties.latestReadyRevisionName -o tsv)" = "$rev" ] && { echo "READY $rev"; break; }
    [ "$i" = 48 ] && { echo "NOT READY: $rev; the previous revision keeps serving."; exit 1; }
    sleep 10
  done
  az containerapp replica list -g "$RG" -n "$1" --query "[].[properties.runningState,properties.containers[0].restartCount]" -o tsv
}
names() { az containerapp show -g "$RG" -n "$APP" --query "properties.template.containers[0].env[?contains(name,'FOLLOWUP') || contains(name,'EXOTEL') || contains(name,'SARVAM')].[name, secretRef || value]" -o tsv \
  | awk '{ v=$2; if ($1 ~ /API_KEY|TOKEN|SKIP/) v="(secret " $2 ")"; print "  " $1 " = " v }'; }
case "${1:-}" in
status)
  for a in gw user-chef voice admin; do echo "$a: $(image $a | sed 's#.*azurecr.io/##')"; done
  echo "follow-up settings on $APP:"; names ;;
gw)
  PREV=$(image gw); echo "PREV $PREV"; echo "ROLL BACK WITH: az containerapp update -g $RG -n gw --image $PREV"
  case "$PREV" in */gateway:v14) ;; *) echo "STOP: gw is not on gateway:v14; rebuild the rule on top of what runs now"; exit 1;; esac
  if az acr repository show-tags -n "$ACR" --repository gateway -o tsv | grep -qx v15; then echo "gateway:v15 already in the registry"; else
    D=$(mktemp -d); git -C "$D" init -q; git -C "$D" remote add origin "https://github.com/$GH.git"
    git -C "$D" fetch -q --depth 1 origin "$BR"; git -C "$D" checkout -q FETCH_HEAD
    az acr build -r "$ACR" -t gateway:v15 "$D/release-followup/gw15" 2>&1 | grep -E "PATCH|Run ID|error|Error" || true
    rm -rf "$D"
    az acr repository show-tags -n "$ACR" --repository gateway -o tsv | grep -qx v15 || { echo "STOP: the build did not produce gateway:v15"; exit 1; }
  fi
  az containerapp update -g "$RG" -n gw --image "$ACR.azurecr.io/gateway:v15" --query properties.latestRevisionName -o tsv
  ready gw; echo "DEPLOYED gw gateway:v15 (was $PREV)" ;;
settings)
  CALLER=${2:?the ExoPhone, e.g. 04045903153}; FLOW=${3:?the flow number from Exotel App Bazaar}; SID=${4:?the Exotel account sid}
  case "$CALLER$FLOW" in *[!0-9]*) echo "caller id and app id are digits only"; exit 2;; esac
  # The OTP test numbers must never be rung: bind auth's list (secret or plain) as a secret here, unread by anyone.
  REF=$(az containerapp show -g "$RG" -n auth --query "properties.template.containers[0].env[?name=='CRAVES_OTP_TEST_WHITELIST_JSON'].secretRef | [0]" -o tsv)
  if [ -n "$REF" ] && [ "$REF" != None ]; then LIST=$(az containerapp secret show -g "$RG" -n auth --secret-name "$REF" --query value -o tsv)
  else LIST=$(az containerapp show -g "$RG" -n auth --query "properties.template.containers[0].env[?name=='CRAVES_OTP_TEST_WHITELIST_JSON'].value | [0]" -o tsv); fi
  SKIP=()
  if [ -n "$LIST" ] && [ "$LIST" != None ]; then
    az containerapp secret set -g "$RG" -n "$APP" --secrets "followup-skip-phones=$LIST" -o none
    SKIP=(CRAVES_CHEF_FOLLOWUP_CALLS_SKIP_PHONES=secretref:followup-skip-phones)
    echo "test numbers bound: $(grep -oE '[6-9][0-9]{9}' <<<"$LIST" | sort -u | wc -l)"
  else echo "WARNING: auth has no OTP test list; no numbers are skipped"; fi
  unset LIST
  az containerapp update -g "$RG" -n "$APP" --set-env-vars CRAVES_CHEF_FOLLOWUP_CALLS_ENABLED=false \
    CRAVES_EXOTEL_CALLER_ID="$CALLER" CRAVES_EXOTEL_APP_ID="$FLOW" CRAVES_EXOTEL_ACCOUNT_SID="$SID" "${SKIP[@]}" -o none
  ready "$APP"; names ;;
secrets)
  read -rsp "Exotel API key: " K; echo; read -rsp "Exotel API token: " T; echo
  [ -n "$K" ] && [ -n "$T" ] || { echo "both are needed"; exit 2; }
  az containerapp secret set -g "$RG" -n "$APP" --secrets "exotel-api-key=$K" "exotel-api-token=$T" -o none; unset K T
  az containerapp update -g "$RG" -n "$APP" --set-env-vars CRAVES_EXOTEL_API_KEY=secretref:exotel-api-key CRAVES_EXOTEL_API_TOKEN=secretref:exotel-api-token -o none
  ready "$APP"; names ;;
sarvam)
  # Agent "Craves Chef Follow-up" v4, Vobiz connection, chef line 80642 64507 (read from the Sarvam dashboard, 30 Dec 2026).
  ON=(); if [ -n "${2:-}" ]; then date -u -d "$2" >/dev/null || { echo "not a time"; exit 2; }
    ON=(CRAVES_CHEF_FOLLOWUP_CALLS_ENABLED=true CRAVES_CHEF_FOLLOWUP_CALLS_SINCE="$2"); fi
  read -rsp "Sarvam API key: " K; echo; [ -n "$K" ] || { echo "the key is needed"; exit 2; }
  az containerapp secret set -g "$RG" -n "$APP" --secrets "sarvam-api-key=$K" -o none; unset K
  az containerapp update -g "$RG" -n "$APP" --set-env-vars CRAVES_SARVAM_API_KEY=secretref:sarvam-api-key \
    CRAVES_SARVAM_ORG_ID=01a20fda-8567-71ed-96c4-11cff4b4ee3e CRAVES_SARVAM_WORKSPACE_ID=01a20fda-856f-77dc-911c-8af494369384 \
    CRAVES_SARVAM_FOLLOWUP_APP_ID=Craves-Chef-9f9c208e-5fca CRAVES_SARVAM_FOLLOWUP_APP_VERSION=4 \
    CRAVES_SARVAM_CONNECTION_ID=9f02667b-53-95ee2866-74b7 CRAVES_SARVAM_AGENT_NUMBER=+918064264507 "${ON[@]}" -o none
  ready "$APP"; names ;;
on)
  SINCE=${2:?the start time, e.g. 2026-12-30T00:00:00Z}; date -u -d "$SINCE" >/dev/null || { echo "not a time"; exit 2; }
  # Either the Sarvam agent (preferred by the app when complete) or the Exotel line must be fully set.
  if names | grep -q " CRAVES_SARVAM_API_KEY = "; then echo "calls will go through the Sarvam agent"; else
    for need in CRAVES_EXOTEL_API_KEY CRAVES_EXOTEL_API_TOKEN CRAVES_EXOTEL_CALLER_ID CRAVES_EXOTEL_APP_ID CRAVES_EXOTEL_ACCOUNT_SID; do
      names | grep -q " $need = " || { echo "STOP: neither the Sarvam key nor $need is set"; exit 1; }
    done; echo "calls will go through the Exotel line"
  fi
  az containerapp update -g "$RG" -n "$APP" --set-env-vars CRAVES_CHEF_FOLLOWUP_CALLS_ENABLED=true CRAVES_CHEF_FOLLOWUP_CALLS_SINCE="$SINCE" -o none
  ready "$APP"; names ;;
off)
  az containerapp update -g "$RG" -n "$APP" --set-env-vars CRAVES_CHEF_FOLLOWUP_CALLS_ENABLED=false -o none; ready "$APP"; names ;;
*) sed -n '2,9p' "$0"; exit 2 ;;
esac

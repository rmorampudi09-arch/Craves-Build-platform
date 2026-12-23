#!/usr/bin/env bash
# Fixes the owner approved in chat on 23 Dec 2026. Run one section at a time: bash fix.sh f1|f2|f3|peek|f4
# Nothing here prints a secret. Roll back f2 by setting the old values again (old address: https://gw.internal.<env>/api/v1/notifications).
RG=rg-craves-prod; ENV=cae-craves-vnet; SUB=cae6fb0e-2208-4485-abb7-df794a122536
NURL=https://notification.internal.thankfulstone-0e08c962.centralindia.azurecontainerapps.io
B="https://management.azure.com/subscriptions/$SUB/resourceGroups/$RG/providers"
PGV=2023-12-01-preview
q(){ grep -v -i "warning\|preview\|^$" | tail -${1:-2} | cut -c1-190; }
az config set extension.use_dynamic_install=yes_without_prompt extension.dynamic_install_allow_preview=true 2>/dev/null

# waits until the newest revision of an app is the ready one; fails after 6 minutes so the next app is not touched
wait_app(){
  local app=$1 latest ready
  for i in $(seq 1 36); do
    read -r latest ready < <(az containerapp show -g $RG -n $app --query "[properties.latestRevisionName,properties.latestReadyRevisionName]" -o tsv 2>/dev/null | paste -sd' ')
    if [ -n "$latest" ] && [ "$latest" = "$ready" ]; then
      echo "$(date -u +%H:%M:%S) $app ready on $latest, replica $(az containerapp replica list -g $RG -n $app --revision $latest --query "[0].[properties.runningState,properties.containers[0].restartCount]" -o tsv 2>/dev/null | tr '\t' '/')"; return 0
    fi
    sleep 10
  done
  echo "$(date -u +%H:%M:%S) $app NOT READY after 6 min (latest=$latest ready=$ready); stopping here"; return 1
}
setenv(){ local app=$1; shift; echo "# $app: $(echo "$@" | sed -E 's/=[^ ]+//g')"; az containerapp update -g $RG -n $app --set-env-vars "$@" -o none 2>&1 | q; wait_app $app 2>/dev/null; }

f1(){
  echo "# apps maintenance window: Tue 20:00 UTC for 8 h (Wed 1:30-9:30 AM IST)"
  az containerapp env maintenance-config add -g $RG --environment $ENV --weekday Tuesday --start-hour-utc 20 --duration 8 -o none 2>&1 | q
  az containerapp env maintenance-config list -g $RG --environment $ENV -o json 2>/dev/null | jq -c '.properties.scheduledEntries // .'
  echo "# d4 pool cap 2 -> 3"
  az containerapp env workload-profile update -g $RG -n $ENV --workload-profile-name d4 --min-nodes 1 --max-nodes 3 -o none 2>&1 | q
  az containerapp env show -g $RG -n $ENV --query "properties.workloadProfiles[].[name,minimumCount,maximumCount]" -o tsv | tr '\t' ' ' | paste -sd';'
  echo "# database maintenance window: Tue 20:30 UTC (Wed 2:00 AM IST)"
  az postgres flexible-server update -g $RG -n pg-craves-prod --maintenance-window "Tue:20:30" -o none 2>&1 | q
  az rest --method get --url "$B/Microsoft.DBforPostgreSQL/flexibleServers/pg-craves-prod?api-version=$PGV" --query "[properties.maintenanceWindow.customWindow,properties.maintenanceWindow.dayOfWeek,properties.maintenanceWindow.startHour,properties.maintenanceWindow.startMinute,properties.state]" -o tsv | tr '\t' ' '
}

f2(){
  setenv notification CRAVES_AUTH_INTERNAL_SERVICE_SECRET=secretref:craves-internal-service-secret || return 1
  setenv user-chef CRAVES_NOTIFICATION_INTERNAL_BASE_URL=$NURL CRAVES_NOTIFICATION_INTERNAL_KEY=secretref:craves-internal-service-key CRAVES_NOTIFICATION_OUTBOX_DISPATCHER_ENABLED=true || return 1
  setenv subscription CRAVES_NOTIFICATION_INTERNAL_BASE_URL=$NURL CRAVES_NOTIFICATION_INTERNAL_KEY=secretref:craves-internal-service-key || return 1
  setenv order CRAVES_NOTIFICATION_INTERNAL_BASE_URL=$NURL CRAVES_NOTIFICATION_INTERNAL_KEY=secretref:craves-internal-service-key CRAVES_NOTIFICATION_OUTBOX_DISPATCHER_ENABLED=true || return 1
  echo "f2 done $(date -u +%H:%M:%S)"
}

# the three apps left after notification (the first run stopped early on a bug in the wait check, not on the app)
f2b(){
  setenv user-chef CRAVES_NOTIFICATION_INTERNAL_BASE_URL=$NURL CRAVES_NOTIFICATION_INTERNAL_KEY=secretref:craves-internal-service-key CRAVES_NOTIFICATION_OUTBOX_DISPATCHER_ENABLED=true || return 1
  setenv subscription CRAVES_NOTIFICATION_INTERNAL_BASE_URL=$NURL CRAVES_NOTIFICATION_INTERNAL_KEY=secretref:craves-internal-service-key || return 1
  setenv order CRAVES_NOTIFICATION_INTERNAL_BASE_URL=$NURL CRAVES_NOTIFICATION_INTERNAL_KEY=secretref:craves-internal-service-key CRAVES_NOTIFICATION_OUTBOX_DISPATCHER_ENABLED=true || return 1
  echo "f2b done $(date -u +%H:%M:%S)"
}

f3(){
  echo "# database firewall: remove the old server's rule"
  az rest --method delete --url "$B/Microsoft.DBforPostgreSQL/flexibleServers/pg-craves-prod/firewallRules/FirewallIPAddress_2026-11-27_17-45-0?api-version=$PGV" -o none 2>&1 | q; sleep 25
  echo "rules now: $(az rest --method get --url "$B/Microsoft.DBforPostgreSQL/flexibleServers/pg-craves-prod/firewallRules?api-version=$PGV" --query "value[].[name,properties.startIpAddress]" -o tsv | tr '\t' '=' | paste -sd' ')"
  ZRG=$(az network dns zone list --query "[?name=='craves.in'].resourceGroup" -o tsv)
  echo "# DNS: remove *.svc ($(az network dns record-set a show -g $ZRG -z craves.in -n '*.svc' --query "ARecords[0].ipv4Address" -o tsv 2>/dev/null))"
  az network dns record-set a delete -g $ZRG -z craves.in -n '*.svc' --yes -o none 2>&1 | q
  echo "svc records now: [$(az network dns record-set list -g $ZRG -z craves.in --query "[?contains(name,'svc')].name" -o tsv | paste -sd' ')]"
  echo "# storage: delete the five move files"
  for f in compose.json creds.env certs.tgz dstsas.txt srcsas.txt; do az storage blob delete --account-name stcravesmigcae6fb -c xfer -n $f --auth-mode key -o none 2>&1 | q 1; done
  echo "left in xfer: $(az storage blob list --account-name stcravesmigcae6fb -c xfer --auth-mode key --query "[].name" -o tsv 2>/dev/null | paste -sd' ')"
}

# names only: what the three remaining archives hold
peek(){ for f in mig-work.tgz sb.tgz caddy.tgz; do az storage blob download --account-name stcravesmigcae6fb -c xfer -n $f -f /tmp/$f --auth-mode key -o none 2>/dev/null; echo "== $f: $(tar -tzf /tmp/$f 2>/dev/null | grep -vc '/$') files"; tar -tzf /tmp/$f 2>/dev/null | grep -v '/$' | head -60 | paste -sd' ' | fold -w 190; rm -f /tmp/$f; done; }

lg(){ az containerapp logs show -g $RG -n $1 --type console --tail 300 --format text 2>/dev/null | sed -E 's/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/<id>/g'; }
f4(){
  echo "# apps: latest | ready | status | replicas state/restarts"
  for a in notification user-chef subscription order; do echo "$a $(az containerapp show -g $RG -n $a --query "[properties.latestRevisionName,properties.latestReadyRevisionName,properties.runningStatus]" -o tsv 2>/dev/null | paste -sd' ') $(az containerapp replica list -g $RG -n $a --query "[].[properties.runningState,properties.containers[0].restartCount]" -o tsv 2>/dev/null | tr '\t' '/' | paste -sd' ')"; done
  echo "# user-chef"; lg user-chef | grep -oE "Kitchen launch alerts[a-z ]{0,30}[0-9]*[a-z ]{0,12}|Notification dispatched requestKey=[a-z-]{0,22}|Notification dispatch failed[^:]{0,60}: [0-9]{3} [A-Za-z ]{0,20}|Chef notice outbox event (sent|failed|reached max attempts) eventKey=[a-z-]{0,24}|notification configuration is incomplete" | sort | uniq -c | head -8
  echo "# order"; lg order | grep -oE "Notification outbox event (sent|failed|reached max attempts) eventKey=[a-z-]{0,26}|OUTBOX_DEAD_LETTERED outbox=[a-z_]+ [a-z_=]+ count=[0-9]+|notification configuration is incomplete" | sort | uniq -c | head -10
  echo "# subscription: 'not configured' warnings in the last 300 lines: $(lg subscription | grep -c 'custom plan notices are not configured')"
  echo "# notification"; lg notification | grep -oE "path=/internal/v1/notifications|Internal key is invalid|ERROR [^:]{0,70}" | sort | uniq -c | head -6
  echo "# public: $(for u in https://craves.in/ https://api.craves.in/api/v1/catalog/kitchens https://admin.craves.in/ https://voice.craves.in/; do printf '%s %s  ' "$(curl -s -o /dev/null -w '%{http_code}' -m 15 $u)" "$u"; done)"
}

"$@"

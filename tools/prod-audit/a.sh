#!/usr/bin/env bash
# Read-only production scan helpers (scratch branch, 23 Dec 2026). Nothing here changes Azure or any app.
# Usage: bash a.sh <section> [args]   -> writes ~/o/<section>[_arg].txt and prints its first page
#        bash a.sh p <file> [start]   -> prints 51 lines of ~/o/<file> from line <start>
RG=rg-craves-prod; SUB=cae6fb0e-2208-4485-abb7-df794a122536
HERE=$(cd "$(dirname "$0")" && pwd)
O=~/o; mkdir -p $O
W=196
col(){ column -t -s$'\t' 2>/dev/null | cut -c1-$W; }

s_inv(){
  echo "# subscription"; az account show --query "[name,id,state,tenantId,user.name]" -o tsv | tr '\t' ' '
  az rest --method get --url "https://management.azure.com/subscriptions/$SUB?api-version=2022-12-01" --query "[subscriptionPolicies.quotaId,subscriptionPolicies.spendingLimit,state]" -o tsv | tr '\t' ' '
  echo "# resource groups"; az group list --query "[].[name,location,properties.provisioningState]" -o tsv | col
  echo "# resources: group type name location sku kind"; az resource list --query "[].[resourceGroup,type,name,location,sku.name,kind]" -o tsv | sed 's/Microsoft\.//' | sort | col
}

s_apps(){
  az containerapp list -g $RG -o json > $O/apps.json
  echo "# app | image | rev | cpu | mem | min-max | ingress ext/port/transport/insecure | probes | env# | secrets# | identity | containers | scaleRules"
  jq -r '.[] | [.name, (.properties.template.containers[0].image|sub("cravesacrcae6fb.azurecr.io/craves/";"")|.[0:58]), (.properties.latestRevisionName|sub("^.*--";"")), .properties.template.containers[0].resources.cpu, .properties.template.containers[0].resources.memory, "\(.properties.template.scale.minReplicas)-\(.properties.template.scale.maxReplicas)", "\(.properties.configuration.ingress.external)/\(.properties.configuration.ingress.targetPort)/\(.properties.configuration.ingress.transport)/\(.properties.configuration.ingress.allowInsecure)", ((.properties.template.containers[0].probes // [])|map(.type)|join(",")), ((.properties.template.containers[0].env // [])|length), ((.properties.configuration.secrets // [])|length), (.identity.type // "None"), (.properties.template.containers|length), ((.properties.template.scale.rules // [])|length)] | @tsv' $O/apps.json | col
  echo "# custom domains"; jq -r '.[] | select(.properties.configuration.ingress.customDomains) | .name as $n | .properties.configuration.ingress.customDomains[] | [$n,.name,.bindingType,((.certificateId//"-")|split("/")|last)] | @tsv' $O/apps.json | col
  echo "# ingress extras: ipRestrictions cors sticky clientCert maxInactiveRev workloadProfile exposedPort additionalPorts"; jq -r '.[] | [.name, ((.properties.configuration.ingress.ipSecurityRestrictions // [])|length), ((.properties.configuration.ingress.corsPolicy // "-")|tostring|.[0:70]), (.properties.configuration.ingress.stickySessions.affinity // "-"), (.properties.configuration.ingress.clientCertificateMode // "-"), (.properties.configuration.maxInactiveRevisions // "-"), (.properties.workloadProfileName // "-"), ((.properties.configuration.ingress.additionalPortMappings // [])|length)] | @tsv' $O/apps.json | col
  echo "# registries / user identities / volumes / init containers / command"; jq -r '.[] | [.name, ((.properties.configuration.registries // [])|map(.server+"="+((.identity // .username // "?")|split("/")|last))|join(",")|.[0:60]), ((.identity.userAssignedIdentities // {})|keys|map(split("/")|last)|join(",")), ((.properties.template.volumes // [])|map(.name+":"+(.storageType//"?"))|join(",")), ((.properties.template.initContainers // [])|length), ((.properties.template.containers[0].command // [])|join(" ")|.[0:40]), ((.properties.template.containers[0].args // [])|join(" ")|.[0:50])] | @tsv' $O/apps.json | col
  echo "# replicas: app | replica | state | created | restarts | containerState | detail"
  for a in $(jq -r '.[].name' $O/apps.json); do az containerapp replica list -g $RG -n $a --query "[].[name,properties.runningState,properties.createdTime,properties.containers[0].restartCount,properties.containers[0].runningState,properties.containers[0].runningStateDetails]" -o tsv 2>&1 | sed "s/^/$a\t/"; done | col
  echo "# revisions: app | rev | active | created | health | prov | running | replicas | traffic"
  for a in $(jq -r '.[].name' $O/apps.json); do az containerapp revision list -g $RG -n $a --all --query "[].[name,properties.active,properties.createdTime,properties.healthState,properties.provisioningState,properties.runningState,properties.replicas,properties.trafficWeight]" -o tsv 2>&1 | sed "s/^/$a\t/"; done | col
  echo "# environment: zoneRedundant logsDest staticIp domain internal prov mtls"; az containerapp env show -g $RG -n cae-craves-vnet --query "[properties.zoneRedundant,properties.appLogsConfiguration.destination,properties.staticIp,properties.defaultDomain,properties.vnetConfiguration.internal,properties.provisioningState,properties.peerAuthentication.mtls.enabled]" -o tsv | tr '\t' ' '
  az containerapp env show -g $RG -n cae-craves-vnet --query "properties.workloadProfiles[].[name,workloadProfileType,minimumCount,maximumCount]" -o tsv | col
  echo "# env certificates"; az containerapp env certificate list -g $RG -n cae-craves-vnet --query "[].[name,properties.subjectName,properties.expirationDate,properties.provisioningState,type]" -o tsv 2>&1 | col
  echo "# env storages"; az containerapp env storage list -g $RG -n cae-craves-vnet --query "[].[name,properties.azureFile.accountName,properties.azureFile.shareName,properties.azureFile.accessMode]" -o tsv 2>&1 | col
  echo "# jobs"; az containerapp job list -g $RG --query "[].[name,properties.configuration.triggerType,properties.configuration.scheduleTriggerConfig.cronExpression,properties.provisioningState]" -o tsv 2>&1 | col
}

s_env(){
  [ -f $O/apps.json ] || az containerapp list -g $RG -o json > $O/apps.json
  mkdir -p $O/env
  for a in $(jq -r '.[].name' $O/apps.json); do
    jq -r --arg a "$a" '.[] | select(.name==$a) | (.properties.template.containers[0].env // [])[] | [.name, (if .secretRef then "<secret:"+.secretRef+">" else (.value // "") end)] | @tsv' $O/apps.json | sort > $O/env/$a.tsv
    jq -r --arg a "$a" '.[] | select(.name==$a) | (.properties.configuration.secrets // [])[] | [.name, (if .keyVaultUrl then "kv" else "inline" end)] | @tsv' $O/apps.json | sort > $O/env/$a.secrets
  done
  python3 $HERE/envdiff.py $O/env $HERE/expected "$@"
}

kq(){ az monitor log-analytics query -w $WS --analytics-query "$(cat $HERE/kql/$1.kql)" -t ${2:-P7D} -o tsv 2>&1 | sed 's/^PrimaryResult\t//'; }
s_kql(){ az config set extension.use_dynamic_install=yes_without_prompt 2>/dev/null; WS=$(az monitor log-analytics workspace show -g $RG -n law-craves-prod --query customerId -o tsv); kq "$1" "$2" | col; }

# several queries in one file: a k <label> <timespan> q1 q2 ...
s_k(){ az config set extension.use_dynamic_install=yes_without_prompt 2>/dev/null; WS=$(az monitor log-analytics workspace show -g $RG -n law-craves-prod --query customerId -o tsv); shift; T=$1; shift; for q in "$@"; do echo "# $q $T"; kq $q $T | cut -c1-$((W*3)) | fold -w $W; done; }

# read the gateway image's config files straight from the registry (read-only; token stays in variables)
s_gwimg(){
  R=cravesacrcae6fb.azurecr.io; REPO=${2:-gateway}; TAG=${1:-v12}; D=~/gwimg; rm -rf $D; mkdir -p $D
  RT=$(az acr login -n cravesacrcae6fb --expose-token --query accessToken -o tsv 2>/dev/null)
  AT=$(curl -s -X POST "https://$R/oauth2/token" --data-urlencode "grant_type=refresh_token" --data-urlencode "service=$R" --data-urlencode "scope=repository:$REPO:pull" --data-urlencode "refresh_token=$RT" | jq -r .access_token)
  [ -n "$AT" ] && [ "$AT" != null ] || { echo "no registry token"; return; }
  ACC="Accept: application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json, application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json"
  curl -s -H "Authorization: Bearer $AT" -H "$ACC" https://$R/v2/$REPO/manifests/$TAG > $D/m.json
  if jq -e '.manifests' $D/m.json >/dev/null 2>&1; then DG=$(jq -r '.manifests[] | select(.platform.architecture=="amd64") | .digest' $D/m.json | head -1); curl -s -H "Authorization: Bearer $AT" -H "$ACC" https://$R/v2/$REPO/manifests/$DG > $D/m.json; fi
  echo "# layers (size digest)"; jq -r '.layers[] | "\(.size) \(.digest)"' $D/m.json
  CD=$(jq -r .config.digest $D/m.json); curl -sL -H "Authorization: Bearer $AT" https://$R/v2/$REPO/blobs/$CD > $D/config.json
  echo "# build history"; jq -r '.history[] | .created_by' $D/config.json | cut -c1-190
  echo "# env names | cmd | entrypoint"; jq -r '[((.config.Env // []) | map(split("=")[0]) | join(",")), ((.config.Cmd // []) | join(" ")), ((.config.Entrypoint // []) | join(" "))] | join(" | ")' $D/config.json
  for dg in $(jq -r '.layers[] | select(.size < 2000000) | .digest' $D/m.json); do
    curl -sL -H "Authorization: Bearer $AT" https://$R/v2/$REPO/blobs/$dg -o $D/l.tgz; tar -xzf $D/l.tgz -C $D 2>/dev/null; echo "layer ${dg:7:12}: $(tar -tzf $D/l.tgz 2>/dev/null | head -12 | paste -sd' ')"
  done
  rm -f $D/l.tgz
  echo "# files (lines name)"; find $D -type f -not -name '*.json' | head -40 | xargs wc -l 2>/dev/null
}

# old production settings (archived docker compose file) versus live apps; values are masked by olddiff.py
s_old(){ mkdir -p ~/old; [ -s ~/old/compose.json ] || az storage blob download --account-name stcravesmigcae6fb -c xfer -n compose.json -f ~/old/compose.json --auth-mode key -o none 2>/dev/null; [ -d $O/env ] || s_env summary >/dev/null; python3 $HERE/olddiff.py ~/old/compose.json $O/env "$@"; }

# leftovers from the first pass: database firewall and backups, gateway product usage, resource health
s_more(){
  B="https://management.azure.com/subscriptions/$SUB/resourceGroups/$RG/providers"
  echo "# postgres firewall rules: name start end"; az rest --method get --url "$B/Microsoft.DBforPostgreSQL/flexibleServers/pg-craves-prod/firewallRules?api-version=2023-12-01-preview" --query "value[].[name,properties.startIpAddress,properties.endIpAddress]" -o tsv 2>&1 | col
  echo "# postgres backups: name type completed"; az rest --method get --url "$B/Microsoft.DBforPostgreSQL/flexibleServers/pg-craves-prod/backups?api-version=2023-12-01-preview" --query "value[].[name,properties.backupType,properties.completedTime]" -o tsv 2>&1 | tail -4 | col
  echo "# postgres: admins / auth / network / maintenance window / storage tier"; az rest --method get --url "$B/Microsoft.DBforPostgreSQL/flexibleServers/pg-craves-prod?api-version=2023-12-01-preview" --query "[properties.authConfig.passwordAuth,properties.authConfig.activeDirectoryAuth,properties.network.publicNetworkAccess,properties.maintenanceWindow.customWindow,properties.maintenanceWindow.dayOfWeek,properties.maintenanceWindow.startHour,properties.storage.tier,properties.storage.iops,properties.replicationRole,properties.dataEncryption.type]" -o tsv 2>&1 | tr '\t' ' '
  echo "# APIM requests per day (7d)"; AID=$(az apim show -n apim-craves-cae6fb -g $RG --query id -o tsv); az monitor metrics list --resource $AID --metric Requests --interval P1D --aggregation Total --offset 7d --query "value[0].timeseries[0].data[].[timeStamp,total]" -o tsv 2>&1 | awk '{printf "%s=%s  ", substr($1,6,5), $2} END {print ""}'
  echo "# APIM APIs / operations / subscriptions / named values"; echo "apis=$(az apim api list --service-name apim-craves-cae6fb -g $RG --query 'length(@)' -o tsv) ops=$(az apim api operation list --service-name apim-craves-cae6fb -g $RG --api-id craves --query 'length(@)' -o tsv 2>/dev/null) namedValues=$(az apim nv list --service-name apim-craves-cae6fb -g $RG --query 'length(@)' -o tsv 2>/dev/null)"
  echo "# resource health (not Available only)"; az rest --method get --url "https://management.azure.com/subscriptions/$SUB/providers/Microsoft.ResourceHealth/availabilityStatuses?api-version=2022-10-01" --query "value[?properties.availabilityState!='Available'].[id,properties.availabilityState,properties.summary]" -o tsv 2>&1 | awk -F'\t' '{n=split($1,a,"/"); print a[n-4]"\t"$2"\t"substr($3,1,110)}' | col
  echo "# service health events (active)"; az rest --method get --url "https://management.azure.com/subscriptions/$SUB/providers/Microsoft.ResourceHealth/events?api-version=2022-10-01&\$filter=properties/status eq 'Active'" --query "value[].[properties.eventType,properties.title,properties.impactStartTime]" -o tsv 2>&1 | cut -c1-$W | head -8
  echo "# container apps env: d4 node count now, and the consumption vs dedicated split"; az monitor metrics list --resource $(az containerapp env show -g $RG -n cae-craves-vnet --query id -o tsv) --metric NodeCount --interval PT1H --aggregation Maximum --offset 2d --query "value[0].timeseries[].{d:metadatavalues[0].value,v:data[-1].maximum}" -o tsv 2>&1 | head -5
  echo "# openai model retirement"; az cognitiveservices account deployment list -n aoai-craves-prod -g $RG --query "[].[name,properties.model.name,properties.model.version,properties.rateLimits[0].count]" -o tsv 2>&1 | col
  for m in gpt-4.1-mini text-embedding-3-small; do az cognitiveservices account list-models -n aoai-craves-prod -g $RG --query "[?name=='$m'].[name,version,deprecation.inference,lifecycleStatus]" -o tsv 2>/dev/null | sort -u | col; done
}

# do two apps hold the same value under a secret name? prints same/different only, never the value
same(){ a=$(az containerapp secret show -g $RG -n $1 --secret-name $2 --query value -o tsv 2>/dev/null | sha256sum | cut -c1-64); b=$(az containerapp secret show -g $RG -n $3 --secret-name $4 --query value -o tsv 2>/dev/null | sha256sum | cut -c1-64); e=$(printf '' | sha256sum | cut -c1-64); if [ "$a" = "$e" ] || [ "$b" = "$e" ]; then echo "$1/$2 vs $3/$4: one side is empty or missing"; elif [ "$a" = "$b" ]; then echo "$1/$2 vs $3/$4: same"; else echo "$1/$2 vs $3/$4: DIFFERENT"; fi; }
s_x1(){
  echo "# internal keys: does each caller hold the key the notification app checks?"
  for app in user-chef order subscription integration catalog auth; do same $app craves-internal-service-key notification craves-internal-service-key; done
  for app in user-chef order subscription; do same $app craves-internal-service-secret notification craves-internal-service-key; done
  same notification craves-internal-service-secret auth craves-internal-service-secret
  same user-chef craves-internal-service-secret auth craves-internal-service-secret
  echo "# media storage: transactions 7d by API and response"; MID=$(az storage account show -n stcravesmediacae6fb -g $RG --query id -o tsv)
  az monitor metrics list --resource $MID/blobServices/default --metric Transactions --interval P7D --offset 7d --aggregation Total --filter "ApiName eq '*' and ResponseType eq '*'" --query "value[0].timeseries[].[metadatavalues[?name.value=='apiname']|[0].value, metadatavalues[?name.value=='responsetype']|[0].value, data[0].total]" -o tsv 2>&1 | sort -k3 -n -r | head -12 | col
  echo "# docs storage: same"; DID=$(az storage account show -n stcravesdocscae6fb -g $RG --query id -o tsv)
  az monitor metrics list --resource $DID/blobServices/default --metric Transactions --interval P7D --offset 7d --aggregation Total --filter "ApiName eq '*' and ResponseType eq '*'" --query "value[0].timeseries[].[metadatavalues[?name.value=='apiname']|[0].value, metadatavalues[?name.value=='responsetype']|[0].value, data[0].total]" -o tsv 2>&1 | sort -k3 -n -r | head -8 | col
  echo "# failed management operations, 14d: who | operation | resource | message"
  az monitor activity-log list --offset 14d --status Failed --query "[].[caller,operationName.localizedValue,resourceId,properties.statusMessage]" -o tsv 2>/dev/null | awk -F'\t' '{n=split($3,a,"/"); m=$4; gsub(/[\r\n]/," ",m); print $1"\t"$2"\t"a[n]"\t"substr(m,1,230)}' | sort | uniq -c | sort -rn | head -8 | cut -c1-$((W*2)) | fold -w $W
  echo "# who changed what, 3d (writes that succeeded): who | count | operations"
  az monitor activity-log list --offset 3d --status Succeeded --query "[?contains(operationName.value,'write') || contains(operationName.value,'delete') || contains(operationName.value,'action')].[caller,operationName.value]" -o tsv 2>/dev/null | sort | uniq -c | sort -rn | head -24 | cut -c1-$W
}

s_fin(){
  for acc in stcravesmediacae6fb stcravesdocscae6fb; do echo "# $acc blob transactions 7d: api | response | count"; ID=$(az storage account show -n $acc -g $RG --query id -o tsv)
  az monitor metrics list --resource $ID/blobServices/default --metric Transactions --interval P1D --offset 7d --aggregation Total --filter "ApiName eq '*' and ResponseType eq '*'" -o json 2>/dev/null | jq -r '.value[0].timeseries[] | [(.metadatavalues[] | select(.name.value=="apiname") | .value), (.metadatavalues[] | select(.name.value=="responsetype") | .value), ([.data[].total // 0] | add)] | @tsv' | sort -t$'\t' -k3 -n -r | head -8 | col; done
  s_k x P14D usage; s_k x P1D noise
}

s_sb(){
  NS=sb-craves-cae6fb
  echo "# namespace: sku capacity status zr disableLocalAuth publicNet minTls"; az servicebus namespace show -g $RG -n $NS --query "[sku.name,sku.capacity,status,zoneRedundant,disableLocalAuth,publicNetworkAccess,minimumTlsVersion]" -o tsv | tr '\t' ' '
  echo "# queues: name status active dlq scheduled transferDlq maxDelivery lock ttl dupDetect size dlqOnExpiry"
  az servicebus queue list -g $RG --namespace-name $NS --query "[].[name,status,countDetails.activeMessageCount,countDetails.deadLetterMessageCount,countDetails.scheduledMessageCount,countDetails.transferDeadLetterMessageCount,maxDeliveryCount,lockDuration,defaultMessageTimeToLive,requiresDuplicateDetection,sizeInBytes,deadLetteringOnMessageExpiration]" -o tsv | col
  echo "# topics: name status size subs"; az servicebus topic list -g $RG --namespace-name $NS --query "[].[name,status,sizeInBytes,subscriptionCount,defaultMessageTimeToLive]" -o tsv | col
  echo "# subscriptions: topic sub status active dlq maxDelivery lock ttl dlqOnExpiry"
  for t in $(az servicebus topic list -g $RG --namespace-name $NS --query "[].name" -o tsv); do
    az servicebus topic subscription list -g $RG --namespace-name $NS --topic-name $t --query "[].[name,status,countDetails.activeMessageCount,countDetails.deadLetterMessageCount,maxDeliveryCount,lockDuration,defaultMessageTimeToLive,deadLetteringOnMessageExpiration]" -o tsv | sed "s/^/$t\t/"
  done | col
  echo "# auth rules"; az servicebus namespace authorization-rule list -g $RG --namespace-name $NS --query "[].[name,join(',',rights)]" -o tsv | col
  ID=$(az servicebus namespace show -g $RG -n $NS --query id -o tsv)
  echo "# metrics 7d (totals)"; for m in IncomingMessages OutgoingMessages DeadletteredMessages ServerErrors UserErrors ThrottledRequests; do az monitor metrics list --resource $ID --metric $m --interval P1D --offset 7d --aggregation Total Maximum Average -o json 2>/dev/null | jq -r --arg m $m '[.value[0].timeseries[0].data[]] | "\($m): total=\(map(.total//0)|add) max=\(map(.maximum//0)|max) lastAvg=\(map(.average//empty)|last)"'; done | paste -sd'|' | fold -w $W
}

s_pg(){
  az postgres flexible-server list -g $RG -o json > $O/pg.json
  echo "# server state ver sku tier storageGb autoGrow backupDays geo earliestRestore HA publicNet subnet az pwdAuth aadAuth loc"
  jq -r '.[] | [.name,.state,.version,.sku.name,.sku.tier,.storage.storageSizeGb,.storage.autoGrow,.backup.backupRetentionDays,.backup.geoRedundantBackup,.backup.earliestRestoreDate,.highAvailability.mode,.network.publicNetworkAccess,((.network.delegatedSubnetResourceId//"-")|split("/")|last),.availabilityZone,.authConfig.passwordAuth,.authConfig.activeDirectoryAuth,.location] | @tsv' $O/pg.json | col
  for s in $(jq -r '.[].name' $O/pg.json); do
    echo "# databases $s"; az postgres flexible-server db list -g $RG -s $s --query "[].name" -o tsv | paste -sd' '
    echo "# firewall $s"; az postgres flexible-server firewall-rule list -g $RG -n $s --query "[].[name,startIpAddress,endIpAddress]" -o tsv 2>&1 | col
    echo "# params $s"; for p in max_connections log_min_duration_statement idle_in_transaction_session_timeout statement_timeout shared_preload_libraries azure.extensions require_secure_transport password_encryption log_connections; do echo "$p=$(az postgres flexible-server parameter show -g $RG -s $s -n $p --query value -o tsv 2>/dev/null)"; done | paste -sd' ' | fold -w $W
    ID=$(jq -r --arg s $s '.[]|select(.name==$s)|.id' $O/pg.json)
    echo "# metrics 7d $s"
    for m in cpu_percent memory_percent storage_percent active_connections connections_failed deadlocks is_db_alive disk_iops_consumed_percentage cpu_credits_remaining txlogs_storage_used longest_transaction_time_sec; do
      az monitor metrics list --resource $ID --metric $m --interval PT1H --offset 7d --aggregation Average Maximum Minimum Total -o json 2>/dev/null | jq -r --arg m $m '[.value[0].timeseries[0].data[]] | "\($m): avg=\(map(.average//empty)|if length>0 then (add/length*100|round/100) else "-" end) max=\(map(.maximum//empty)|max) min=\(map(.minimum//empty)|min) total=\(map(.total//empty)|add)"'
    done
    echo "# diag settings $s"; az monitor diagnostic-settings list --resource $ID --query "[].[name,workspaceId]" -o tsv 2>&1 | col
    echo "# backups $s"; az postgres flexible-server backup list -g $RG -n $s --query "[].[name,backupType,completedTime,source]" -o tsv 2>&1 | tail -4 | col
  done
}

s_dns(){
  az network dns zone show -g $RG -n craves.in --query "[numberOfRecordSets,join(' ',nameServers)]" -o tsv | tr '\t' ' '
  echo "# public NS: $(dig +short NS craves.in | sort | paste -sd' ')"
  az network dns record-set list -g $RG -z craves.in -o json > $O/dns.json
  jq -r '.[] | [.name, (.type|split("/")|last), .TTL, (((.ARecords//[])|map(.ipv4Address)|join(",")) + ((.AAAARecords//[])|map(.ipv6Address)|join(",")) + (.CNAMERecord.cname // "") + ((.MXRecords//[])|map("\(.preference) \(.exchange)")|join(",")) + ((.TXTRecords//[])|map(.value|join(""))|join(" || ")) + ((.NSRecords//[])|map(.nsdname)|join(",")) + ((.SRVRecords//[])|map("\(.port) \(.target)")|join(",")) + ((.CAARecords//[])|map("\(.tag) \(.value)")|join(",")))] | @tsv' $O/dns.json | cut -c1-$W | col
  echo "# A/CNAME names: host | resolves-to | https code | cert notAfter + issuer"
  for n in $(jq -r '.[] | select(.type|test("/(A|CNAME)$")) | .name' $O/dns.json); do
    h=$([ "$n" = "@" ] && echo craves.in || echo "$n.craves.in"); case "$h" in \**) h="probe${h#\*}";; esac
    ip=$(dig +short $h | tail -1)
    code=$(curl -s -m 8 -o /dev/null -w "%{http_code}" https://$h/ 2>/dev/null)
    cert=$(echo | timeout 8 openssl s_client -servername $h -connect $h:443 2>/dev/null | openssl x509 -noout -enddate -issuer 2>/dev/null | paste -sd' ' | sed 's/notAfter=//;s/issuer=//' | cut -c1-90)
    printf "%s\t%s\t%s\t%s\n" "$h" "${ip:-NO-DNS}" "$code" "$cert"
  done | col
  echo "# mail DNS"; for r in "MX craves.in" "TXT craves.in" "TXT _dmarc.craves.in" "CNAME selector1._domainkey.craves.in" "CNAME selector2._domainkey.craves.in" "TXT notify.craves.in" "TXT _dmarc.notify.craves.in" "CAA craves.in" "CNAME autodiscover.craves.in"; do echo "$r => $(dig +short $r | paste -sd' ' | cut -c1-170)"; done
  echo "# domain registration (RDAP)"; curl -sL -m 20 https://rdap.org/domain/craves.in -o /tmp/rdap.json; jq -r '([.events[]? | "\(.eventAction)=\(.eventDate)"] | join("  ")), ("status: " + ([.status[]?]|join(","))), ("registrar: " + ([.entities[]? | select(.roles|index("registrar")) | (.vcardArray[1][]? | select(.[0]=="fn") | .[3])]|join(",")))' /tmp/rdap.json 2>&1 | cut -c1-$W
}

s_pub(){
  echo "# host path -> code size redirect | headers"
  for h in craves.in www.craves.in api.craves.in admin.craves.in voice.craves.in; do
    for p in / /robots.txt /sitemap.xml /.well-known/assetlinks.json /.well-known/apple-app-site-association /.well-known/security.txt /favicon.ico /manifest.webmanifest /actuator /actuator/health /actuator/env /actuator/prometheus /v3/api-docs /swagger-ui/index.html /internal/v1/identities/x /api/v1/health /api/health /health /.env /.git/config /api/v1/admin/fleet/courier-billing/settings /api/v1/webhooks/delivery/pidge /api/v1/auth/otp/send /api/v1/catalog/kitchens /api/v1/internal /api/internal/v1/identities/x; do
      printf "%s\t%s\t" "$h" "$p"; curl -s -m 10 -o /tmp/b -D /tmp/h -w "%{http_code}\t%{size_download}\t%{redirect_url}\t" https://$h$p 2>/dev/null; echo "$(grep -i -E '^(server|via|content-type):' /tmp/h | tr -d '\r' | paste -sd' ' | cut -c1-70) $(head -c 60 /tmp/b | tr -d '\n\r\t' | cut -c1-50)"
    done
  done | col
  echo "# http->https and security headers"; for h in craves.in api.craves.in admin.craves.in; do echo "$h http: $(curl -s -m 8 -o /dev/null -w '%{http_code} %{redirect_url}' http://$h/)"; curl -s -m 10 -o /dev/null -D - https://$h/ | grep -i -E "^(strict-transport|content-security|x-frame|x-content-type|referrer-policy|permissions-policy|cache-control|set-cookie|access-control|x-powered-by|server|via):" | tr -d '\r' | cut -c1-$W | sed "s/^/  /"; done
  echo "# TLS versions accepted"; for v in tls1 tls1_1 tls1_2 tls1_3; do echo "craves.in $v: $(echo | timeout 6 openssl s_client -$v -connect craves.in:443 -servername craves.in 2>&1 | grep -c 'Cipher is [A-Z]')"; done | paste -sd' '
}

s_site(){
  curl -s -m 20 https://craves.in/sitemap.xml -o /tmp/sm.xml; echo "sitemap urls: $(grep -o '<loc>[^<]*' /tmp/sm.xml | wc -l)"
  grep -o "<loc>[^<]*" /tmp/sm.xml | sed 's/<loc>//' | head -400 | while read u; do c=$(curl -s -m 15 -o /dev/null -w "%{http_code} %{time_total}" "$u"); echo "$c $u"; done > $O/site_all.txt
  echo "status counts: $(awk '{print $1}' $O/site_all.txt | sort | uniq -c | paste -sd' ')"
  grep -v "^200 " $O/site_all.txt | head -40
  echo "# slowest"; sort -k2 -n -r $O/site_all.txt | head -6
  echo "# robots"; curl -s -m 10 https://craves.in/robots.txt | head -25
  echo "# assetlinks"; curl -s -m 10 https://craves.in/.well-known/assetlinks.json | tr -d '\n ' | cut -c1-600
}

s_stor(){
  echo "# account sku kind blobPublic minTls httpsOnly publicNet defaultAction sharedKey"
  az storage account list -g $RG --query "[].[name,sku.name,kind,allowBlobPublicAccess,minimumTlsVersion,enableHttpsTrafficOnly,publicNetworkAccess,networkRuleSet.defaultAction,allowSharedKeyAccess]" -o tsv | col
  for s in $(az storage account list -g $RG --query "[].name" -o tsv); do
    echo "# containers $s: name publicAccess lease immutability modified"; az storage container-rm list --storage-account $s -g $RG --query "[].[name,publicAccess,leaseState,hasImmutabilityPolicy,lastModifiedTime]" -o tsv 2>&1 | col
    echo "# blob service $s: softDelete days containerSoftDelete versioning changeFeed corsRules"; az storage account blob-service-properties show --account-name $s -g $RG --query "[deleteRetentionPolicy.enabled,deleteRetentionPolicy.days,containerDeleteRetentionPolicy.enabled,isVersioningEnabled,changeFeed.enabled,length(cors.corsRules)]" -o tsv 2>&1 | tr '\t' ' '
    az storage account blob-service-properties show --account-name $s -g $RG --query "cors.corsRules[].[join(',',allowedOrigins),join(',',allowedMethods)]" -o tsv 2>&1 | col
    echo "# file shares $s"; az storage share-rm list --storage-account $s -g $RG --query "[].[name,shareQuota,accessTier]" -o tsv 2>&1 | col
    ID=$(az storage account show -n $s -g $RG --query id -o tsv)
    az monitor metrics list --resource $ID --metric UsedCapacity --interval PT1H --offset 1d --aggregation Average -o json 2>/dev/null | jq -r '[.value[0].timeseries[0].data[].average//empty]|last|"UsedCapacity bytes=\(.)"'
    echo "transactions 7d by response: $(az monitor metrics list --resource $ID --metric Transactions --interval P1D --offset 7d --aggregation Total --filter "ResponseType eq '*'" -o json 2>/dev/null | jq -r '.value[0].timeseries[] | "\(.metadatavalues[0].value)=\([.data[].total//0]|add)"' | paste -sd' ' | cut -c1-170)"
  done
}

s_kv(){
  for v in $(az keyvault list -g $RG --query "[].name" -o tsv); do
    echo "# vault: name rbac purgeProtect softDelete days publicNet defaultAction sku"; az keyvault show -n $v --query "[name,properties.enableRbacAuthorization,properties.enablePurgeProtection,properties.enableSoftDelete,properties.softDeleteRetentionInDays,properties.publicNetworkAccess,properties.networkAcls.defaultAction,properties.sku.name]" -o tsv | tr '\t' ' '
    echo "# secrets: name enabled expires updated"; az keyvault secret list --vault-name $v --query "[].[name,attributes.enabled,attributes.expires,attributes.updated]" -o tsv 2>&1 | cut -c1-$W | col
    echo "# certs"; az keyvault certificate list --vault-name $v --query "[].[name,attributes.enabled,attributes.expires]" -o tsv 2>&1 | cut -c1-$W | col
    echo "# access policies"; az keyvault show -n $v --query "properties.accessPolicies[].[objectId,join(',',permissions.secrets)]" -o tsv | col
  done
  echo "# app secrets: app kv-refs inline"; jq -r '.[] | .name as $n | (.properties.configuration.secrets // []) | [$n, (map(select(.keyVaultUrl))|length), (map(select(.keyVaultUrl|not))|length)] | @tsv' $O/apps.json | col
}

s_mon(){
  echo "# metric alerts"; az monitor metrics alert list -g $RG --query "[].[name,enabled,severity,scopes[0]]" -o tsv 2>&1 | col
  echo "# log alerts"; az monitor scheduled-query list -g $RG --query "[].[name,enabled,severity]" -o tsv 2>&1 | col
  echo "# activity log alerts"; az monitor activity-log alert list --query "[].[name,enabled,resourceGroup]" -o tsv 2>&1 | col
  echo "# action groups"; az monitor action-group list --query "[].[name,enabled,resourceGroup,join(',',emailReceivers[].emailAddress)]" -o tsv 2>&1 | col
  echo "# budgets: name amount grain currentSpend unit forecast endDate notifications"; az rest --method get --url "https://management.azure.com/subscriptions/$SUB/providers/Microsoft.Consumption/budgets?api-version=2023-05-01" -o json 2>&1 | jq -r '.value[]? | [.name,.properties.amount,.properties.timeGrain,.properties.currentSpend.amount,.properties.currentSpend.unit,(.properties.forecastSpend.amount//"-"),(.properties.timePeriod.endDate//"-"), ([.properties.notifications[]? | "\(.threshold)%\(.thresholdType//"")\(if .enabled then "" else "(off)" end)->\((.contactEmails//[])|join("+"))\(if ((.contactGroups//[])|length)>0 then "+AG" else "" end)"]|join(" ; "))] | @tsv' | col
  echo "# cost month-to-date by service"; az rest --method post --url "https://management.azure.com/subscriptions/$SUB/providers/Microsoft.CostManagement/query?api-version=2023-11-01" --body '{"type":"ActualCost","timeframe":"MonthToDate","dataset":{"granularity":"None","aggregation":{"totalCost":{"name":"Cost","function":"Sum"}},"grouping":[{"type":"Dimension","name":"ServiceName"}]}}' -o json 2>&1 | jq -r '.properties.rows[]? | [(.[0]*100|round/100), .[1], .[2]] | @tsv' | sort -rn | col
  echo "# cost per day, last 30d"; az rest --method post --url "https://management.azure.com/subscriptions/$SUB/providers/Microsoft.CostManagement/query?api-version=2023-11-01" --body "{\"type\":\"ActualCost\",\"timeframe\":\"Custom\",\"timePeriod\":{\"from\":\"$(date -u -d '30 days ago' +%F)T00:00:00Z\",\"to\":\"$(date -u +%F)T23:59:59Z\"},\"dataset\":{\"granularity\":\"Daily\",\"aggregation\":{\"totalCost\":{\"name\":\"Cost\",\"function\":\"Sum\"}}}}" -o json 2>&1 | jq -r '[.properties.rows[]? | "\(.[1]|tostring|.[4:8])=\(.[0]|round)"] | join(" ")' | fold -w $W
  echo "# advisor: category impact type resource problem"; az advisor recommendation list --query "[].[category,impact,impactedField,impactedValue,shortDescription.problem]" -o tsv 2>&1 | sed 's/Microsoft\.//' | sort | cut -c1-$W | col
  echo "# resource health (not Available)"; az rest --method get --url "https://management.azure.com/subscriptions/$SUB/providers/Microsoft.ResourceHealth/availabilityStatuses?api-version=2023-07-01-preview" -o json 2>&1 | jq -r '.value[]? | select(.properties.availabilityState!="Available") | [(.id|split("/providers/Microsoft.ResourceHealth")[0]|split("/")|.[-1]), .properties.availabilityState, (.properties.summary//""|.[0:110])] | @tsv' | col
  echo "# activity log: failed operations, 14d (count time op resource caller)"; az monitor activity-log list --offset 14d --status Failed --max-events 400 --query "[].[eventTimestamp,operationName.value,resourceId,caller]" -o tsv 2>&1 | awk -F'\t' '{n=split($3,a,"/"); print substr($1,1,10)"\t"$2"\t"a[n]"\t"$4}' | sort | uniq -c | cut -c1-$W | tail -40
  echo "# diagnostic settings on key resources"; for id in $(az resource list -g $RG --query "[?type=='Microsoft.ServiceBus/namespaces'||type=='Microsoft.KeyVault/vaults'||type=='Microsoft.ApiManagement/service'||type=='Microsoft.Communication/CommunicationServices'||type=='Microsoft.CognitiveServices/accounts'||type=='Microsoft.Storage/storageAccounts'||type=='Microsoft.App/managedEnvironments'].id" -o tsv); do echo "$(basename $id): $(az monitor diagnostic-settings list --resource $id --query "[].name" -o tsv 2>/dev/null | paste -sd, )"; done | paste -sd' ' | fold -w $W
}

s_misc(){
  echo "# ACR: sku admin publicNet anonPull"; az acr show -n cravesacrcae6fb --query "[sku.name,adminUserEnabled,publicNetworkAccess,anonymousPullEnabled]" -o tsv | tr '\t' ' '; az acr show-usage -n cravesacrcae6fb --query "value[].[name,currentValue,limit,unit]" -o tsv | col
  for r in $(az acr repository list -n cravesacrcae6fb -o tsv 2>/dev/null); do echo "$r:$(az acr repository show-tags -n cravesacrcae6fb --repository $r --query "length(@)" -o tsv 2>/dev/null)"; done | paste -sd' ' | fold -w $W
  echo "# Log Analytics: sku retention dailyCapGb ingestionStatus"; az monitor log-analytics workspace show -g $RG -n law-craves-prod --query "[sku.name,retentionInDays,workspaceCapping.dailyQuotaGb,workspaceCapping.dataIngestionStatus,publicNetworkAccessForIngestion]" -o tsv | tr '\t' ' '
  echo "# role assignments"; az role assignment list --all --query "[].[principalName,principalType,roleDefinitionName,scope]" -o tsv | sed "s#/subscriptions/$SUB##;s#/resourceGroups/##;s#/providers/Microsoft\.#:#" | sort | cut -c1-$W | col
  echo "# managed identities"; az identity list -g $RG --query "[].[name,principalId]" -o tsv | col
  echo "# AI accounts: name kind loc sku publicNet disableLocalAuth endpoint"; az cognitiveservices account list -g $RG --query "[].[name,kind,location,sku.name,properties.publicNetworkAccess,properties.disableLocalAuth,properties.endpoint]" -o tsv | col
  for a in $(az cognitiveservices account list -g $RG --query "[].name" -o tsv); do az cognitiveservices account deployment list -n $a -g $RG --query "[].[name,properties.model.name,properties.model.version,sku.name,sku.capacity,properties.provisioningState,properties.versionUpgradeOption]" -o tsv 2>&1 | sed "s/^/$a\t/"; done | col
  echo "# APIM: sku cap state url publicNet vnet created"; az apim show -n apim-craves-cae6fb -g $RG --query "[sku.name,sku.capacity,provisioningState,gatewayUrl,publicNetworkAccess,virtualNetworkType,createdAtUtc]" -o tsv 2>&1 | tr '\t' ' '
  az apim api list --service-name apim-craves-cae6fb -g $RG --query "[].[name,path,serviceUrl,subscriptionRequired]" -o tsv 2>&1 | cut -c1-$W | col | head -30
  echo "# public IPs"; az network public-ip list --query "[].[name,resourceGroup,ipAddress,sku.name]" -o tsv | col
  echo "# subnets: name prefix nat nsg delegation"; az network vnet list -g $RG --query "[].subnets[].[name,addressPrefix,natGateway.id,networkSecurityGroup.id,delegations[0].serviceName]" -o tsv | awk -F'\t' '{n=split($3,a,"/"); m=split($4,b,"/"); print $1"\t"$2"\tnat="a[n]"\tnsg="b[m]"\t"$5}' | col
  echo "# NSG rules"; az network nsg list --query "[].securityRules[].[name,direction,access,priority,protocol,sourceAddressPrefix,destinationPortRange]" -o tsv | col
  echo "# private endpoints / private DNS"; az network private-endpoint list -g $RG --query "[].[name,provisioningState]" -o tsv | col; az network private-dns zone list -g $RG --query "[].[name,numberOfRecordSets]" -o tsv | col
  echo "# ACS email: domains + sender usernames"; az communication email domain list --email-service-name ecs-craves-prod -g $RG --query "[].[name,domainManagement,verificationStates.Domain.status,verificationStates.SPF.status,verificationStates.DKIM.status,verificationStates.DKIM2.status,verificationStates.DMARC.status,userEngagementTracking]" -o tsv 2>&1 | grep -v -i preview | col
}

sec=$1; shift
if [ "$sec" = p ]; then st=${2:-1}; echo "[$1 lines $st-$((st+50)) of $(wc -l < $O/$1)]"; sed -n "${st},$((st+50))p" $O/$1 | cut -c1-$W; exit; fi
out=$O/$sec${1:+_$1}.txt
{ echo "## $sec $* $(date -u +%H:%M:%S)"; s_$sec "$@"; echo "## end $(date -u +%H:%M:%S)"; } > $out 2>&1
echo "[$(basename $out): $(wc -l < $out) lines]"; sed -n "1,50p" $out | cut -c1-$W

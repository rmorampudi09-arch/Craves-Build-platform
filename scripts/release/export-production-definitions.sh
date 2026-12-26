#!/usr/bin/env bash
# Writes each production Container App's definition to config/production/apps/<app>.json, so the repository shows what
# production is set to. Read-only: it only runs `az containerapp list` and `az containerapp show`.
#
#   bash scripts/release/export-production-definitions.sh            # in Cloud Shell, from a checkout; then commit the diff
#   bash scripts/release/export-production-definitions.sh --self-test # no Azure needed
#
# This repository is public. Kept: image, CPU and memory, scale, ingress and custom domain names, probes, secret NAMES and
# every setting's NAME. A setting's VALUE is kept only for on/off and mode switches (names ending _ENABLED, _APPROVED,
# _READY or _MODE, and CRAVES_ENVIRONMENT). Every other value is written as "<set>": plain settings hold addresses, phone
# numbers and test data. Secret values are never read (`az containerapp show` does not return them).
set -euo pipefail

FILTER='
def keep: test("(_ENABLED|_APPROVED|_READY|_MODE)$") or . == "CRAVES_ENVIRONMENT";
{
  name,
  revisionMode: .properties.configuration.activeRevisionsMode,
  ingress: (.properties.configuration.ingress as $i | if $i == null then null else
    {external: $i.external, targetPort: $i.targetPort, transport: $i.transport,
     customDomains: [($i.customDomains // [])[] | {name, bindingType}]} end),
  secretNames: ([(.properties.configuration.secrets // [])[].name] | sort),
  registries: [(.properties.configuration.registries // [])[].server],
  identity: (.identity.type // null),
  scale: (.properties.template.scale | {minReplicas, maxReplicas, rules: [(.rules // [])[].name]}),
  containers: [.properties.template.containers[] | {
    name, image, resources: (.resources | {cpu, memory}),
    probes: [(.probes // [])[] | {type, path: (.httpGet.path // null), port: (.httpGet.port // .tcpSocket.port // null)}],
    env: ([(.env // [])[] | if .secretRef then {name, secretRef}
                            elif (.name | keep) then {name, value}
                            else {name, value: "<set>"} end] | sort_by(.name))
  }]
}'

if [ "${1:-}" = "--self-test" ]; then
  out=$(jq -S "$FILTER" <<'JSON'
{"name":"order","identity":{"type":"UserAssigned"},"properties":{"configuration":{"activeRevisionsMode":"Single",
 "ingress":{"external":false,"targetPort":8080,"transport":"Auto","customDomains":[{"name":"api.example.test","bindingType":"SniEnabled","certificateId":"/subscriptions/x/cert"}]},
 "secrets":[{"name":"db-password"},{"name":"a-key"}],"registries":[{"server":"reg.example.test","identity":"/subscriptions/x/id"}]},
 "template":{"scale":{"minReplicas":1,"maxReplicas":1,"rules":null},"containers":[{"name":"order","image":"reg.example.test/craves/order-service:abc123",
 "resources":{"cpu":0.5,"memory":"1Gi","ephemeralStorage":"2Gi"},"probes":[{"type":"Liveness","httpGet":{"path":"/actuator/health/liveness","port":8080}}],
 "env":[{"name":"SPRING_DATASOURCE_PASSWORD","secretRef":"db-password"},{"name":"CRAVES_CHEF_ACCEPTANCE_WORKER_ENABLED","value":"true"},
        {"name":"CRAVES_ENVIRONMENT","value":"prodlow"},{"name":"CRAVES_FLEET_TEST_MODE","value":"false"},
        {"name":"CRAVES_OTP_TEST_CODE","value":"123456"},{"name":"CRAVES_SUPPORT_PHONE","value":"+910000000000"},
        {"name":"SPRING_DATASOURCE_URL","value":"jdbc:postgresql://db.example.test/craves"}]}]}}}
JSON
)
  check() { jq -e "$1" >/dev/null <<<"$out" || { echo "self-test failed: $1" >&2; exit 1; }; }
  check '.containers[0].env | map(select(.name=="CRAVES_CHEF_ACCEPTANCE_WORKER_ENABLED"))[0].value == "true"'
  check '.containers[0].env | map(select(.name=="CRAVES_ENVIRONMENT"))[0].value == "prodlow"'
  check '.containers[0].env | map(select(.name=="CRAVES_FLEET_TEST_MODE"))[0].value == "false"'
  check '.containers[0].env | map(select(.name=="SPRING_DATASOURCE_PASSWORD"))[0] == {"name":"SPRING_DATASOURCE_PASSWORD","secretRef":"db-password"}'
  check '.containers[0].env | map(select(.name=="CRAVES_OTP_TEST_CODE" or .name=="CRAVES_SUPPORT_PHONE" or .name=="SPRING_DATASOURCE_URL")) | all(.value == "<set>")'
  check '.secretNames == ["a-key","db-password"] and .scale == {"minReplicas":1,"maxReplicas":1,"rules":[]}'
  check '.ingress.customDomains == [{"name":"api.example.test","bindingType":"SniEnabled"}] and .containers[0].image == "reg.example.test/craves/order-service:abc123"'
  # Nothing that was redacted or left out may appear anywhere in the output.
  for leaked in 123456 +910000000000 db.example.test /subscriptions/ ephemeralStorage; do
    if grep -qF -- "$leaked" <<<"$out"; then echo "self-test failed: $leaked leaked" >&2; exit 1; fi
  done
  echo "self-test passed"; exit 0
fi

RG="${1:-rg-craves-prod}"; OUT="${2:-config/production/apps}"
mkdir -p "$OUT"
for app in $(az containerapp list -g "$RG" --query "[].name" -o tsv); do
  az containerapp show -g "$RG" -n "$app" -o json | jq -S "$FILTER" > "$OUT/$app.json"
  echo "wrote $OUT/$app.json"
done

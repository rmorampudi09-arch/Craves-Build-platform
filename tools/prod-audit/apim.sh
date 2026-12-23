#!/usr/bin/env bash
# Read-only: does anything in production depend on API Management? Changes nothing.
RG=rg-craves-prod; N=apim-craves-cae6fb
echo "# APIM: its address | custom hostnames | size | created"
az apim show -g $RG -n $N --query "[gatewayUrl, join(',', hostnameConfigurations[].hostName), sku.name, createdAtUtc]" -o tsv 2>/dev/null | paste -sd' '
echo "# APIM APIs: name | path | where it forwards"
az apim api list -g $RG --service-name $N --query "[].[name,path,serviceUrl]" -o tsv 2>/dev/null | cut -c1-170
echo "# DNS records in craves.in that point at it: $(az network dns record-set list -g $RG -z craves.in -o json 2>/dev/null | grep -i -c 'azure-api')"
echo "# app settings or secrets that name it (app:setting):"
az containerapp list -g $RG -o json 2>/dev/null | python3 -c "
import json,sys
hits=set()
for a in json.load(sys.stdin):
    for c in a['properties']['template']['containers']:
        for e in c.get('env') or []:
            v=(e.get('value') or '').lower()
            if 'azure-api' in v or 'apim-craves' in v: hits.add(a['name']+':'+e['name']+' (value names it)')
            if 'apim' in e['name'].lower(): hits.add(a['name']+':'+e['name']+' (name only)')
    for s in a['properties']['configuration'].get('secrets') or []:
        if 'apim' in s['name'].lower(): hits.add(a['name']+':secret '+s['name'])
print('\n'.join(sorted(hits)) or 'none')
"
D=~/gwimg; f=$(grep -rl "api_routes" $D 2>/dev/null | head -1)
echo "# gateway rules file: ${f:-not downloaded}"
[ -n "$f" ] && { echo "lines that send traffic to API Management (azure-api): $(grep -i -c 'azure-api' $f)"; echo "lines that mention APIM at all: $(grep -i -c 'apim' $f)"; grep -n -i 'apim\|azure-api' $f | sed -E 's/(X-Craves-Gw[^ ]* )[^ ]+/\1<key>/' | cut -c1-150 | head -12; }

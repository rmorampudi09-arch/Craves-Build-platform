#!/usr/bin/env bash
# Approved in chat on 24 Dec 2026, 00:02 IST: delete the API Management service nothing uses (368 calls in 26 days, none successful).
# Azure keeps a deleted service recoverable for 48 hours ("az apim deletedservice list"); after that it is gone for good.
# Sections: d0 (what it holds, read-only), d1 (delete), d2 (state after, and the site still answers)
RG=rg-craves-prod; N=apim-craves-cae6fb
d0(){ echo "# state | size | locks on it"; echo "$(az apim show -g $RG -n $N --query "[provisioningState,sku.name,sku.capacity]" -o tsv 2>/dev/null | paste -sd' ') | locks: $(az lock list -g $RG --query "length([?contains(id, '$N') || level!=null])" -o tsv 2>/dev/null)"
  echo "# APIs: name | path | operations"; for a in $(az apim api list -g $RG --service-name $N --query "[].name" -o tsv 2>/dev/null); do echo "$a | $(az apim api show -g $RG --service-name $N --api-id $a --query path -o tsv) | $(az apim api operation list -g $RG --service-name $N --api-id $a --query "[].[method,urlTemplate]" -o tsv 2>/dev/null | paste -sd';' | cut -c1-120)"; done
  echo "# named values (names only): $(az apim nv list -g $RG --service-name $N --query "[].name" -o tsv 2>/dev/null | paste -sd' ')"
  echo "# products: $(az apim product list -g $RG --service-name $N --query "[].name" -o tsv 2>/dev/null | paste -sd' ')"; }
d1(){ az apim delete -g $RG -n $N --yes --no-wait 2>&1 | grep -v -i "warning\|^$" | tail -2; echo "delete requested $(date -u +%H:%M:%S)"; }
d2(){ echo "service: $(az apim show -g $RG -n $N --query provisioningState -o tsv 2>/dev/null || echo gone)"
  echo "recoverable copy (name | deleted | removed for good on): $(az apim deletedservice list --query "[?name=='$N'].[name,deletionDate,scheduledPurgeDate]" -o tsv 2>/dev/null | paste -sd' ')"
  for u in https://craves.in/ https://api.craves.in/api/v1/catalog/kitchens https://admin.craves.in/ https://voice.craves.in/; do printf "%s %s  " "$(curl -s -o /dev/null -w '%{http_code}' -m 15 $u)" "$u"; done; echo; }
"$@"

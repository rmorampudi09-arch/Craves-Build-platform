#!/usr/bin/env bash
# Read-only re-check after other sessions' releases (25 Dec 2026). Changes nothing.
# Sections: acct, apps, sett, restarts
RG=rg-craves-prod; D=$(dirname "$0")
acct(){ az account show --query "[name,id]" -o tsv | paste -sd' ' | cut -c1-90; }
apps(){ az containerapp list -g $RG -o json 2>/dev/null | python3 $D/chk.py apps; }
sett(){ az containerapp list -g $RG -o json 2>/dev/null | python3 $D/chk.py sett; }
restarts(){ for a in $(az containerapp list -g $RG --query "[].name" -o tsv 2>/dev/null); do r=$(az containerapp replica list -g $RG -n $a --query "sum([].properties.containers[].restartCount)" -o tsv 2>/dev/null); echo -n "$a=${r:-?} "; done; echo; }
"$@"

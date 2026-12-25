#!/usr/bin/env bash
# Approved by the owner in chat on 25 Dec 2026: email alerts for production. Until now nobody received CRAVES_ALERT lines and Azure had 0 alert rules.
# The action group mails whoever holds the Owner role on the subscription, so no address is kept in this file.
# Sections: a1 (action group), a2 (three log alert rules), a3 (list what exists), a4 (send a test email)
# Remove: for r in craves-alert-lines craves-platform-restart craves-failed-jobs; do az monitor scheduled-query delete -g rg-craves-prod -n $r --yes; done
#         az monitor action-group delete -g rg-craves-prod -n ag-craves-ops
RG=rg-craves-prod; AG=ag-craves-ops; OWNER=8e3af657-a8ff-443c-a75c-2fe8c4bcb635   # built-in Owner role
az config set extension.use_dynamic_install=yes_without_prompt extension.dynamic_install_allow_preview=true 2>/dev/null
q(){ grep -v -i "warning\|preview\|^$" | tail -${1:-3} | cut -c1-190; }

a1(){ SUB=$(az account show --query id -o tsv); [ "${SUB%%-*}" = cae6fb0e ] || { echo "wrong subscription: stop"; return 1; }
  echo "people holding Owner on the subscription itself: $(az role assignment list --scope /subscriptions/$SUB --role Owner --query "length([?scope=='/subscriptions/$SUB' && principalType=='User'])" -o tsv)"
  az monitor action-group create -g $RG -n $AG --short-name cravesops --action armrole owners $OWNER usecommonalertschema -o none 2>&1 | q
  echo "action group: $(az monitor action-group show -g $RG -n $AG --query "[name,enabled,armRoleReceivers[0].name,armRoleReceivers[0].roleId]" -o tsv | paste -sd' ')"; }

rule(){ local name=$1 sev=$2 cond=$3 desc=$4 query=$5
  az monitor scheduled-query create -g $RG -n "$name" --scopes "$(az monitor log-analytics workspace show -g $RG -n law-craves-prod --query id -o tsv)" \
    --description "$desc" --severity $sev --evaluation-frequency 15m --window-size 30m \
    --condition "$cond" --condition-query q="$query" \
    --action-groups "$(az monitor action-group show -g $RG -n $AG --query id -o tsv)" -o none 2>&1 | q
  echo "$name: $(az monitor scheduled-query show -g $RG -n "$name" --query "[enabled,severity,evaluationFrequency,windowSize]" -o tsv 2>/dev/null | paste -sd' ')"; }

a2(){
  rule craves-alert-lines 2 "count 'q' > 0 where code includes *" \
    "An app wrote a CRAVES_ALERT line; one alert per code. Open the results to read the line; infra/monitoring/README.md in the repo says what each code means. Left out on purpose: LEDGER_OUTBOX_BACKLOG (a placeholder) and CASHFREE_PAYOUT_REFUSED (known since 15 Dec 2026, owner waiting on Cashfree). Remove the second filter once Cashfree accepts transfers." \
    'ContainerAppConsoleLogs_CL | where Log_s has "CRAVES_ALERT" | extend code=extract(@"alert=([A-Za-z0-9_]+)", 1, Log_s) | where code !in ("LEDGER_OUTBOX_BACKLOG", "CASHFREE_PAYOUT_REFUSED") | project TimeGenerated, app=ContainerAppName_s, code, line=substring(Log_s, indexof(Log_s, "CRAVES_ALERT"), 300)'
  rule craves-platform-restart 1 "count 'q' > 0" \
    "Eight or more apps started within 30 minutes: the whole platform restarted (Azure maintenance on 10, 16 and 23 Dec 2026 looked like this). Check that the site and the API answer." \
    'ContainerAppSystemLogs_CL | where Reason_s == "ContainerStarted" | summarize apps=dcount(ContainerAppName_s) | where apps >= 8'
  rule craves-failed-jobs 2 "count 'q' > 0" \
    "A scheduled job threw an error, or the mail service refused an email. Open the results to see which app and which line." \
    'ContainerAppConsoleLogs_CL | where Log_s has_any ("Unexpected error occurred in scheduled task", "ACS_EMAIL_REFUSED", "ACS_EMAIL_SEND_UNKNOWN") | project TimeGenerated, app=ContainerAppName_s, line=substring(Log_s, 0, 300)'
}
a3(){ echo "# rules: name enabled severity every window"; az monitor scheduled-query list -g $RG --query "[].[name,enabled,severity,evaluationFrequency,windowSize]" -o tsv 2>/dev/null; echo "# action groups"; az monitor action-group list -g $RG --query "[].[name,enabled]" -o tsv; }
a4(){ az monitor action-group test-notifications create -g $RG --action-group-name $AG --alert-type logalertv2 --add-action armrole owners $OWNER usecommonalertschema 2>&1 | q 4; echo "test email requested $(date -u +%H:%M:%S)"; }
"$@"

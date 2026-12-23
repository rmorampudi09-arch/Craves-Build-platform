#!/usr/bin/env bash
# Approved in chat on 23 Dec 2026: Azure-managed certificates for the five site addresses (the uploaded ones expire 14-15 Feb 2027).
# Sections: c1 (ask Azure for the certificates; live traffic untouched), cs (status), cb <host> (switch one address), cv (who serves what)
# Roll back one address: az containerapp hostname bind -g rg-craves-prod -n gateway --hostname <host> --environment cae-craves-vnet --certificate <old uploaded name, e.g. voice-craves-in>
RG=rg-craves-prod; ENV=cae-craves-vnet; SUB=cae6fb0e-2208-4485-abb7-df794a122536; V=2024-03-01
B="https://management.azure.com/subscriptions/$SUB/resourceGroups/$RG/providers"
HOSTS="voice.craves.in admin.craves.in api.craves.in www.craves.in craves.in"
q(){ grep -v -i "warning\|preview\|^$" | tail -${1:-2} | cut -c1-190; }
mcname(){ echo "mc-$(echo $1 | tr . -)"; }
mcid(){ echo "/subscriptions/$SUB/resourceGroups/$RG/providers/Microsoft.App/managedEnvironments/$ENV/managedCertificates/$(mcname $1)"; }
az config set extension.use_dynamic_install=yes_without_prompt extension.dynamic_install_allow_preview=true 2>/dev/null

c1(){ for h in ${@:-$HOSTS}; do echo "request $h: $(az rest --method put --url "https://management.azure.com$(mcid $h)?api-version=$V" --body "{\"location\":\"centralindia\",\"properties\":{\"subjectName\":\"$h\",\"domainControlValidation\":\"HTTP\"}}" --query "properties.provisioningState" -o tsv 2>&1 | tail -1 | cut -c1-150)"; done; }
cs(){ az rest --method get --url "$B/Microsoft.App/managedEnvironments/$ENV/managedCertificates?api-version=$V" --query "value[].[name,properties.subjectName,properties.provisioningState,properties.expirationDate,properties.error]" -o tsv 2>&1 | cut -c1-190; }
cv(){ for h in $HOSTS; do echo "$h | $(echo | timeout 12 openssl s_client -connect $h:443 -servername $h 2>/dev/null | openssl x509 -noout -issuer -enddate 2>/dev/null | sed -E 's/issuer=//;s/notAfter=/ until /' | paste -sd' ' | cut -c1-120) | $(curl -s -o /dev/null -w '%{http_code}' -m 12 https://$h/)"; done; }
# switch one address to its managed certificate; refuses unless Azure says the certificate is ready
cb(){ h=$1; st=$(az rest --method get --url "https://management.azure.com$(mcid $h)?api-version=$V" --query "properties.provisioningState" -o tsv 2>/dev/null)
  [ "$st" = Succeeded ] || { echo "$h: certificate is '$st', not switching"; return 1; }
  az containerapp hostname bind -g $RG -n gateway --hostname $h --environment $ENV --certificate "$(mcid $h)" -o none 2>&1 | q
  echo "bound now: $(az containerapp show -g $RG -n gateway --query "properties.configuration.ingress.customDomains[?name=='$h'].[name,bindingType,certificateId]" -o tsv | awk '{n=split($3,a,"/"); print $1, $2, a[n-1]"/"a[n]}')"
}
# switch the other four one at a time; stop at the first that does not serve the new certificate with its usual answer
call(){ for p in admin.craves.in:307 api.craves.in:404 www.craves.in:301 craves.in:200; do h=${p%%:*}; want=${p##*:}
    cb $h | tail -1
    ok=0; for i in 1 2 3 4 5 6 7 8 9; do sleep 10
      iss=$(echo | timeout 12 openssl s_client -connect $h:443 -servername $h 2>/dev/null | openssl x509 -noout -issuer 2>/dev/null)
      code=$(curl -s -o /dev/null -w '%{http_code}' -m 12 https://$h/)
      case "$iss" in *DigiCert*) [ "$code" = "$want" ] && { ok=1; break; };; esac; done
    echo "$h: new certificate served=$([ $ok = 1 ] && echo yes || echo NO) answer=$code (usual $want)"
    [ $ok = 1 ] || { echo "STOP at $h"; return 1; }; done; }

"$@"

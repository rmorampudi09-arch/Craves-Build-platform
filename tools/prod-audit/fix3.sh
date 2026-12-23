#!/usr/bin/env bash
# Approved in chat on 23 Dec 2026 ("fix all of them"). Small settings fixes from the scan's housekeeping tables.
# Sections: s1 (storage settings, read-only), s2 (soft delete on the two live accounts, TLS 1.2 on the move account),
#           r1 (each app's size and copies, read-only)
# Undo s2: az storage account blob-service-properties update -g <rg> -n <account> --enable-delete-retention false --enable-container-delete-retention false
#          az storage account update -g <rg> -n stcravesmigcae6fb --min-tls-version TLS1_0
RG=rg-craves-prod
LIVE="stcravesmediacae6fb stcravesdocscae6fb"; MIG=stcravesmigcae6fb
rgof(){ az storage account list --query "[?name=='$1'].resourceGroup | [0]" -o tsv; }

s1(){ for a in $LIVE $MIG; do g=$(rgof $a)
    echo "$a | rg=$g | $(az storage account show -g $g -n $a --query "[kind,minimumTlsVersion,isHnsEnabled,allowBlobPublicAccess]" -o tsv | paste -sd' ') | soft delete: $(az storage account blob-service-properties show -g $g -n $a --query "[deleteRetentionPolicy.enabled,deleteRetentionPolicy.days,containerDeleteRetentionPolicy.enabled,containerDeleteRetentionPolicy.days,isVersioningEnabled]" -o tsv | paste -sd' ')"; done; }

# The move account is left without soft delete on purpose: files with passwords deleted from it must be gone at once.
s2(){ for a in $LIVE; do g=$(rgof $a)
    az storage account blob-service-properties update -g $g -n $a --enable-delete-retention true --delete-retention-days 7 --enable-container-delete-retention true --container-delete-retention-days 7 -o none 2>&1 | grep -v -i "warning\|^$" | tail -2 | cut -c1-190
  done
  az storage account update -g $(rgof $MIG) -n $MIG --min-tls-version TLS1_2 -o none 2>&1 | grep -v -i "warning\|^$" | tail -2 | cut -c1-190
  s1; }

r1(){ az containerapp list -g $RG --query "[].[name,properties.workloadProfileName,properties.template.containers[0].resources.cpu,properties.template.containers[0].resources.memory,properties.template.scale.minReplicas,properties.template.scale.maxReplicas]" -o tsv | sort | column -t
  az containerapp list -g $RG --query "[?properties.workloadProfileName=='d4'].properties.template.containers[0].resources.[cpu,memory]" -o tsv | awk '{c+=$1; gsub("Gi","",$2); m+=$2} END {print "d4 apps reserve: cpu=" c " of 4, memory=" m "Gi of 16"}'; }

"$@"

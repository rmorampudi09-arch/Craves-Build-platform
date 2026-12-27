#!/usr/bin/env bash
# Read-only: the sign-in email on one account and its recent desk password codes.   bash look.sh <10-digit mobile>
set -euo pipefail
P=${1:?mobile}; case "$P" in *[!0-9]*) echo "digits only"; exit 2;; esac
G=rg-craves-prod; S=pg-craves-prod
az account set -s cae6fb0e-2208-4485-abb7-df794a122536
IP=$(curl -fsS https://api.ipify.org); R=tmp-look-$(date +%H%M%S)
trap 'az postgres flexible-server firewall-rule delete -g $G --server-name $S --name $R --yes -o none || echo "WARNING: remove firewall rule $R by hand"; echo "RULES NOW: $(az postgres flexible-server firewall-rule list -g $G --server-name $S --query [].name -o tsv | tr "\n" " ")"' EXIT
az postgres flexible-server firewall-rule create -g $G --server-name $S --name $R --start-ip-address $IP --end-ip-address $IP -o none
export PGHOST=$S.postgres.database.azure.com PGUSER=cravesadmin PGSSLMODE=require PGCONNECT_TIMEOUT=15 PGOPTIONS='-c default_transaction_read_only=on'
PGPASSWORD="$(az keyvault secret show --vault-name kv-craves-cae6fb -n pg-admin-password --query value -o tsv)"; export PGPASSWORD
for i in $(seq 1 18); do psql -d craves_auth_db -Atqc 'select 1' >/dev/null 2>&1 && break; [ $i = 18 ] && { echo "Database not reachable"; exit 1; }; sleep 10; done
psql -v ON_ERROR_STOP=1 -Atq -F ' | ' -d craves_auth_db <<SQL
SELECT 'ACCOUNT', status, 'email:'||coalesce(email,'(none)'), 'verified:'||email_verified,
       (SELECT string_agg(role_code, ',') FROM auth_identity_role r WHERE r.identity_id = i.id AND role_code IN ('FSSAI_ADMIN','PLATFORM_ADMIN'))
  FROM auth_identity i WHERE right(phone_number, 10) = '$P';
SELECT 'CODE', o.purpose, to_char(o.created_at,'HH24:MI:SS')||' UTC', 'to ..'||right(o.phone_number,4), 'attempts:'||o.attempts, 'used:'||(o.consumed_at IS NOT NULL), 'actor:'||(o.actor_identity_id IS NOT NULL)
  FROM auth_action_otp o WHERE o.created_at > now() - interval '3 hours' ORDER BY o.created_at;
SELECT 'NOW', to_char(now(),'HH24:MI:SS')||' UTC';
SQL

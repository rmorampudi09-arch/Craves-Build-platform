#!/usr/bin/env bash
# Give FSSAI_ADMIN to every ACTIVE account that already holds an admin role. Owner request, 27 Dec 2026.
#   bash grant.sh count   (changes nothing)      bash grant.sh apply
# Same rows the Admin access page writes (role row + auth_audit DESK_ACCESS_GRANTED), without signing anyone out. Re-running is a no-op.
set -euo pipefail
MODE=${1:-count}; case "$MODE" in count) END=ROLLBACK;; apply) END=COMMIT;; *) echo "use: count | apply"; exit 2;; esac
G=rg-craves-prod; S=pg-craves-prod
az account set -s cae6fb0e-2208-4485-abb7-df794a122536
IP=$(curl -fsS https://api.ipify.org); R=tmp-fssai-$(date +%H%M%S)
trap 'az postgres flexible-server firewall-rule delete -g $G --server-name $S --name $R --yes -o none || echo "WARNING: remove firewall rule $R by hand"; echo "RULES NOW: $(az postgres flexible-server firewall-rule list -g $G --server-name $S --query [].name -o tsv | tr "\n" " ")"' EXIT
az postgres flexible-server firewall-rule create -g $G --server-name $S --name $R --start-ip-address $IP --end-ip-address $IP -o none
export PGHOST=$S.postgres.database.azure.com PGUSER=cravesadmin PGSSLMODE=require PGCONNECT_TIMEOUT=15
PGPASSWORD="$(az keyvault secret show --vault-name kv-craves-cae6fb -n pg-admin-password --query value -o tsv)"; export PGPASSWORD
for i in $(seq 1 18); do psql -d craves_auth_db -Atqc 'select 1' >/dev/null 2>&1 && break; [ $i = 18 ] && { echo "Database not reachable"; exit 1; }; sleep 10; done
psql -v ON_ERROR_STOP=1 -Atq -F ' | ' -d craves_auth_db <<SQL
BEGIN;
SET LOCAL lock_timeout='10s';
CREATE TEMP TABLE adm ON COMMIT DROP AS
  SELECT i.id, i.display_name, right(i.phone_number,4) AS last4, (i.email IS NOT NULL AND i.email_verified) AS email_ok,
         string_agg(r.role_code, ',' ORDER BY r.role_code) AS roles, bool_or(r.role_code='FSSAI_ADMIN') AS has
    FROM auth_identity i JOIN auth_identity_role r ON r.identity_id = i.id
   WHERE i.status = 'ACTIVE'
   GROUP BY i.id HAVING bool_or(r.role_code IN ('ADMIN','PLATFORM_ADMIN','SUPPORT_ADMIN','PAYMENTS_ADMIN','OPERATIONS_ADMIN','CHEF_ADMIN','COMPLIANCE_ADMIN','SUBSCRIPTION_ADMIN','NOTIFICATION_ADMIN','AUDIT_ADMIN'));
SELECT 'ADMIN', coalesce(nullif(display_name,''),'(no name)'), '..'||last4, 'email:'||email_ok, 'had:'||has, roles FROM adm ORDER BY 2;
WITH ins AS (INSERT INTO auth_identity_role (identity_id, role_code) SELECT id, 'FSSAI_ADMIN' FROM adm WHERE NOT has ON CONFLICT DO NOTHING RETURNING identity_id),
     aud AS (INSERT INTO auth_audit (id, identity_id, action, details, created_at)
             SELECT gen_random_uuid(), identity_id, 'DESK_ACCESS_GRANTED', 'Owner request 27 Dec 2026: FSSAI admin for every current admin (direct, grant.sh)', now() FROM ins RETURNING 1)
SELECT 'ADDED', (SELECT count(*) FROM ins), 'AUDIT', (SELECT count(*) FROM aud), 'ADMINS', (SELECT count(*) FROM adm);
$END;
SQL
echo "MODE $MODE ($END)"

#!/bin/sh
# gateway:v15 = v14 + the follow-up calls stop/resume rule (@opr55), placed right after @opr54,
# so every existing rule still wins. The build fails if Caddy does not accept the result.
set -e
F=/etc/caddy/Caddyfile
[ "$(grep -c 'handle @opr54 {' "$F")" = 1 ] || { echo "PATCH STOP: expected exactly one @opr54 handle"; exit 1; }
grep -q "opr55" "$F" && { echo "PATCH STOP: the rule is already there"; exit 1; }
cp "$F" /tmp/orig
awk -v R=/tmp/gw/routes.txt '
  /handle @opr54 \{/ && !seen { seen=1; ind=$0; sub(/handle.*/, "", ind) }
  { print }
  seen==1 && $0 == ind "}" { while ((getline line < R) > 0) print ind line; seen=2 }
' /tmp/orig > /tmp/new
[ "$(grep -c "@opr55 {" /tmp/new)" = 2 ] || { echo "PATCH STOP: rules were not inserted"; exit 1; }
echo "PATCH lines $(wc -l < /tmp/orig) -> $(wc -l < /tmp/new); new rules: $(grep -c "^[[:space:]]*@opr55 {" /tmp/new)"
cat /tmp/new > "$F"
caddy validate --config "$F" --adapter caddyfile >/tmp/validate.log 2>&1 || { tail -5 /tmp/validate.log | sed 's/^/PATCH INVALID /'; exit 1; }
echo "PATCH $(tail -1 /tmp/validate.log | cut -c1-80)"
rm -rf /tmp/orig /tmp/new /tmp/gw /tmp/validate.log

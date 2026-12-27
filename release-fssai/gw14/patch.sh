#!/bin/sh
# gateway:v14 = v13 + the desk star rule (@opr54), placed right after @opr53,
# so every existing rule still wins. The build fails if Caddy does not accept the result.
set -e
F=/etc/caddy/Caddyfile
[ "$(grep -c 'handle @opr53 {' "$F")" = 1 ] || { echo "PATCH STOP: expected exactly one @opr53 handle"; exit 1; }
grep -q "opr54" "$F" && { echo "PATCH STOP: the rule is already there"; exit 1; }
cp "$F" /tmp/orig
# Insert after the line that closes the @opr53 handle: the first closing brace with the handle's own indentation.
awk -v R=/tmp/gw/routes.txt '
  /handle @opr53 \{/ && !seen { seen=1; ind=$0; sub(/handle.*/, "", ind) }
  { print }
  seen==1 && $0 == ind "}" { while ((getline line < R) > 0) print ind line; seen=2 }
' /tmp/orig > /tmp/new
[ "$(grep -c "@opr54 {" /tmp/new)" = 2 ] || { echo "PATCH STOP: rules were not inserted"; exit 1; }
echo "PATCH lines $(wc -l < /tmp/orig) -> $(wc -l < /tmp/new); new rules: $(grep -c "^[[:space:]]*@opr54 {" /tmp/new)"
cat /tmp/new > "$F"
caddy validate --config "$F" --adapter caddyfile >/tmp/validate.log 2>&1 || { tail -5 /tmp/validate.log | sed 's/^/PATCH INVALID /'; exit 1; }
echo "PATCH $(tail -1 /tmp/validate.log | cut -c1-80)"
rm -rf /tmp/orig /tmp/new /tmp/gw /tmp/validate.log

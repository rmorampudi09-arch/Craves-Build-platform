#!/bin/sh
# gateway:v13 = v12 + nine FSSAI desk / admin access rules, placed right after the last v12 rule (@opr44),
# so every existing rule still wins. The build fails if Caddy does not accept the result.
set -e
F=/etc/caddy/Caddyfile
[ "$(grep -c 'handle @opr44 {' "$F")" = 1 ] || { echo "PATCH STOP: expected exactly one @opr44 handle"; exit 1; }
grep -q 'fssai' "$F" && { echo "PATCH STOP: fssai rules are already there"; exit 1; }
cp "$F" /tmp/orig
# Insert after the line that closes the @opr44 handle: the first closing brace with the handle's own indentation.
awk -v R=/tmp/gw/routes.txt '
  /handle @opr44 \{/ && !seen { seen=1; ind=$0; sub(/handle.*/, "", ind) }
  { print }
  seen==1 && $0 == ind "}" { while ((getline line < R) > 0) print ind line; seen=2 }
' /tmp/orig > /tmp/new
[ "$(grep -c '@opr5[0-3] {' /tmp/new)" = 8 ] || { echo "PATCH STOP: rules were not inserted"; exit 1; }
echo "PATCH lines $(wc -l < /tmp/orig) -> $(wc -l < /tmp/new); new rules: $(grep -c '^[[:space:]]*@opr\(4[5-9]\|5[0-3]\) {' /tmp/new)"
cat /tmp/new > "$F"
caddy validate --config "$F" --adapter caddyfile >/tmp/validate.log 2>&1 || { tail -5 /tmp/validate.log | sed 's/^/PATCH INVALID /'; exit 1; }
echo "PATCH $(tail -1 /tmp/validate.log | cut -c1-80)"
rm -rf /tmp/orig /tmp/new /tmp/gw /tmp/validate.log

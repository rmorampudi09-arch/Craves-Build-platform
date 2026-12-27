FROM cravesacrcae6fb.azurecr.io/gateway:v12
USER root
RUN F=/etc/caddy/Caddyfile; echo "PEEK lines $(wc -l < $F)"; \
    n=$(grep -n 'chef.\{0,4\}role' $F | head -1 | cut -d: -f1); echo "PEEK AUTH at $n"; sed -n "$((n-3)),$((n+16))p" $F | cut -c1-150 | sed 's/^/PEEK /'; \
    m=$(grep -n 'evidence' $F | tail -1 | cut -d: -f1); echo "PEEK UC at $m"; sed -n "$((m-3)),$((m+16))p" $F | cut -c1-150 | sed 's/^/PEEK /'; \
    echo "PEEK names: $(grep -n '@opr44' $F | head -3 | tr '\n' ' ')"; grep -n 'max_size' $F | tail -3 | sed 's/^/PEEK size /'; grep -n 'import toh' $F | sed 's/.*import toh//' | sort | uniq -c | sed 's/^/PEEK toh /'

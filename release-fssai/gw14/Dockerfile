FROM cravesacrcae6fb.azurecr.io/gateway:v13
USER root
COPY routes.txt patch.sh /tmp/gw/
RUN sh /tmp/gw/patch.sh

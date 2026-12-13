FROM node:22.23.5-bookworm-slim AS node
FROM ubuntu:24.04

RUN apt-get update \
    && apt-get install -y --no-install-recommends poppler-utils util-linux libstdc++6 fonts-dejavu-core \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' poppler-utils)" ge 24.02.0-1ubuntu9.11 \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libpoppler134)" ge 24.02.0-1ubuntu9.11 \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -o 10001 -g 10001 -m 0750 /run/pdf-worker
COPY --from=node /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
COPY src/content/pdf-wire.ts ./pdf-wire.ts
COPY pdf-worker/worker.mjs pdf-worker/health.mjs ./
USER 10001:10001
CMD ["node", "--disable-warning=ExperimentalWarning", "worker.mjs"]

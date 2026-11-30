# syntax=docker/dockerfile:1
# Isolated LaTeX compiler: Tectonic + a pre-warmed TeX package cache.
# Holds no API keys; the web app reaches it over the private Compose network.

ARG NODE_VERSION=22
FROM node:${NODE_VERSION}-alpine

ARG TECTONIC_VERSION=0.17.0
ARG TARGETARCH
# Static (musl) builds: no system TeX or shared libraries required.
RUN set -eux; \
    case "${TARGETARCH:-amd64}" in \
      amd64) triple=x86_64-unknown-linux-musl ;; \
      arm64) triple=aarch64-unknown-linux-musl ;; \
      *) echo "unsupported arch ${TARGETARCH}"; exit 1 ;; \
    esac; \
    wget -qO /tmp/tectonic.tgz "https://github.com/tectonic-typesetting/tectonic/releases/download/tectonic%40${TECTONIC_VERSION}/tectonic-${TECTONIC_VERSION}-${triple}.tar.gz"; \
    tar -xzf /tmp/tectonic.tgz -C /usr/local/bin tectonic; \
    rm /tmp/tectonic.tgz; \
    tectonic --version

WORKDIR /app
ENV NODE_ENV=production \
    PORT=8080 \
    TECTONIC_BIN=/usr/local/bin/tectonic \
    XDG_CACHE_HOME=/home/node/.cache

USER node
COPY --chown=node:node warmup.tex /tmp/warmup/warmup.tex
# Warm every base font size (size10/11/12.clo) and amsart, not just the template's 11pt.
RUN set -eux; cd /tmp/warmup; \
    for opt in 10pt 11pt 12pt; do \
      sed "s/\[11pt\]{article}/[$opt]{article}/" warmup.tex > "w-$opt.tex"; \
      tectonic --untrusted --chatter minimal "w-$opt.tex"; \
    done; \
    sed "s/\[11pt\]{article}/{amsart}/; /newtheorem/d; /begin{theorem}/d" warmup.tex > w-amsart.tex; \
    tectonic --untrusted --chatter minimal w-amsart.tex; \
    cd / && rm -rf /tmp/warmup

COPY --chown=node:node src ./src

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/health >/dev/null || exit 1
CMD ["node", "src/server.mjs"]

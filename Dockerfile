ARG NODE_IMAGE=node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
FROM ${NODE_IMAGE} AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY rsbuild.config.ts tsconfig.json ./
COPY src ./src
COPY public ./public
COPY scripts/collect-npm-notices.mjs ./scripts/
RUN pnpm build && pnpm exec tsc --noEmit false --outDir server \
    && node scripts/collect-npm-notices.mjs frontend /notices/frontend

FROM ${NODE_IMAGE} AS core
WORKDIR /app
RUN --mount=type=tmpfs,target=/tmp --mount=type=tmpfs,target=/var/lib/apt/lists --mount=type=tmpfs,target=/var/cache/apt/archives apt-get update && apt-get install -y --no-install-recommends sane-utils imagemagick tesseract-ocr tesseract-ocr-eng poppler-utils \
    && ln -s /usr/bin/convert /usr/local/bin/magick \
    && rm -rf /var/lib/apt/lists/*
ARG SCANSERVTS_OCR_LANGUAGES=""
RUN --mount=type=tmpfs,target=/tmp --mount=type=tmpfs,target=/var/lib/apt/lists --mount=type=tmpfs,target=/var/cache/apt/archives set -f; \
    set --; \
    for language in ${SCANSERVTS_OCR_LANGUAGES}; do \
        case "$language" in \
            ""|*[!a-z0-9-]*) echo "Invalid Tesseract language code: $language" >&2; exit 1 ;; \
        esac; \
        set -- "$@" "tesseract-ocr-$language"; \
    done; \
    if [ "$#" -gt 0 ]; then \
        apt-get update && apt-get install -y --no-install-recommends "$@" \
        && rm -rf /var/lib/apt/lists/*; \
    fi
RUN corepack enable
COPY package.json pnpm-lock.yaml ./
COPY scripts/collect-npm-notices.mjs ./scripts/
RUN --mount=type=tmpfs,target=/root/.cache --mount=type=tmpfs,target=/root/.local/share/pnpm \
    pnpm install --prod --frozen-lockfile --package-import-method=copy \
    && node scripts/collect-npm-notices.mjs runtime /usr/share/doc/scanservts/runtime \
    && rm scripts/collect-npm-notices.mjs
COPY --from=build /app/dist ./dist
COPY --from=build /app/server ./server
RUN mkdir -p /app/data/jobs && chown -R node:node /app/data
COPY --chmod=755 docker/ /usr/local/lib/scanservts/
COPY LICENSE THIRD-PARTY.md /usr/share/doc/scanservts/
COPY legal/ /usr/share/doc/scanservts/legal/
COPY --from=build /notices/frontend /usr/share/doc/scanservts/frontend
RUN cp -r /usr/share/doc/scanservts /app/dist/static/notices
ARG SCANSERVTS_VERSION=dev
ARG SCANSERVTS_REVISION=unknown
ARG SCANSERVTS_SOURCE_URL=https://github.com/poessl/scanservts
LABEL org.opencontainers.image.title="scanservts" \
      org.opencontainers.image.description="Scan, edit, and export documents from a browser using SANE or a demo scanner." \
      org.opencontainers.image.authors="J. Poessl <j@poessl.dev>" \
      org.opencontainers.image.licenses="GPL-3.0-only" \
      org.opencontainers.image.source="https://github.com/poessl/scanservts" \
      org.opencontainers.image.version="${SCANSERVTS_VERSION}" \
      org.opencontainers.image.revision="${SCANSERVTS_REVISION}" \
      dev.poessl.scanservts.corresponding-source="${SCANSERVTS_SOURCE_URL}"
RUN printf 'Version: %s\nRevision: %s\nCorresponding source: %s\n' \
    "$SCANSERVTS_VERSION" "$SCANSERVTS_REVISION" "$SCANSERVTS_SOURCE_URL" \
    > /usr/share/doc/scanservts/RELEASE.txt
ENV SCANSERVTS_SCANNER=sane
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=2m \
    CMD ["node", "/usr/local/lib/scanservts/healthcheck.mjs"]
ENTRYPOINT ["/usr/local/lib/scanservts/entrypoint.sh"]
CMD ["node", "server/src/server.js"]

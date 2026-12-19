FROM node:26.14.0-alpine@sha256:454d0b047f8c94058fee4e5c4c05c6ff84eb61989321c334cbb6f343f295a9eb
WORKDIR /srv
COPY package.json package-lock.json ./
RUN npm ci --maxsockets=3 --omit=dev --ignore-scripts --no-fund --no-audit && rm -rf /root/.npm
COPY api/health.js api/
COPY provenance/pins.mjs provenance/
COPY db/check-access.mjs db/
COPY src/ src/
COPY distribution/runtime.mjs distribution/
USER node
CMD ["node","--conditions=react-server","distribution/runtime.mjs"]

FROM node:24-bookworm-slim AS base
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates fontconfig openssl && rm -rf /var/lib/apt/lists/*

FROM base AS build
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build:railway && npm prune --omit=dev --ignore-scripts --no-audit --no-fund && node_modules/ffmpeg-static/ffmpeg -version

FROM base
ENV NODE_ENV=production ADPILOT_RAILWAY=1
COPY --from=build /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/.next ./.next
COPY package.json next.config.ts ./
COPY scripts/ ./scripts/
COPY migrations/ ./migrations/
COPY public/ ./public/
COPY assets/fonts/ ./assets/fonts/
COPY src/lib/db-connection.mjs ./src/lib/
USER node
CMD ["sh", "scripts/railway.sh", "serve"]

FROM node:24-bookworm-slim AS base
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
FROM base AS build
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY prisma ./prisma
COPY tsconfig*.json ./
COPY src ./src
RUN npx --no-install prisma generate && npm run build && npm prune --omit=dev --offline --ignore-scripts --no-audit

FROM base AS api
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/dist ./dist
USER node
CMD ["node", "dist/main.js"]

FROM node:24-bookworm-slim AS console
WORKDIR /app
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/index.html ./
COPY frontend/src ./src
ENV VITE_API_URL=/api/v1
RUN npm run build

FROM caddy:2-alpine AS web
COPY --from=console /app/dist /srv
COPY deploy/Caddyfile /etc/caddy/Caddyfile

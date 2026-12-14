# syntax=docker/dockerfile:1.7
FROM node:22-alpine AS development

ENV HOME=/tmp/project-home
ENV NODE_ENV=development

WORKDIR /app

RUN corepack enable

USER 65532:65532
CMD ["sh", "-c", "pnpm install --ignore-scripts --store-dir /tmp/pnpm-store && exec pnpm run dev"]

FROM node:22-alpine AS build

WORKDIR /app

COPY . /source

RUN set -eu; \
  if [ -f /source/app-1/package.json ]; then \
    cp -a /source/app-1/. /app/; \
  else \
    cp -a /source/. /app/; \
  fi; \
  rm -rf /source /app/node_modules /app/dist; \
  rm -f /app/.env /app/.env.* /app/AMAZI_ENV_GENERATED.env; \
  corepack enable; \
  pnpm install --frozen-lockfile


ARG AMAZI_BUILD_REVISION=local

RUN --mount=type=secret,id=application_environment,required=false \
  set -eu; \
  cp backend-proxy-target .backend-proxy-target; \
  if [ -f /run/secrets/application_environment ]; then \
    cp /run/secrets/application_environment .env.production.local; \
  fi; \
  if [ -f .env.production.local ]; then \
    backend_target="$(sed -n 's/^BACKEND_PROXY_TARGET=//p' .env.production.local | head -n 1)"; \
    backend_target="${backend_target#\"}"; \
    backend_target="${backend_target%\"}"; \
    if [ -n "$backend_target" ]; then \
      printf '%s' "$backend_target" > .backend-proxy-target; \
    fi; \
  fi; \
  test -n "$AMAZI_BUILD_REVISION"; \
  rm -rf dist; \
  pnpm run build; \
  rm -f .env.production.local

FROM node:22-alpine AS production

ENV NODE_ENV=production
ENV PORT=10000

WORKDIR /app

COPY --from=build --chown=65532:65532 /app/dist ./dist
COPY --from=build --chown=65532:65532 /app/.backend-proxy-target ./backend-proxy-target
COPY --from=build --chown=65532:65532 /app/production-server.mjs ./server.mjs

EXPOSE 10000/tcp

USER 65532:65532

CMD ["node", "server.mjs"]

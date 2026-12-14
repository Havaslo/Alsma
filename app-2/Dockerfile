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
  if [ -f /source/app-2/package.json ]; then \
    cp -a /source/app-2/. /app/; \
  else \
    cp -a /source/. /app/; \
  fi; \
  rm -rf /source /app/node_modules /app/dist; \
  rm -f /app/.env /app/.env.* /app/AMAZI_ENV_GENERATED.env; \
  corepack enable; \
  pnpm install --frozen-lockfile


ARG AMAZI_BUILD_REVISION=local

RUN set -eu; \
  test -n "$AMAZI_BUILD_REVISION"; \
  rm -rf dist src/generated/prisma; \
  pnpm exec prisma generate; \
  pnpm run build; \
  pnpm prune --prod --ignore-scripts

FROM node:22-alpine AS production

ENV COREPACK_HOME=/opt/corepack
ENV NODE_ENV=production
ENV PORT=10001
ENV NODE_EXTRA_CA_CERTS=/app/certificates/russian-trusted-root-ca.pem

WORKDIR /app

RUN mkdir -p "$COREPACK_HOME" \
  && corepack enable \
  && corepack prepare pnpm@11.7.0 --activate \
  && chmod -R a=rX "$COREPACK_HOME"

COPY --from=build --chown=65532:65532 /app /app

EXPOSE 10001/tcp

USER 65532:65532

CMD ["pnpm", "start"]

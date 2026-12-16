# ── Сборка: pnpm-монорепа → сервер (tsc) и клиент (vite) ─────────────────────
FROM node:24-slim AS build
WORKDIR /app

# pnpm той же версии, что в поле packageManager (package.json): pnpm 12 иначе
# пытается сам перекачать точную версию из реестра. Самопереключение выключено.
ENV npm_config_manage_package_manager_versions=false
RUN npm install -g pnpm@12.23.0

# Сначала только манифесты: слой зависимостей переживает правки исходников.
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json tsconfig.base.json ./
COPY packages/femida/package.json packages/femida/package.json
COPY apps/server/package.json apps/server/package.json
COPY apps/web/package.json apps/web/package.json
RUN pnpm install --frozen-lockfile

# Исходники и сборка: сначала пакет движка (сервер импортирует его контракт
# из dist), затем сервер (tsc) и клиент (vite).
COPY packages/femida packages/femida
COPY apps/server apps/server
COPY apps/web apps/web
RUN pnpm --filter @pythia/femida build \
  && pnpm --filter @pythia/server build \
  && pnpm --filter @pythia/web build

# В рабочую стадию уедут только продовые зависимости. better-sqlite3 везёт
# готовый бинарник прямо в пакете (prebuilds/, N-API) — компиляция не нужна.
RUN pnpm prune --prod

# ── Рабочая стадия Node: один образ на все восемь сервисов; роль выбирает команда ──
FROM node:24-slim AS runtime
ENV NODE_ENV=production \
    PYTHIA_DB_PATH=/data/pythia.db \
    PYTHIA_BACKUP_DIR=/backups
WORKDIR /app

# Точки монтирования: база и резервные копии. Владелец — пользователь node (не root).
RUN mkdir -p /data /backups && chown -R node:node /data /backups

COPY --from=build --chown=node:node /app/node_modules /app/node_modules
COPY --from=build --chown=node:node /app/packages/femida/package.json /app/packages/femida/package.json
COPY --from=build --chown=node:node /app/packages/femida/dist /app/packages/femida/dist
COPY --from=build --chown=node:node /app/apps/server/node_modules /app/apps/server/node_modules
COPY --from=build --chown=node:node /app/apps/server/dist /app/apps/server/dist
COPY --from=build --chown=node:node /app/apps/server/package.json /app/apps/server/package.json
COPY --chown=node:node scripts/backup-db.mjs /app/scripts/backup-db.mjs

USER node
WORKDIR /app/apps/server
CMD ["node", "dist/entries/core.js"]

# ── Статика клиента: nginx раздаёт apps/web/dist и проксирует шлюзовые маршруты ──
FROM nginx:alpine AS web
COPY deploy/nginx.conf /etc/nginx/nginx.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
USER 101
EXPOSE 8080

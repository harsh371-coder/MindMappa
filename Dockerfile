# Multi-stage non-root image for Academic Intelligence (API + SPA + Worker)
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json* tsconfig.base.json tsconfig.json ./
COPY packages/domain/package.json packages/domain/
COPY packages/contracts/package.json packages/contracts/
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
RUN if [ -f package-lock.json ]; then npm ci; else npm install --no-audit --no-fund; fi

FROM deps AS build
COPY packages ./packages
COPY apps ./apps
COPY db ./db
COPY prompts ./prompts
COPY fixtures ./fixtures
RUN npm run build

# Separate test target with devDependencies, sources, tests, and Vitest config (keeps runtime image slim!)
FROM build AS test
COPY tests ./tests
COPY vitest.config.ts playwright.config.ts ./
ENV NODE_ENV=test
CMD ["npm", "run", "test:unit"]

# Production-only dependencies stage (excludes devDependencies such as vitest, tinypool, playwright, typescript)
FROM node:22-bookworm-slim AS prod-deps
WORKDIR /app
COPY package.json package-lock.json* ./
COPY packages/domain/package.json packages/domain/
COPY packages/contracts/package.json packages/contracts/
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
RUN if [ -f package-lock.json ]; then npm ci --omit=dev --workspace=@ai/domain --workspace=@ai/contracts --workspace=@ai/api --workspace=@ai/worker --include-workspace-root=false; else npm install --omit=dev --no-audit --no-fund; fi

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app

# Create non-root user
RUN groupadd -r appgroup && useradd -r -g appgroup -d /app -s /sbin/nologin appuser

COPY --chown=appuser:appgroup --from=build /app/package.json ./
COPY --chown=appuser:appgroup --from=prod-deps /app/node_modules ./node_modules
COPY --chown=appuser:appgroup --from=build /app/packages/domain/package.json ./packages/domain/
COPY --chown=appuser:appgroup --from=build /app/packages/domain/dist ./packages/domain/dist
COPY --chown=appuser:appgroup --from=build /app/packages/contracts/package.json ./packages/contracts/
COPY --chown=appuser:appgroup --from=build /app/packages/contracts/dist ./packages/contracts/dist
COPY --chown=appuser:appgroup --from=build /app/apps/api/package.json ./apps/api/
COPY --chown=appuser:appgroup --from=build /app/apps/api/dist ./apps/api/dist
COPY --chown=appuser:appgroup --from=build /app/apps/worker/package.json ./apps/worker/
COPY --chown=appuser:appgroup --from=build /app/apps/worker/dist ./apps/worker/dist
COPY --chown=appuser:appgroup --from=build /app/apps/web/dist ./apps/web/dist
COPY --chown=appuser:appgroup --from=build /app/db ./db
COPY --chown=appuser:appgroup --from=build /app/prompts ./prompts
COPY --chown=appuser:appgroup --from=build /app/fixtures ./fixtures

RUN mkdir -p /app/uploads && chown appuser:appgroup /app /app/uploads
USER appuser

EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health/live').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "apps/api/dist/server.js"]

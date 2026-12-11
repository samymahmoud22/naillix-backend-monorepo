# Stage 1: Build NestJS API
FROM node:22-alpine AS builder

WORKDIR /workspace

COPY package.json package-lock.json ./
COPY apps/api/package.json ./apps/api/package.json

RUN npm ci

COPY apps/api ./apps/api

RUN npm run prisma:generate && npm run build --workspace=@naillix/api && \
    npm prune --omit=dev

# Stage 2: Minimal non-root runtime
FROM node:22-alpine AS runner

ENV NODE_ENV=production
WORKDIR /app

RUN addgroup -S naillix && adduser -S naillix -G naillix

COPY --from=builder /workspace/node_modules ./node_modules
COPY --from=builder /workspace/apps/api/dist ./dist
COPY --from=builder /workspace/apps/api/package.json ./package.json

USER naillix

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/v1/health/live > /dev/null || exit 1

CMD ["node", "dist/main.js"]

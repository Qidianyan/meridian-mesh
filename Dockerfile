# Multi-stage production container for Meridian Mesh (Open Agentic Web MVP Profile 0.3)
FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json vite.config.ts index.html ./
COPY public ./public
COPY src ./src
COPY scripts/build-runtime-bundle.mjs ./scripts/build-runtime-bundle.mjs

RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8080

COPY --from=builder /app/dist ./dist
COPY scripts/container-server.mjs ./scripts/container-server.mjs
COPY package.json LICENSE README.md ./

RUN addgroup -S meridian && adduser -S meridian -G meridian \
  && chown -R meridian:meridian /app
USER meridian

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 8080) + '/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "scripts/container-server.mjs"]

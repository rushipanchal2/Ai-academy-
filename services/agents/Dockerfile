# Build from repo root: docker build -f services/agents/Dockerfile .
FROM node:22-alpine AS build
RUN corepack enable
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --filter @academy/agents... \
 && pnpm --filter @academy/agents... build \
 && pnpm deploy --filter @academy/agents --prod --legacy /out

FROM node:22-alpine
ENV NODE_ENV=production HOST=0.0.0.0
WORKDIR /app
COPY --from=build /out .
USER node
EXPOSE 8083
HEALTHCHECK CMD wget -qO- http://127.0.0.1:8083/health || exit 1
CMD ["node", "dist/index.js"]

# Build from repo root: docker build -f services/llm-hub/Dockerfile .
FROM node:22-alpine AS build
RUN corepack enable
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --filter @academy/llm-hub... \
 && pnpm --filter @academy/llm-hub... build \
 && pnpm deploy --filter @academy/llm-hub --prod --legacy /out

FROM node:22-alpine
ENV NODE_ENV=production HOST=0.0.0.0
WORKDIR /app
COPY --from=build /out .
USER node
EXPOSE 4000
HEALTHCHECK CMD wget -qO- http://127.0.0.1:4000/health || exit 1
CMD ["node", "dist/index.js"]

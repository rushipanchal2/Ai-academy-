# Build from repo root: docker build -f services/exams/Dockerfile .
FROM node:22-alpine AS build
RUN corepack enable
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --filter @academy/exams... \
 && pnpm --filter @academy/exams... build \
 && pnpm deploy --filter @academy/exams --prod --legacy /out

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out .
USER node
EXPOSE 8084
HEALTHCHECK CMD wget -qO- http://127.0.0.1:8084/health || exit 1
CMD ["node", "dist/index.js"]

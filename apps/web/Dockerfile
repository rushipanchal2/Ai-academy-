# Build from repo root: docker build -f apps/web/Dockerfile --build-arg NEXT_PUBLIC_SUPABASE_URL=... .
FROM node:22-alpine AS build
RUN corepack enable
WORKDIR /repo
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
ARG NEXT_PUBLIC_SITE_URL
# Commit SHA, inlined by next.config `env`: /api/health and error reports name the exact build.
ARG APP_RELEASE
COPY . .
RUN pnpm install --frozen-lockfile --filter @academy/web... && pnpm --filter @academy/web... build

FROM node:22-alpine
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build /repo/apps/web/.next/standalone ./
COPY --from=build /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /repo/apps/web/public ./apps/web/public
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]

# Game server image for Cloudflare Containers (built by `wrangler deploy`).
# Only shared/ and server/ go in. The client is served by the Worker's assets.

FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci --workspace @wordfactory/shared --workspace @wordfactory/server --include-workspace-root
COPY shared shared
COPY server server
RUN npm run build -w @wordfactory/shared && npm run build -w @wordfactory/server

FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    PORT=8080 \
    HOST=0.0.0.0
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci --omit=dev --workspace @wordfactory/shared --workspace @wordfactory/server \
    && npm cache clean --force
COPY --from=build /app/shared/dist shared/dist
COPY --from=build /app/server/dist server/dist
USER node
EXPOSE 8080
CMD ["node", "server/dist/index.js"]

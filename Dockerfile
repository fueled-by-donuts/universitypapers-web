# The site: the Astro build in ./dist plus the Node server in ./server. Pure JS and wasm, no native
# modules, so every stage but the last runs on the build machine's own architecture.
FROM --platform=$BUILDPLATFORM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build
RUN mkdir /prod && cp package.json package-lock.json /prod/ && cd /prod && npm ci --omit=dev

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=3000 DIST=/app/dist CACHE_DIR=/data/cache
COPY --from=build /prod/node_modules node_modules
COPY package.json ./
COPY server server
COPY og og
COPY src/papers/mapdata.ts src/papers/layout.ts src/papers/
COPY --from=build /app/dist dist
USER node
EXPOSE 3000
CMD ["node", "server/main.ts"]

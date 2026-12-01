# Keep the release scanner's upstream package metadata tied to this base digest.
FROM node:24-alpine3.24@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5 AS node-base
WORKDIR /app
RUN apk upgrade --no-cache && apk add --no-cache ca-certificates openssl

FROM debian:bookworm-slim AS fonts
RUN apt-get update \
    && apt-get install -y --no-install-recommends fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*

FROM node-base AS migrate

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY prisma.config.ts tsconfig.json ./
COPY prisma ./prisma
COPY src ./src
RUN npm run build

CMD ["npm", "run", "db:migrate"]

FROM migrate AS integration-test
RUN apk add --no-cache poppler-utils
COPY --from=fonts /usr/share/fonts/truetype/dejavu/DejaVuSans.ttf /usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf /usr/share/fonts/truetype/dejavu/

FROM migrate AS production-dependencies
RUN npm prune --omit=dev --no-audit --no-fund

FROM node-base AS runtime
ENV NODE_ENV=production

COPY --from=fonts /usr/share/fonts/truetype/dejavu/DejaVuSans.ttf /usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf /usr/share/fonts/truetype/dejavu/

COPY --from=production-dependencies /app/node_modules ./node_modules
COPY --from=migrate /app/package.json ./package.json
COPY --from=migrate /app/dist ./dist

USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]

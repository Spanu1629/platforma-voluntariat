FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY frontend/package.json frontend/package-lock.json ./frontend/
WORKDIR /app/frontend
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
COPY docs/design/mocks/carousel.css /app/docs/design/mocks/
COPY docs/design/mocks/DS-003-assets/community-hero.webp /app/docs/design/mocks/DS-003-assets/
COPY docs/design/mocks/DS-004-assets/*.woff2 /app/docs/design/mocks/DS-004-assets/
COPY docs/design/mocks/review/frontend/icons.svg docs/design/mocks/review/frontend/review.css /app/docs/design/mocks/review/frontend/
RUN npm run build

FROM caddy:2.11-alpine
RUN apk upgrade --no-cache
COPY --from=build /app/frontend/dist/ /srv/

# syntax=docker/dockerfile:1

FROM node:24-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# Full source + dev dependencies: used by the gates (lint, typecheck, tests).
FROM deps AS dev
ENV TZ=America/Sao_Paulo
COPY . .

FROM dev AS build
RUN npm run build

FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production TZ=America/Sao_Paulo
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY --from=build /app/dist ./dist
COPY src/views ./src/views
COPY docker/entrypoint.sh ./docker/entrypoint.sh
EXPOSE 3000
CMD ["./docker/entrypoint.sh"]

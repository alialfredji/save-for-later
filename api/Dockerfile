FROM node:22.19.0-alpine AS build
WORKDIR /app
COPY api/package*.json ./
RUN npm ci
COPY api/tsconfig.json api/eslint.config.js ./
COPY api/src ./src
COPY api/scripts ./scripts
RUN npm run build && npm prune --omit=dev

FROM node:22.19.0-alpine
ENV NODE_ENV=production
WORKDIR /app
RUN addgroup -S app && adduser -S -G app app
COPY --from=build --chown=app:app /app/node_modules ./node_modules
COPY --from=build --chown=app:app /app/dist ./dist
COPY --chown=app:app mobile/lib ./mobile/lib
COPY --chown=app:app api/migrations ./migrations
COPY --chown=app:app api/package.json ./package.json
USER app
EXPOSE 3000
CMD ["sh", "-c", "node dist/scripts/migrate.js && exec node dist/src/server.js"]

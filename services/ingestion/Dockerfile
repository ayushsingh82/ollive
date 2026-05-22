# Build context is the repo root (see docker-compose.yml).
FROM node:22-alpine
RUN npm install -g pnpm@9

WORKDIR /app

# Install only this service's deps using the workspace manifests.
COPY pnpm-workspace.yaml package.json ./
COPY services/ingestion/package.json services/ingestion/
RUN pnpm install --filter @llm/ingestion...

# App source (run directly with tsx — no build step needed).
COPY services/ingestion services/ingestion

WORKDIR /app/services/ingestion
EXPOSE 8081
CMD ["pnpm", "start"]

# Build context is the repo root (see docker-compose.yml).
FROM node:22-alpine
RUN npm install -g pnpm@9

WORKDIR /app
COPY pnpm-workspace.yaml package.json ./
COPY services/consumer/package.json services/consumer/
RUN pnpm install --filter @llm/consumer...

COPY services/consumer services/consumer

WORKDIR /app/services/consumer
EXPOSE 8082
CMD ["pnpm", "start"]

# Build context is the repo root (see docker-compose.yml).
FROM node:22-alpine
RUN npm install -g pnpm@9

WORKDIR /app

# Install chatbot-api + its workspace dependency (@llm/sdk).
COPY pnpm-workspace.yaml package.json ./
COPY packages/llm-sdk/package.json packages/llm-sdk/
COPY services/chatbot-api/package.json services/chatbot-api/
RUN pnpm install --filter @llm/chatbot-api...

# Source (the SDK is consumed directly as TypeScript via tsx).
COPY packages/llm-sdk packages/llm-sdk
COPY services/chatbot-api services/chatbot-api

WORKDIR /app/services/chatbot-api
EXPOSE 8080
CMD ["pnpm", "start"]

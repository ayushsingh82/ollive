# Build context is the repo root (see docker-compose.yml).
FROM node:22-alpine AS build
RUN npm install -g pnpm@9
WORKDIR /app
COPY pnpm-workspace.yaml package.json ./
COPY web/package.json web/
RUN pnpm install --filter @llm/web...
COPY web web
WORKDIR /app/web
RUN pnpm build

FROM nginx:alpine
COPY web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/web/dist /usr/share/nginx/html
EXPOSE 80

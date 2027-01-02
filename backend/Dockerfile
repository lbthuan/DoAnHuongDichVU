# Dùng bản Debian slim (tránh lỗi entrypoint alpine trên Docker Desktop này)
FROM node:20-bookworm-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY . .

ENV HOST=0.0.0.0
ENV SERVICE_HOST=0.0.0.0

EXPOSE 5000

CMD ["node", "gateway/server.mjs"]


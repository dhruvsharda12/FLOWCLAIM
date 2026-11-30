FROM node:24-bookworm-slim AS api
WORKDIR /app
COPY packages ./packages
COPY backend2/package*.json ./backend2/
RUN npm --prefix backend2 ci --omit=dev
COPY backend2/src ./backend2/src
USER node
WORKDIR /app/backend2
CMD ["node", "src/server.js"]

FROM node:24-bookworm-slim AS worker
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 tesseract-ocr tesseract-ocr-eng poppler-utils fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY packages ./packages
COPY worker/package*.json ./worker/
RUN npm --prefix worker ci --omit=dev
COPY worker/src ./worker/src
COPY worker/ocr ./worker/ocr
USER node
WORKDIR /app/worker
ENV OCR_PYTHON=python3
CMD ["node", "src/worker.js"]

FROM node:24-bookworm-slim AS frontend
WORKDIR /app
COPY frontend/package*.json ./
RUN npm ci
COPY frontend ./
RUN npm run build

FROM nginx:alpine AS web
COPY infrastructure/docker/site.nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=frontend /app/dist /usr/share/nginx/html

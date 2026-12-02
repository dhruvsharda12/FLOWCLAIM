FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 tesseract-ocr tesseract-ocr-eng poppler-utils fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY packages ./packages
COPY worker/package*.json ./worker/
RUN npm --prefix worker ci --omit=dev
COPY worker/src ./worker/src
COPY worker/ocr ./worker/ocr
ENV NODE_ENV=production OCR_PYTHON=python3
USER node
WORKDIR /app/worker
CMD ["node", "src/worker.js"]

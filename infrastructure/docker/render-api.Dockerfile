FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends python3 tesseract-ocr tesseract-ocr-eng poppler-utils fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY packages ./packages
COPY backend2/package*.json ./backend2/
COPY worker/package*.json ./worker/
RUN npm --prefix backend2 ci --omit=dev && npm --prefix worker ci --omit=dev
COPY package.json ./
COPY backend2/src ./backend2/src
COPY backend2/tests/unit ./backend2/tests/unit
COPY worker/src ./worker/src
COPY worker/ocr ./worker/ocr
COPY worker/tests ./worker/tests
ENV NODE_ENV=production FLOWCLAIM_EMBED_WORKER=1 FLOWCLAIM_DEPLOY_CHECKS=1 OCR_PYTHON=python3 WORKER_CONCURRENCY=1
USER node
RUN npm test && npm --prefix backend2 test && cd worker/ocr && python3 -m unittest test_receipt && python3 -I receipt.py --check tesseract pdftoppm
WORKDIR /app/backend2
EXPOSE 10000
CMD ["node", "src/server.js"]

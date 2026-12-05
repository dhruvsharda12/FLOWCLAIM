FROM mongo:7.0 AS mongodb
FROM node:24-bookworm-slim
COPY --from=mongodb /usr/bin/mongod /usr/local/bin/mongod
RUN apt-get update && apt-get install -y --no-install-recommends postgresql redis-server python3 tesseract-ocr tesseract-ocr-eng poppler-utils fonts-dejavu-core libcurl4 libssl3 libsnappy1v5 liblzma5 libzstd1 libsasl2-2 libgssapi-krb5-2 libldap-2.5-0 libpcre2-8-0 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY packages ./packages
COPY backend2/package*.json ./backend2/
COPY worker/package*.json ./worker/
RUN npm --prefix backend2 ci --omit=dev && npm --prefix worker ci --omit=dev
COPY package.json ./
COPY backend2/src ./backend2/src
COPY backend2/tests ./backend2/tests
COPY worker/src ./worker/src
COPY worker/ocr ./worker/ocr
COPY worker/tests ./worker/tests
COPY infrastructure/docker/run-isolated-qa.sh /tmp/run-isolated-qa.sh
RUN sh /tmp/run-isolated-qa.sh
USER node
CMD ["node","-e","require('http').createServer((q,s)=>{s.writeHead(503);s.end('Isolated QA only; no public execution endpoint')}).listen(process.env.PORT||10000,'0.0.0.0')"]

FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl unzip util-linux file libicu72 libgcc-s1 libstdc++6 libgomp1 libsqlite3-0 libunwind8 libssl3 zlib1g \
    && rm -rf /var/lib/apt/lists/*
RUN mkdir -p /opt/flowclaim-premise && curl --fail --location --retry 3 --max-time 180 \
    'https://github.com/SubThought/Premise/releases/download/Premise_3.4/alpha/linux/premise_3.4_linux-x64.zip' -o /tmp/premise.zip \
    && echo '497b841bdbd049e94505be451c8cb3d56b07c0904d7a03a31b578f53a1f7c0a4  /tmp/premise.zip' | sha256sum -c - \
    && unzip -q /tmp/premise.zip -d /opt/flowclaim-premise \
    && rm /tmp/premise.zip \
    && find /opt/flowclaim-premise -type f -iname premise -print -quit > /opt/flowclaim-premise/runtime-path \
    && test -s /opt/flowclaim-premise/runtime-path \
    && chmod +x "$(cat /opt/flowclaim-premise/runtime-path)" \
    && find /opt/flowclaim-premise/Providers -type f -name "*.adapter" -exec chmod +x {} + \
    && find /opt/flowclaim-premise/Providers -type f -name "*.so*" -exec chmod +x {} + \
    && find /opt/flowclaim-premise/Providers -maxdepth 8 -type f -printf "%P\n" \
    && find /opt/flowclaim-premise/Providers -type f -name "*.adapter" -exec file {} + \
    && find /opt/flowclaim-premise/Providers -type f -name "*.adapter" -exec sh -c 'ldd "$1" || true' _ {} \; \
    && chown -R node:node /opt/flowclaim-premise
COPY infrastructure/docker/premise-LICENSE.md /opt/flowclaim-premise/LICENSE.md
WORKDIR /app
COPY packages ./packages
COPY backend2/package*.json ./backend2/
RUN npm --prefix backend2 ci --omit=dev
COPY backend2/src ./backend2/src
ENV NODE_ENV=production
COPY backend2/tests/unit/premise-model.test.js ./backend2/tests/unit/premise-model.test.js
USER node
WORKDIR /app/backend2
RUN TEST_PREMISE_NATIVE=1 node --test tests/unit/premise-model.test.js
EXPOSE 10000
CMD ["node", "src/server.js"]

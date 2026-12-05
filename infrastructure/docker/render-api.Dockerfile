FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl unzip util-linux file libicu72 libgcc-s1 libstdc++6 libgomp1 libsqlite3-0 libunwind8 libssl3 zlib1g python3 tesseract-ocr tesseract-ocr-eng poppler-utils fonts-dejavu-core \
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
# Providers are framework-dependent .NET assemblies; install their declared runtime.
RUN find /opt/flowclaim-premise/Providers -name '*.runtimeconfig.json' -exec cat {} \; \
    && find /opt/flowclaim-premise/Providers -name '*.adapter' -exec cat {} \; \
    && curl --fail --location --retry 3 https://packages.microsoft.com/config/debian/12/packages-microsoft-prod.deb -o /tmp/ms.deb \
    && dpkg -i /tmp/ms.deb && rm /tmp/ms.deb \
    && apt-get update \
    && runtime_packages="$(node -e 'const fs=require("fs"),p=require("path"); const root="/opt/flowclaim-premise/Providers"; const names=new Set();function walk(dir){for(const e of fs.readdirSync(dir,{withFileTypes:true})){let f=p.join(dir,e.name);if(e.isDirectory())walk(f);else if(f.endsWith(".runtimeconfig.json")){const o=JSON.parse(fs.readFileSync(f)).runtimeOptions;for(const fw of [o.framework,...(o.frameworks||[])].filter(Boolean)){if(!/^\d+\.\d+\.\d+$/.test(fw.version))throw Error("Unsupported runtime version");const v=fw.version.split(".").slice(0,2).join(".");if(fw.name==="Microsoft.NETCore.App")names.add("dotnet-runtime-"+v);else if(fw.name==="Microsoft.AspNetCore.App")names.add("aspnetcore-runtime-"+v);else throw Error("Unsupported framework "+fw.name)}}}}walk(root);if(!names.size)throw Error("No runtime framework");console.log([...names].join(" "))')" \
    && apt-get install -y --no-install-recommends $runtime_packages \
    && dotnet --list-runtimes \
    && find /usr/share/dotnet/host/fxr -name libhostfxr.so -printf "%h\n" > /etc/ld.so.conf.d/premise-dotnet.conf \
    && ldconfig \
    && ldconfig -p | grep libhostfxr \
    && rm -rf /var/lib/apt/lists/*
COPY infrastructure/docker/premise-LICENSE.md /opt/flowclaim-premise/LICENSE.md

RUN sed -i -e 's/win-x64/linux-x64/g' -e 's/^\([[:space:]]*:Logging[[:space:]]*\)yes[[:space:]]*$/\1no/' /opt/flowclaim-premise/Premise/cfg/Premise.daicho && mkdir -p /opt/flowclaim-premise/bundle && chown node:node /opt/flowclaim-premise/bundle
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
ENV NODE_ENV=production PREMISE_NATIVE_ENABLED=1 FLOWCLAIM_EMBED_WORKER=1 FLOWCLAIM_DEPLOY_CHECKS=1 OCR_PYTHON=python3 WORKER_CONCURRENCY=1
USER node
RUN npm test && TEST_PREMISE_NATIVE=1 npm --prefix backend2 test && cd worker/ocr && python3 -m unittest test_receipt && python3 -I receipt.py --check tesseract pdftoppm
WORKDIR /app/backend2
EXPOSE 10000
CMD ["node", "src/server.js"]

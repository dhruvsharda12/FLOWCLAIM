FROM node:24-bookworm-slim
WORKDIR /app
COPY packages ./packages
COPY backend2/package*.json ./backend2/
RUN npm --prefix backend2 ci --omit=dev
COPY backend2/src ./backend2/src
COPY backend2/tests/unit/premise-model.test.js ./backend2/tests/unit/premise-model.test.js
ENV NODE_ENV=production
USER node
WORKDIR /app/backend2
RUN node --test tests/unit/premise-model.test.js
EXPOSE 10000
CMD ["node", "src/server.js"]

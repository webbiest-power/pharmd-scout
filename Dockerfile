FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production DATABASE_PATH=/data/scout.db REGISTRY_PATH=/data/employers.json PORT=8080
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY config ./config
COPY db ./db
COPY src ./src
COPY web ./web
VOLUME /data
EXPOSE 8080
# Started directly, not through npm, so the host's stop signal reaches the app.
CMD ["node", "--use-env-proxy", "--disable-warning=ExperimentalWarning", "--disable-warning=UNDICI-EHPA", "src/server.ts"]

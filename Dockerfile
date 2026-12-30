# Die gebaute App ist auf jeder Plattform gleich, daher nur einmal auf der des Bau-Rechners
FROM --platform=$BUILDPLATFORM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build && mkdir /data

# Der Server nutzt nur Node-Bordmittel, der MCP-Zugang ist gebündelt: node_modules wird nicht gebraucht
# Startet als root, übergibt den Datenordner an PUID:PGID und läuft dann als dieser Benutzer (server/privileges.ts)
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8080 MAKERBENCH_DATA=/data MAKERBENCH_CONTAINER=1 PUID=1000 PGID=1000
COPY package.json ./
COPY server ./server
COPY --from=build /app/dist ./dist
COPY --from=build /app/dist-server ./dist-server
COPY --from=build --chown=node:node /data /data
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=60s --timeout=5s --start-period=10s \
  CMD wget -qO /dev/null http://127.0.0.1:8080/api/projects || exit 1
CMD ["node", "server/main.ts"]

# Build the app, then run the zero-dependency sync server (needs Node 22.5+ for node:sqlite).
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8787 DB=/data/bahi.db
COPY --from=build /app/dist ./dist
COPY server/server.mjs server/admin.html ./server/
RUN mkdir /data && chown node:node /data
VOLUME /data
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://127.0.0.1:8787/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
USER node
CMD ["node", "server/server.mjs"]

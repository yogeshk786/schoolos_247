FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY web ./web
RUN npm run build

FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server ./server
COPY --from=build /app/web/dist ./web/dist
USER node
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4300 TRUST_PROXY=1
EXPOSE 4300
CMD ["node", "server/index.js"]

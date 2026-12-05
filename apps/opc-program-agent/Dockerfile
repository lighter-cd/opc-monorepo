# 基础镜像源，默认官方 Docker Hub；网络受限时通过构建参数覆盖，如:
#   REGISTRY=docker.m.daocloud.io docker build --build-arg REGISTRY=$REGISTRY -t opc-agent .
ARG REGISTRY=docker.io

# ── deps stage: dev image (tsx + all dependencies) ──────────────────────
FROM ${REGISTRY}/library/node:lts-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# ── prod stage: production image (runtime deps only, Node native TS) ────
FROM ${REGISTRY}/library/node:lts-slim AS prod
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src ./src
USER node
ENTRYPOINT ["node", "src/index.ts"]

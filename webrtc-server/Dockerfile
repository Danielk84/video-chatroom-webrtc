FROM node:26-trixie-slim AS base

ENV PNPM_HOME="/pnpm" \
    PATH="/pnpm:$PATH" \
    NEXT_TELEMETRY_DISABLED=1

RUN apt-get update \
    && apt-get install --yes --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/* \
    && npm install --global pnpm@12.18.0

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

COPY . .

EXPOSE 3001 44444-44459/tcp 44444-44459/udp

FROM base AS dev
CMD ["pnpm", "start:dev"]

FROM base AS build
RUN pnpm build

FROM build AS prod
CMD ["pnpm", "start"]

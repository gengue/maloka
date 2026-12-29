# The control plane with the web in it.
FROM node:24-slim AS web
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -r /var/lib/apt/lists/* && corepack enable
ARG T3_VERSION
RUN git clone -q --depth 1 --branch "v${T3_VERSION}" https://github.com/pingdotgg/t3code /t3
# Apart from the build, so changing our pages does not download everything again.
RUN cd /t3 && pnpm install --frozen-lockfile --filter '@t3tools/web...'
COPY apps/web /ours
RUN APP_VERSION="${T3_VERSION}" /ours/build.sh /t3 /web

FROM golang:1.27-alpine AS server
WORKDIR /src
COPY apps/server/go.mod apps/server/go.sum ./
RUN go mod download
COPY apps/server ./
RUN --mount=type=cache,target=/root/.cache/go-build CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /platform .

# By itself for scripts/second.sh, which adds the server from .dev.
FROM alpine:3.23 AS runtime
# restic and pg_dump are for the copies outside of the server. pg_dump cannot be older than the database.
RUN apk add --no-cache ca-certificates mailcap restic postgresql18-client
ENTRYPOINT ["/platform"]

FROM runtime
COPY --from=server /platform /platform
COPY --from=web /web /web

# One person's T3 Code: the unmodified release plus OpenCode. Nothing here is a fork.
FROM node:24-slim
ARG T3_VERSION=0.1.17
ARG OPENCODE_VERSION=2.6.7
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates curl procps && rm -rf /var/lib/apt/lists/*
RUN npm install -g @opencode/cli@${OPENCODE_VERSION} && npm cache clean --force
RUN set -eu; \
  arch=$(uname -m | sed 's/x86_64/x64/;s/aarch64/arm64/'); f="t3-${T3_VERSION}-linux-${arch}.tar.gz"; \
  base="https://github.com/pingdotgg/t3code/releases/download/v${T3_VERSION}"; \
  cd /tmp; curl -fsSLO "$base/$f"; curl -fsSL "$base/SHA256SUMS" | grep -E "[ *]$f\$" | sha256sum -c -; \
  mkdir -p /opt/t3; tar -xzf "$f" -C /opt/t3 --strip-components=1; rm "$f"; ln -s /opt/t3/t3 /usr/local/bin/t3
RUN mkdir -p /handoff && chown node /handoff
USER node
WORKDIR /home/node

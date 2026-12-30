# One person's environment: the unmodified T3 Code release without its web files, and the three harnesses. Nothing here is a fork.
FROM node:24-slim
ARG OPENCODE_VERSION=2.6.7
ARG CODEX_VERSION=0.180.0
ARG CLAUDE_VERSION=2.1.358
# "t3 browser setup" only installs fonts during a build, so Chromium's libraries are named here.
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates curl procps ripgrep python3 \
  libglib2.0-0 libnspr4 libnss3 libatk1.0-0 libatk-bridge2.0-0 libdbus-1-3 libx11-6 libxcomposite1 libxdamage1 libxext6 libxfixes3 \
  libxrandr2 libgbm1 libxcb1 libxkbcommon0 libasound2 libatspi2.0-0 libcups2 libpango-1.0-0 libcairo2 fonts-liberation fonts-noto-color-emoji \
  && rm -r /var/lib/apt/lists/*
# OpenCode installs a build for each kind of processor and libc, and links the right one to its bin/. The rest is never used.
RUN npm install -g @opencode/cli@${OPENCODE_VERSION} @openai/codex@${CODEX_VERSION} @anthropic-ai/claude-code@${CLAUDE_VERSION} && npm cache clean --force \
  && rm -r /usr/local/lib/node_modules/@opencode/cli/node_modules/@opencode
ARG T3_VERSION
# Browsers get our web from the control plane, never T3 Code's own. Its index.html and .vite/manifest.json stay: it looks for them when it starts.
RUN set -eu; \
  arch=$(uname -m | sed 's/x86_64/x64/;s/aarch64/arm64/'); f="t3-${T3_VERSION}-linux-${arch}.tar.gz"; \
  base="https://github.com/pingdotgg/t3code/releases/download/v${T3_VERSION}"; \
  cd /tmp; curl -fsSLO "$base/$f"; curl -fsSL "$base/SHA256SUMS" | grep -E "[ *]$f\$" | sha256sum -c -; \
  mkdir -p /opt/t3; tar -xzf "$f" -C /opt/t3 --strip-components=1 --exclude='*/client/assets'; rm "$f"; ln -s /opt/t3/t3 /usr/local/bin/t3
# Pages mostly ask for these names, and without this they get the letters of a typewriter.
COPY fonts.conf /etc/fonts/local.conf
# The browser that T3 Code downloads for each person when it is first needed, once for everyone. Its own code says which one, and its hash.
RUN set -eu; \
  arch=$(uname -m | sed 's/x86_64/linux64/;s/aarch64/linux-arm64/'); f="chrome-headless-shell-$arch.zip"; cd /tmp; \
  curl -fsSLo pin "https://raw.githubusercontent.com/pingdotgg/t3code/v${T3_VERSION}/apps/server/src/preview/PreviewBrowser.ts"; \
  version=$(sed -n 's/^export const VERSION = "\(.*\)";/\1/p' pin); hash=$(grep -A3 -E "^  \"?$arch\"?: " pin | sed -n 's/.*sha256: "\(.*\)".*/\1/p'); \
  curl -fsSLO "https://storage.googleapis.com/chrome-for-testing-public/$version/$arch/$f"; echo "$hash  $f" | sha256sum -c -; \
  mkdir -p "/opt/browser/$arch"; python3 -m zipfile -e "$f" .; mv "chrome-headless-shell-$arch" "/opt/browser/$arch/$version"; \
  chmod -R a+rX /opt/browser; chmod a+x "/opt/browser/$arch/$version/chrome-headless-shell"; rm pin "$f"
# T3 Code needs it for GitLab.
ARG GLAB_VERSION=1.133.0
RUN set -eu; \
  f="glab_${GLAB_VERSION}_linux_$(dpkg --print-architecture).tar.gz"; base="https://gitlab.com/gitlab-org/cli/-/releases/v${GLAB_VERSION}/downloads"; \
  mkdir /tmp/glab; cd /tmp/glab; curl -fsSLO "$base/$f"; curl -fsSL "$base/checksums.txt" | grep -E "[ *]$f\$" | sha256sum -c -; \
  tar -xzf "$f" bin/glab; mv bin/glab /usr/local/bin/glab; cd /; rm -r /tmp/glab
# Each harness reads the same catalog from the place it reserves for administrators.
RUN mkdir -p /etc/codex /etc/claude-code/.claude /etc/opencode /handoff && chown node /handoff \
  && ln -s /catalog/skills /etc/opencode/skills && ln -s /catalog/opencode.json /etc/opencode/opencode.json \
  && ln -s /catalog/skills /etc/codex/skills && ln -s /catalog/codex.toml /etc/codex/config.toml \
  && ln -s /catalog/skills /etc/claude-code/.claude/skills && ln -s /catalog/RULES.md /etc/claude-code/CLAUDE.md && ln -s /catalog/claude-mcp.json /etc/claude-code/managed-mcp.json \
  && ln -s /catalog/t3 /etc/t3code
COPY start.sh /start.sh
USER node
WORKDIR /home/node
ENV T3_VERSION=${T3_VERSION}
CMD ["/start.sh"]

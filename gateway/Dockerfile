FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY *.mjs *.html ./
# The handoff volumes belong to uid 1000, which is also this user.
USER node
CMD ["node", "server.mjs"]

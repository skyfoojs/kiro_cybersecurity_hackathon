# Tag MUST match the "playwright" version in package.json.
FROM mcr.microsoft.com/playwright:v1.65.2-noble

WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force
COPY browser-server.ts ./

# No secrets in this image or its env. The API starts it with hard-coded hardened
# options (read-only rootfs, tmpfs /tmp, CapDrop ALL, no-new-privileges, 1 GB, 1 CPU,
# PidsLimit 200, AutoRemove, 60 s hard kill). Never mount docker.sock here.
USER pwuser
ENV HOME=/tmp NODE_ENV=production
CMD ["npx", "tsx", "browser-server.ts"]

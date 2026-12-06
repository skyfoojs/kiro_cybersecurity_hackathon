# Slim image for Vercel Sandbox: Node 24 + headless Chromium only.
# Build for linux/amd64 (Vercel's default). Rollback: Dockerfile.full.
#   npm run sandbox:build   local build (emulated on Apple Silicon)
#   npm run sandbox:test    local checks against demo/sus-demo-site
#   npm run sandbox:push    build + push to Vercel Container Registry
FROM node:24-bookworm-slim

# Browsers live outside any home dir so the non-root user can read them.
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    NODE_ENV=production \
    HOME=/tmp

WORKDIR /app

# 1. CA bundle (Vercel's firewall proxy and Node expect /etc/ssl/certs) + dependencies + Chromium.
#    Changes rarely, so this big layer stays cached and isn't re-pushed.
COPY package.json package-lock.json ./
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && npm ci --omit=dev --no-audit --no-fund \
 && npx playwright install --with-deps --only-shell chromium \
 && chmod -R a+rX /ms-playwright \
 && npm cache clean --force \
 && rm -rf /var/lib/apt/lists/* /var/cache/apt/* /tmp/* /root/.npm /root/.cache

# 2. Code last: editing browser-server.ts re-pushes only this tiny layer. Owned by root, so the
#    runtime user can read but not modify it.
COPY browser-server.ts ./

# Non-root. No secrets: the image expects no env at runtime; the URL arrives on stdin.
USER node

# Vercel Sandbox ignores CMD: the API runs `node browser-server.ts` via sandbox.runCommand().
# Kept for local `docker run -i` testing only. No EXPOSE: the sandbox opens no ports.
CMD ["node", "browser-server.ts"]

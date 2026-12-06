# Prompt: Slim sandbox image for Vercel Sandbox

> **Superseded design notes:** the shipped sandbox has **no port and no token**. The API talks to `browser-server.ts` over the command's stdin/stdout (Vercel Sandbox ignores `CMD`, and exposed ports get a public URL). See HANDOFF §7.3 → *Sandbox image* for what was built.

> Paste into Claude Code at the repo root. `HANDOFF.md` and `CLAUDE.md` must be there.

---

Read `CLAUDE.md` (especially the security invariants) and the current `sandbox/` folder first. Goal: replace the sandbox's Playwright base image with a **slim, Chromium-only image** that runs in **Vercel Sandbox**. Test it locally first, then push it to Vercel's container registry, and make `npm run sandbox:push` reproducible for the whole team.

## Context
- Each deep scan creates a throwaway Vercel Sandbox from this image (`Sandbox.create({ image, persistent: false, timeout: 90_000, ports: [4001] })`). The API connects to `browser-server` over `wss://<sandbox.domain(4001)>?token=…`.
- Dev machines are **Apple Silicon**; Vercel needs **linux/amd64**.
- Image size matters: we start one sandbox per scan, and we may push from slow venue Wi-Fi.

## Tasks

### 1. Before writing anything
- Check the current Vercel docs for: custom images in `Sandbox.create`, how to log in and push to Vercel's container registry, the registry's image/layer size limits, and the required platform. Use `npx vercel@latest docs search "<query>"` or the docs site. Note anything that differs from this prompt.
- Check which Playwright version is in `sandbox/package.json` and **keep the same version** (the browser script was tested against it).

### 2. `sandbox/Dockerfile` (slim)
- Base: `node:24-bookworm-slim` (or the closest current Debian slim Node LTS).
- Install deps with `npm ci`, then **only headless Chromium + its system libraries**: `npx playwright install --with-deps --only-shell chromium`. Check the flag against the pinned Playwright version; if `--only-shell` isn't supported, use `chromium` and say so.
- Clean apt lists and the npm cache in the same layer.
- **Layer order:** `package*.json` → `npm ci` + browser install → `COPY browser-server.mjs` **last**, so code changes only re-push one tiny layer.
- Run as a **non-root** user (`node`). No `--privileged` assumptions. Set `PLAYWRIGHT_BROWSERS_PATH` to a path that user can read.
- `EXPOSE 4001`, `CMD ["node", "browser-server.mjs"]`.
- Must not contain secrets: the only env it expects at runtime is `TARGET_URL` and `STREAM_TOKEN`.
- Keep the old Dockerfile as `sandbox/Dockerfile.full` for rollback.

### 3. `sandbox/.dockerignore`
Exclude `.env*`, `node_modules`, `.git`, `*.log`, `recordings/`, `Dockerfile*`, and anything not needed at runtime.

### 4. Check `browser-server.mjs` (fix only if needed)
- Rejects any WebSocket connection whose `token` query param doesn't equal `STREAM_TOKEN` (constant-time comparison), and allows a single client only.
- Launches Chromium headless with the device profile, `acceptDownloads: false`, permissions denied, and the `page.route` private-IP guard. Note: in a non-root container Chromium may need `chromiumSandbox: false`. That's acceptable **only because the microVM is the isolation boundary**. Add a comment saying so.
- Exits on its own after 90s, and when the API disconnects.

### 5. Scripts (root `package.json`)
- `sandbox:build`: `docker buildx build --platform linux/amd64 -t <registry>/<team>/safeqr-sandbox:<tag> --load ./sandbox`
- `sandbox:test`: run the built image locally with `--platform linux/amd64 -p 4001:4001 -e TARGET_URL=… -e STREAM_TOKEN=test`, plus a small Node script `scripts/test-sandbox.ts` that connects with the token, opens the demo URL, and asserts it receives ≥1 `frame` and a `facts` event within 30s. Also assert that a wrong token is rejected.
- `sandbox:push`: build + push for `linux/amd64`. The tag is the git short SHA **and** `latest`. Print the final image reference.
- Put the image reference in `.env.example` as `SANDBOX_IMAGE=` and make the API read it (no hard-coded tag).

### 6. CI fallback (optional, but write it)
`.github/workflows/sandbox-image.yml`: on push to `main` when `sandbox/**` changes, or on manual dispatch, build natively on `ubuntu-latest` (amd64) and push to Vercel's registry using a repo secret for auth (check the docs for the right login method). This avoids slow emulation and uploads from a Mac.

### 7. Docs
Add a short "Sandbox image" section to `HANDOFF.md`: how to build, test and push it, the env vars, the expected size, and the rollback (`Dockerfile.full`). Mention the **snapshot route as plan B** if the push isn't done before the event.

## Acceptance checks
1. `npm run sandbox:build` succeeds on Apple Silicon (emulated). Report the **image size** vs the old full image (`docker images`).
2. `npm run sandbox:test` passes against `demo/sus-demo-site`: frames + facts received, wrong token rejected.
3. `docker run --rm <image> whoami` → not root. `docker history` / `docker inspect` show no secrets.
4. `npm run sandbox:push` pushes and prints the reference. A test call to `Sandbox.create({ image: SANDBOX_IMAGE, persistent: false })` starts it, and `stop()` cleans up. Report how long creation took.
5. `npm run typecheck` still passes.

End with: final image size, sandbox start time, anything in the Vercel docs that differed from this prompt, and anything you couldn't verify.

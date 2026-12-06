// Vercel Function entry: exports the same http.Server (Express + WebSocket) that `npm run dev` listens on.
// dist/app.mjs is built by `npm run build:vercel` (esbuild bundles src/ + @safe-qr/shared).
import { server, startFeedSync } from '../dist/app.mjs';

// Per instance: download feeds into /tmp now, refresh hourly while the instance lives.
startFeedSync();

export default server;

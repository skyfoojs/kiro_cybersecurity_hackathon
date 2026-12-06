// Local / long-running Node entry (`npm run dev`). On Vercel, api/server.mjs exports the same server instead.
import { config, env, server, startFeedSync } from './app';

startFeedSync();

server.listen(env.PORT, () => {
  console.log(`[api] listening on :${env.PORT} · ${config.rules.length} rules loaded · web origins ${env.WEB_ORIGIN.join(', ')}`);
});

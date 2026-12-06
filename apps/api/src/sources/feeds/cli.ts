import { FEED_SOURCES } from './sources';
import { status } from './index';
import { syncAll, syncSource } from './sync';

const args = process.argv.slice(2);
const force = args.includes('--force');
const srcIdx = args.indexOf('--source');
const only = srcIdx >= 0 ? args[srcIdx + 1] : undefined;

if (args[0] === 'status') {
  for (const s of status()) console.log(`${s.id.padEnd(10)} fetchedAt=${s.fetchedAt ?? 'never'} count=${s.count} ${s.stale ? 'STALE/MISSING' : 'fresh'}`);
} else {
  const cfg = only ? FEED_SOURCES.find((s) => s.id === only) : undefined;
  if (only && !cfg) {
    console.error(`Unknown source "${only}". Known: ${FEED_SOURCES.map((s) => s.id).join(', ')}`);
    process.exit(1);
  }
  const results = cfg ? [await syncSource(cfg, { force })] : await syncAll({ force });
  for (const r of results) {
    console.log(r.status === 'updated' ? `${r.id}: updated, kept ${r.kept}, dropped ${r.dropped}` : `${r.id}: ${r.status} (${r.reason})`);
  }
}

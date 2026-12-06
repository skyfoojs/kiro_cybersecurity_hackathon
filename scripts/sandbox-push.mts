/**
 * npm run sandbox:push
 * Build sandbox/Dockerfile for linux/amd64 and push it to Vercel Container Registry as
 * safeqr-sandbox:<git-short-sha> and safeqr-sandbox:latest, then print the reference to put in
 * SANDBOX_IMAGE. Needs Docker running and a linked Vercel project (`npx vercel link`).
 * Runs with plain `node` (type stripping), so: erasable TypeScript only.
 */
import { execFileSync, spawnSync } from 'node:child_process';

const REPO = 'safeqr-sandbox';

function git(args: string[]): string {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

function vercel(args: string[]): void {
  const r = spawnSync('npx', ['--yes', 'vercel@latest', ...args], { stdio: 'inherit' });
  if (r.status !== 0) {
    console.error(`\n✖ vercel ${args.join(' ')} failed (exit ${r.status ?? 'signal'})`);
    process.exit(r.status ?? 1);
  }
}

const sha = git(['rev-parse', '--short', 'HEAD']);
// Uncommitted sandbox changes must never be pushed under a clean commit's tag.
const dirty = git(['status', '--porcelain', '--', 'sandbox']) !== '';
const tag = dirty ? `${sha}-dirty-${Date.now().toString(36)}` : sha;
if (dirty) console.warn(`⚠ sandbox/ has uncommitted changes: tagging as ${tag}`);

// Docker needs registry credentials first: a 12h project-scoped OIDC login (`vcr build --push`
// does NOT log in by itself; without this the push fails with 401).
vercel(['vcr', 'login', 'docker']);
vercel(['vcr', 'build', 'docker', 'sandbox', `${REPO}:${tag}`, '--platform', 'linux/amd64', '--push']);
// Second build is fully cached: it only adds the `latest` tag to the same image.
vercel(['vcr', 'build', 'docker', 'sandbox', `${REPO}:latest`, '--platform', 'linux/amd64', '--push']);

console.log('\nRegistry details:');
vercel(['vcr', 'tag', 'inspect', REPO, tag]);

console.log(`\n✔ Pushed. Put this in .env (pin the SHA tag; :latest moves on every push):\n\nSANDBOX_IMAGE=${REPO}:${tag}\n`);
console.log('Wait until the repository shows "Ready" in the project\'s Container Registry tab before starting sandboxes.');

/**
 * npm run sandbox:smoke
 * One real Vercel Sandbox from SANDBOX_IMAGE: time the boot, check the firewall, scan
 * https://example.com (IANA's reserved test domain), and make sure the VM is destroyed.
 * Costs a few cents of sandbox time. Needs .env / .env.local with Vercel credentials + SANDBOX_IMAGE.
 */
import { createSandbox, destroySandbox, isAvailable } from '../apps/api/src/sandbox/pool';
import { startBrowser } from '../apps/api/src/sandbox/run';
import type { Sandbox } from '@vercel/sandbox';

const TARGET = 'https://example.com/';

const ms = (t0: number) => `${Date.now() - t0} ms`;

/** Run a tiny fetch inside the VM. URLs are constants in this file, never user input. */
async function probe(sandbox: Sandbox, url: string): Promise<string> {
  const code = `fetch(${JSON.stringify(url)},{signal:AbortSignal.timeout(5000)}).then(r=>console.log('reached '+r.status),e=>console.log('blocked: '+(e.cause?.code||e.name)))`;
  const r = await sandbox.runCommand('node', ['-e', code]);
  return (await r.stdout()).trim();
}

async function main(): Promise<void> {
  if (!(await isAvailable())) {
    console.error('Deep scan not configured: set SANDBOX_IMAGE and Vercel credentials (see .env.example).');
    process.exit(1);
  }
  const signal = AbortSignal.timeout(120_000);
  let t = Date.now();
  const sandbox = await createSandbox(signal);
  console.log(`✔ Sandbox.create: ${ms(t)}  (image ${process.env.SANDBOX_IMAGE})`);
  let ok = true;
  try {
    console.log('\nFirewall (expect private/metadata blocked, public reached):');
    for (const url of ['http://169.254.169.254/latest/meta-data/', 'http://10.0.0.1/', 'http://127.0.0.1:9/', 'http://[fd00::1]/', 'http://[fd00:ec2::254]/', TARGET]) {
      const res = await probe(sandbox, url);
      const expectBlocked = url !== TARGET;
      const pass = expectBlocked ? !res.startsWith('reached') : res.startsWith('reached');
      ok &&= pass;
      console.log(`  ${pass ? '✔' : '✖'} ${url} → ${res}`);
    }

    console.log(`\nBrowser scan of ${TARGET}:`);
    t = Date.now();
    const frames: { ts: number | undefined; at: number }[] = [];
    const result = await startBrowser(sandbox, TARGET, (_d, ts) => frames.push({ ts, at: Date.now() }), signal);
    console.log(`  ✔ facts after ${ms(t)}`);

    // The LLM agent loop's read-only actions, end to end through Vercel's stdin/stdout.
    let at = Date.now();
    await result.actions.scroll('down');
    console.log(`  ✔ action scroll(down): ${ms(at)}`);
    at = Date.now();
    const shot = await result.actions.screenshot();
    console.log(`  ✔ action screenshot: ${ms(at)}, ${(shot.length * 0.75 / 1024).toFixed(0)} KB`);
    at = Date.now();
    const inputs = await result.actions.findInputs();
    console.log(`  ✔ action find_inputs: ${ms(at)}, ${Array.isArray(inputs) ? inputs.length : '?'} inputs`);
    const stats = await result.finish();
    const ts = frames.map((f) => f.ts).filter((x): x is number => typeof x === 'number');
    const span = ts.length > 1 ? (ts[ts.length - 1]! - ts[0]!) / 1000 : 0;
    const lat = frames.filter((f) => f.ts !== undefined).map((f) => f.at - f.ts!).sort((a, b) => a - b);
    console.log(`  ✔ done in ${ms(t)}: "${result.facts.title}" → ${result.facts.finalUrl}`);
    console.log(`  frames: ${frames.length}, ${span ? ((ts.length - 1) / span).toFixed(1) : '-'} fps; ` +
      `delivery latency median ${lat[Math.floor(lat.length / 2)] ?? '-'} ms (includes clock skew + Vercel log streaming)`);
    console.log(`  stdout lines: ${stats.accepted} accepted, ${stats.ignored} ignored, ${stats.oversized} oversized`);
  } catch (err) {
    ok = false;
    console.error('✖', (err as Error).message);
  } finally {
    t = Date.now();
    await destroySandbox(sandbox);
    console.log(`\n✔ stop + delete: ${ms(t)}`);
  }
  process.exit(ok ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});

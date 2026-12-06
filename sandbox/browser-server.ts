/**
 * PLACEHOLDER: the in-container browser.
 *
 * TODO (HANDOFF §13, 2:00–3:30):
 * - Launch Chromium with a mobile device profile (390×844), downloads off, all permissions denied.
 * - page.route('**', ...) guard: resolve each request's host and abort private/loopback/link-local/metadata IPs.
 * - Load ONLY the URL the API sends; no free-form goto, no typing.
 * - Expose CDP (Page.startScreencast) to the API for live JPEG frames.
 * - Collect PageFacts (see @safe-qr/shared PageFacts): navigations (meta/js), visible vs hidden text,
 *   inputs, forms, request URLs, inline scripts, blocked downloads. Send them to the API as JSON.
 * - Exit after 60 s no matter what.
 */
import { chromium, devices } from 'playwright';

const device = devices['iPhone 13'];

async function main(): Promise<void> {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ ...device, acceptDownloads: false, permissions: [] });
  await context.close();
  await browser.close();
  console.log('sandbox placeholder: browser launched and closed');
}

setTimeout(() => process.exit(1), 60_000).unref();
main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});

import { Sandbox, type NetworkPolicy } from '@vercel/sandbox';
import { BLOCKED_IPV4_RANGES } from '@safe-qr/shared';
import { env } from '../env';

/**
 * The browser gets 80s (scripted run ~10s + the LLM agent loop); it stops itself at 75s.
 * The VM gets a little more so we can collect results and stop it ourselves.
 */
export const SANDBOX_COMMAND_TIMEOUT_MS = 80_000;
const SANDBOX_VM_TIMEOUT_MS = 110_000;

/**
 * Public IPv4 internet only. Broad `subnets.allow` is needed because plain-HTTP sites can't be
 * matched by domain; `subnets.deny` always wins over allow rules (Vercel Sandbox firewall).
 * Vercel's API accepts IPv4 CIDRs only (it rejects "::/0" and "fc00::/7"), and a user-defined
 * policy denies everything not allowed, so ALL IPv6 egress is blocked. The in-VM route guard
 * still checks the IPv6 ranges as a second layer.
 */
export const SANDBOX_NETWORK_POLICY: NetworkPolicy = {
  subnets: {
    allow: ['0.0.0.0/0'],
    deny: [...BLOCKED_IPV4_RANGES],
  },
};

type Credentials = { token: string; teamId: string; projectId: string };

function accessTokenCredentials(): Credentials | null {
  if (env.VERCEL_TOKEN && env.VERCEL_TEAM_ID && env.VERCEL_PROJECT_ID) {
    return { token: env.VERCEL_TOKEN, teamId: env.VERCEL_TEAM_ID, projectId: env.VERCEL_PROJECT_ID };
  }
  return null;
}

/** Deep scan is possible when an image is configured and the API has Vercel credentials (the SDK reads VERCEL_OIDC_TOKEN itself). */
export async function isAvailable(): Promise<boolean> {
  return Boolean(env.SANDBOX_IMAGE) && (Boolean(env.VERCEL_OIDC_TOKEN) || accessTokenCredentials() !== null);
}

/**
/**
 * One throwaway microVM per scan. Every option is hard-coded; nothing comes from user input.
 * - persistent: false → the filesystem is discarded on stop (no snapshot survives the scan)
 * - no env, no ports, no drives, no Vercel-managed credentials → nothing to steal, nothing exposed
 * - firewall: public internet only
 */
export async function createSandbox(signal: AbortSignal): Promise<Sandbox> {
  const creds = accessTokenCredentials();
  if (!env.SANDBOX_IMAGE) throw new Error('SANDBOX_IMAGE is not set');
  return Sandbox.create({
    image: env.SANDBOX_IMAGE,
    persistent: false,
    timeout: SANDBOX_VM_TIMEOUT_MS,
    resources: { vcpus: 1 },
    networkPolicy: SANDBOX_NETWORK_POLICY,
    ports: [],
    env: {},
    tags: { app: 'safeqr' },
    ...(env.SANDBOX_REGION ? { region: env.SANDBOX_REGION } : {}),
    ...(creds ?? {}),
    signal,
  });
}

/** Best effort: stop discards the VM and (non-persistent) its filesystem. Never throws. */
export async function destroySandbox(sandbox: Sandbox): Promise<void> {
  try {
    await sandbox.stop();
  } catch (err) {
    console.error('[sandbox] stop failed:', (err as Error).message);
  }
  try {
    await sandbox.delete();
  } catch {
    // already gone
  }
}

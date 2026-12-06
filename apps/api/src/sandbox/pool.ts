import { Sandbox, type NetworkPolicy } from '@vercel/sandbox';
import { BLOCKED_IPV4_RANGES } from '@safe-qr/shared';
import { z } from 'zod';
import { env } from '../env';
import { ON_VERCEL } from '../paths';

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

export type SandboxCredentials = { token: string; teamId: string; projectId: string };
type Credentials = SandboxCredentials;

const OidcClaims = z.object({ owner_id: z.string().min(1), project_id: z.string().min(1) });

/**
 * On Vercel the proxy hands each request this project's short-lived OIDC token in
 * `x-vercel-oidc-token`. Captured at WebSocket upgrade time and passed explicitly, because the SDK's
 * own lookup relies on request context that a long-lived socket's message handlers don't have.
 * The claims are only used to address the API; Vercel verifies the token itself.
 */
export function authFromOidcToken(token: string | undefined): SandboxCredentials | null {
  if (!ON_VERCEL || !token) return null;
  try {
    const payload = token.split('.')[1];
    if (!payload) return null;
    const claims = OidcClaims.safeParse(JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')));
    return claims.success ? { token, teamId: claims.data.owner_id, projectId: claims.data.project_id } : null;
  } catch {
    return null;
  }
}

function accessTokenCredentials(): Credentials | null {
  if (env.VERCEL_TOKEN && env.VERCEL_TEAM_ID && env.VERCEL_PROJECT_ID) {
    return { token: env.VERCEL_TOKEN, teamId: env.VERCEL_TEAM_ID, projectId: env.VERCEL_PROJECT_ID };
  }
  return null;
}

/**
 * Deep scan is possible when an image is configured and the API has Vercel credentials:
 * on Vercel (per-request OIDC token), an access token, or a local VERCEL_OIDC_TOKEN (the SDK reads it itself).
 */
export async function isAvailable(): Promise<boolean> {
  return Boolean(env.SANDBOX_IMAGE) && (ON_VERCEL || Boolean(env.VERCEL_OIDC_TOKEN) || accessTokenCredentials() !== null);
}

/**
/**
 * One throwaway microVM per scan. Every option is hard-coded; nothing comes from user input.
 * - persistent: false → the filesystem is discarded on stop (no snapshot survives the scan)
 * - no env, no ports, no drives, no Vercel-managed credentials → nothing to steal, nothing exposed
 * - firewall: public internet only
 */
export async function createSandbox(signal: AbortSignal, requestAuth: SandboxCredentials | null = null): Promise<Sandbox> {
  const creds = accessTokenCredentials() ?? requestAuth;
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

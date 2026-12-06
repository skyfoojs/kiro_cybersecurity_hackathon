import Docker from 'dockerode';
import type { PageFacts } from '@safe-qr/shared';
import type { SandboxActions } from '../llm/actions';

export const SANDBOX_IMAGE = 'safeqr-sandbox:latest';
export const SANDBOX_NETWORK = 'sandbox-net';
export const SANDBOX_HARD_KILL_MS = 60_000;

/**
 * Flip to true once sandbox/browser-server.ts + stream.ts are implemented.
 * Until then the pipeline always falls back to quick mode with a notice.
 */
const SANDBOX_IMPLEMENTED = false;

const docker = new Docker(); // default socket. Only the API process talks to Docker.

/**
 * Hard-coded hardened options (HANDOFF §7.3). Nothing here comes from user input.
 * No Env secrets, no Binds, and never docker.sock.
 */
export function hardenedContainerOptions(): Docker.ContainerCreateOptions {
  return {
    Image: SANDBOX_IMAGE,
    User: 'pwuser',
    Env: [],
    Labels: { 'safeqr.sandbox': '1' },
    HostConfig: {
      AutoRemove: true,
      ReadonlyRootfs: true,
      Tmpfs: { '/tmp': 'rw,nosuid,nodev,size=256m' },
      CapDrop: ['ALL'],
      SecurityOpt: ['no-new-privileges'],
      Memory: 1024 * 1024 * 1024,
      NanoCpus: 1_000_000_000,
      PidsLimit: 200,
      NetworkMode: SANDBOX_NETWORK,
      Binds: [],
      Privileged: false,
    },
  };
}

let cached: { at: number; value: boolean } | null = null;

/** True only if the sandbox is implemented and the image exists. Cached for 10s. */
export async function isAvailable(): Promise<boolean> {
  if (!SANDBOX_IMPLEMENTED) return false;
  if (cached && Date.now() - cached.at < 10_000) return cached.value;
  let value = false;
  try {
    await docker.getImage(SANDBOX_IMAGE).inspect();
    value = true;
  } catch {
    value = false;
  }
  cached = { at: Date.now(), value };
  return value;
}

/** What one sandbox run hands back. `facts` is untrusted: the pipeline validates it with parsePageFacts(). */
export type SandboxRun = {
  facts: unknown;
  screenshotJpegBase64?: string;
  /** Read-only actions for Claude's optional agent loop. Absent = Claude gets one look, no clicking around. */
  actions?: SandboxActions;
};
export type { PageFacts };

/**
 * TODO (2:00–3:30): create a container with hardenedContainerOptions(), start it,
 * connect to its CDP/browser-server endpoint (stream frames via onFrame), collect PageFacts,
 * and kill it after SANDBOX_HARD_KILL_MS. Pre-warm a pool of 2–3 once this works.
 */
export async function runSandbox(_url: string, _onFrame: (jpegBase64: string) => void, _signal: AbortSignal): Promise<SandboxRun> {
  throw new Error('Sandbox not implemented');
}

// Public, non-secret base URL only. The whole scan runs over one WebSocket (see WsScanStart).
export const WS_URL = (process.env.NEXT_PUBLIC_WS_URL ?? 'ws://localhost:4000').replace(/\/+$/, '');

export function streamUrl(): string {
  return `${WS_URL}/stream`;
}

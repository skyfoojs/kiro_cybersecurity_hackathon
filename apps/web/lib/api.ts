import { ErrorResponse, ScanResponse, type ScanRequestInput } from '@safe-qr/shared';

// Public, non-secret base URLs only.
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
export const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? 'ws://localhost:4000';

export class ScanError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export async function startScan(url: string, deepScan: boolean): Promise<ScanResponse> {
  const body: ScanRequestInput = { url, deepScan };
  let res: Response;
  try {
    res = await fetch(`${API_URL}/scan`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      referrerPolicy: 'no-referrer',
    });
  } catch {
    throw new ScanError('network', 0);
  }
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    // handled below
  }
  if (!res.ok) {
    const err = ErrorResponse.safeParse(json);
    throw new ScanError(err.success ? err.data.error : 'error', res.status);
  }
  const parsed = ScanResponse.safeParse(json);
  if (!parsed.success) throw new ScanError('invalid response', res.status);
  return parsed.data;
}

export function streamUrl(sessionId: string): string {
  return `${WS_URL}/stream?session=${encodeURIComponent(sessionId)}`;
}

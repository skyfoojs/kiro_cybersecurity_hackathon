import { randomBytes } from 'node:crypto';

const SESSION_TTL_MS = 60_000;

export type Session = {
  id: string;
  ip: string;
  url: string;
  /** What the client asked for. */
  deepScanRequested: boolean;
  /** What the server will actually do. */
  deepScan: boolean;
  createdAt: number;
  state: 'pending' | 'running';
};

const sessions = new Map<string, Session>();

export function createSession(input: Omit<Session, 'id' | 'createdAt' | 'state'>): Session {
  const session: Session = {
    ...input,
    id: randomBytes(24).toString('base64url'),
    createdAt: Date.now(),
    state: 'pending',
  };
  sessions.set(session.id, session);
  return session;
}

/** Single use: returns the session only for the same IP, only once, only before it expires. */
export function claimSession(id: string, ip: string): Session | null {
  const s = sessions.get(id);
  if (!s || s.state !== 'pending' || s.ip !== ip) return null;
  if (Date.now() - s.createdAt > SESSION_TTL_MS) {
    sessions.delete(id);
    return null;
  }
  s.state = 'running';
  return s;
}

export function endSession(id: string): void {
  sessions.delete(id);
}

/** Pending + running scans, used for MAX_ACTIVE_SCANS. */
export function activeSessionCount(): number {
  return sessions.size;
}

setInterval(() => {
  const now = Date.now();
  for (const [id, s] of sessions) {
    // Running scans end via endSession(); this is a backstop for leaks.
    const limit = s.state === 'pending' ? SESSION_TTL_MS : SESSION_TTL_MS * 3;
    if (now - s.createdAt > limit) sessions.delete(id);
  }
}, 10_000).unref();

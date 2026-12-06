'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { WsEvent, WsInput, type Hop, type RuleResult, type SourceResult, type SourceStatus, type Verdict } from '@safe-qr/shared';
import { streamUrl } from '@/lib/api';

export type ScanStreamState = {
  status: 'connecting' | 'open' | 'closed';
  hops: Hop[];
  rules: RuleResult[];
  /** Worst result per source name (a source may report once per host in the chain). */
  sources: SourceResult[];
  thoughts: string[];
  notices: string[];
  verdict: Verdict | null;
  error: string | null;
};

const INITIAL: ScanStreamState = {
  status: 'connecting',
  hops: [],
  rules: [],
  sources: [],
  thoughts: [],
  notices: [],
  verdict: null,
  error: null,
};

const SEVERITY: Record<SourceStatus, number> = { clean: 0, unknown: 1, suspicious: 2, malicious: 3 };

function mergeSource(list: SourceResult[], next: SourceResult): SourceResult[] {
  const existing = list.find((s) => s.name === next.name);
  if (!existing) return [...list, next];
  if (SEVERITY[next.status] < SEVERITY[existing.status]) return list;
  return list.map((s) => (s.name === next.name ? next : s));
}

/**
 * Opens WS /stream for a session and folds events into state.
 * Frames go to `onFrame` (drawn straight onto a canvas), not into React state.
 */
export function useScanStream(sessionId: string | null, onFrame: (jpegBase64: string) => void) {
  const [state, setState] = useState<ScanStreamState>(INITIAL);
  const wsRef = useRef<WebSocket | null>(null);
  const onFrameRef = useRef(onFrame);
  onFrameRef.current = onFrame;

  useEffect(() => {
    if (!sessionId) return;
    setState(INITIAL);
    let ws: WebSocket | null = null;
    let gotVerdict = false;

    // Sessions are single-use. Deferring the connect means React Strict Mode's
    // mount → unmount → mount in dev opens only one socket.
    const timer = window.setTimeout(() => {
      ws = new WebSocket(streamUrl(sessionId));
      wsRef.current = ws;
      ws.onopen = () => setState((s) => ({ ...s, status: 'open' }));
      ws.onmessage = (msg) => {
        let raw: unknown;
        try {
          raw = JSON.parse(String(msg.data));
        } catch {
          return;
        }
        const parsed = WsEvent.safeParse(raw);
        if (!parsed.success) return;
        const e = parsed.data;
        if (e.type === 'frame') return onFrameRef.current(e.data);
        if (e.type === 'verdict') gotVerdict = true;
        setState((s) => {
          switch (e.type) {
            case 'hop':
              return { ...s, hops: [...s.hops.filter((h) => h.index !== e.hop.index), e.hop] };
            case 'rule':
              return { ...s, rules: [...s.rules.filter((r) => r.id !== e.result.id), e.result] };
            case 'source':
              return { ...s, sources: mergeSource(s.sources, e.result) };
            case 'thought':
              return { ...s, thoughts: [...s.thoughts, e.text] };
            case 'notice':
              return { ...s, notices: [...s.notices, e.text] };
            case 'verdict':
              return { ...s, verdict: e.verdict };
            case 'error':
              return { ...s, error: e.message };
          }
        });
      };
      ws.onclose = () => {
        setState((s) => ({ ...s, status: 'closed', error: gotVerdict ? s.error : (s.error ?? 'connection') }));
      };
    }, 0);

    return () => {
      window.clearTimeout(timer);
      ws?.close();
      wsRef.current = null;
    };
  }, [sessionId]);

  const send = useCallback((input: WsInput) => {
    const parsed = WsInput.safeParse(input);
    const ws = wsRef.current;
    if (parsed.success && ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(parsed.data));
  }, []);

  return { ...state, send };
}

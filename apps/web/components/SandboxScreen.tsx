'use client';

import { useEffect, useRef, useState, type MouseEvent, type RefObject, type WheelEvent } from 'react';
import { VIEWPORT, type Language, type WsInput } from '@safe-qr/shared';
import { strings } from '@/lib/i18n';

export type FrameSink = (jpegBase64: string) => void;

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const bytes = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/**
 * The remote page as pixels only: JPEG frames drawn on a <canvas>.
 * No iframe, no navigation. The suspicious URL is never loaded here.
 */
export function SandboxScreen({
  domain,
  lang,
  interactive,
  frameSink,
  lastFrame,
  finished,
  onInput,
}: {
  domain: string;
  lang: Language;
  /** Only true when settings allow it AND the verdict is safe. */
  interactive: boolean;
  frameSink: RefObject<FrameSink | null>;
  /** Latest frame of this scan, kept by the parent: drawn on mount, so a remounted screen isn't blank. */
  lastFrame: RefObject<string | null>;
  /** The scan is over: no more frames will come. */
  finished: boolean;
  onInput: (input: WsInput) => void;
}) {
  const t = strings(lang);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hasFrame, setHasFrame] = useState(false);

  useEffect(() => {
    let drawing = false;
    frameSink.current = (b64) => {
      const ctx = canvasRef.current?.getContext('2d');
      if (!ctx || drawing) return; // drop frames while busy
      drawing = true;
      createImageBitmap(new Blob([base64ToBytes(b64)], { type: 'image/jpeg' }))
        .then((bmp) => {
          ctx.drawImage(bmp, 0, 0, VIEWPORT.width, VIEWPORT.height);
          bmp.close();
          setHasFrame(true);
        })
        .catch(() => undefined)
        .finally(() => {
          drawing = false;
        });
    };
    // Mounted mid-scan or after it (details opened late, or the verdict screen): show the latest frame now.
    if (lastFrame.current) frameSink.current(lastFrame.current);
    return () => {
      frameSink.current = null;
    };
  }, [frameSink, lastFrame]);

  const toRemote = (e: MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const clamp = (v: number, max: number) => Math.max(0, Math.min(max, Math.round(v)));
    return {
      x: clamp(((e.clientX - rect.left) / rect.width) * VIEWPORT.width, VIEWPORT.width),
      y: clamp(((e.clientY - rect.top) / rect.height) * VIEWPORT.height, VIEWPORT.height),
    };
  };

  const onClick = (e: MouseEvent<HTMLCanvasElement>) => {
    if (!interactive) return;
    onInput({ type: 'tap', ...toRemote(e) });
  };

  const onWheel = (e: WheelEvent<HTMLCanvasElement>) => {
    if (!interactive) return;
    const limit = VIEWPORT.height * 3;
    onInput({ type: 'scroll', dy: Math.max(-limit, Math.min(limit, Math.round(e.deltaY))) });
  };

  return (
    <section className="overflow-hidden rounded-2xl border border-line bg-card">
      <div className="flex items-center gap-2 border-b border-line px-4 py-2 text-sm">
        <span aria-hidden>🔒</span>
        <span className="font-medium text-safe">{t.sandboxed}</span>
        <span className="text-muted">·</span>
        <span className="truncate text-ink">{domain}</span>
      </div>
      <div className="relative">
        <canvas
          ref={canvasRef}
          width={VIEWPORT.width}
          height={VIEWPORT.height}
          onClick={onClick}
          onWheel={onWheel}
          className={`block w-full bg-black ${interactive ? 'cursor-pointer' : 'cursor-not-allowed'}`}
          style={{ aspectRatio: `${VIEWPORT.width} / ${VIEWPORT.height}` }}
        />
        {!hasFrame && (
          <div className="absolute inset-0 grid place-items-center text-sm text-muted">
            {finished ? <span>{t.noLiveView}</span> : <span className="animate-pulse">{t.waitingForSandbox}</span>}
          </div>
        )}
      </div>
    </section>
  );
}

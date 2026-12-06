'use client';

import { useEffect, useRef, useState, type MouseEvent, type RefObject, type WheelEvent } from 'react';
import { VIEWPORT, type Language, type WsInput } from '@safe-qr/shared';
import { strings } from '@/lib/i18n';
import { LockIcon } from './icons';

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
  lang,
  ended,
  interactive,
  frameSink,
  lastFrame,
  onInput,
}: {
  lang: Language;
  /** The scan has finished, so no more frames are coming. */
  ended: boolean;
  /** Only true when settings allow it AND the verdict is safe. */
  interactive: boolean;
  frameSink: RefObject<FrameSink | null>;
  /** Latest frame of this scan, kept by the parent: drawn on mount, so a remounted screen isn't blank. */
  lastFrame: RefObject<string | null>;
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
    <section className="space-y-3 rounded-xl border border-line bg-sand p-[15px]">
      <div className="flex items-center gap-2.5">
        <p className="flex-1 text-[11px] font-semibold leading-4">{t.isolatedPreview}</p>
        <span className="rounded-[5px] border border-line bg-card px-[9px] py-[5px] text-[11px] font-semibold leading-4">
          {ended ? t.sessionEnded : t.live}
        </span>
      </div>
      {/* The remote page as pixels only, inside a phone frame. */}
      <div className="mx-auto w-full max-w-[262px] rounded-[23px] bg-[#302b26] p-1.5">
        <div className="relative overflow-hidden rounded-[18px] bg-[#f6f4ea]">
          <canvas
            ref={canvasRef}
            width={VIEWPORT.width}
            height={VIEWPORT.height}
            onClick={onClick}
            onWheel={onWheel}
            className={`block w-full ${interactive ? 'cursor-pointer' : 'cursor-default'}`}
            style={{ aspectRatio: `${VIEWPORT.width} / ${VIEWPORT.height}` }}
          />
          {!hasFrame && (
            <div className="absolute inset-0 grid place-items-center px-6 text-center text-xs text-muted">
              <span className={ended ? '' : 'animate-pulse'}>{ended ? t.noLiveView : t.waitingForSandbox}</span>
            </div>
          )}
        </div>
      </div>
      <p className="flex items-center gap-2.5 text-xs font-medium leading-[18px] text-muted">
        <LockIcon />
        {t.readOnly}
      </p>
    </section>
  );
}

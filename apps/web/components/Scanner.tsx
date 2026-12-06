'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { Language } from '@safe-qr/shared';
import { decodeImageData } from '@/lib/qr';
import { strings } from '@/lib/i18n';

const SCAN_INTERVAL_MS = 250;
const MAX_UPLOAD_SIDE = 1600;

function imageDataFrom(source: CanvasImageSource, width: number, height: number, canvas: HTMLCanvasElement): ImageData | null {
  const scale = Math.min(1, MAX_UPLOAD_SIDE / Math.max(width, height));
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

/** Camera / upload / paste. Hands back the raw QR string. It never opens anything. */
export function Scanner({ lang, onResult }: { lang: Language; onResult: (raw: string) => void }) {
  const t = strings(lang);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const [cameraOn, setCameraOn] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [pasted, setPasted] = useState('');

  const getCanvas = () => (canvasRef.current ??= document.createElement('canvas'));

  const stopCamera = useCallback(() => {
    if (timerRef.current !== null) window.clearInterval(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    streamRef.current = null;
    setCameraOn(false);
  }, []);

  useEffect(() => stopCamera, [stopCamera]);

  const startCamera = async () => {
    setMessage(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;
      await video.play();
      setCameraOn(true);
      let busy = false;
      timerRef.current = window.setInterval(async () => {
        if (busy || !video.videoWidth) return;
        busy = true;
        try {
          const img = imageDataFrom(video, video.videoWidth, video.videoHeight, getCanvas());
          const raw = img ? await decodeImageData(img) : null;
          if (raw) {
            stopCamera();
            onResult(raw);
          }
        } finally {
          busy = false;
        }
      }, SCAN_INTERVAL_MS);
    } catch {
      stopCamera();
      setMessage(t.cameraError);
    }
  };

  const onUpload = async (file: File | undefined) => {
    if (!file) return;
    setMessage(null);
    try {
      const bitmap = await createImageBitmap(file);
      const img = imageDataFrom(bitmap, bitmap.width, bitmap.height, getCanvas());
      bitmap.close();
      const raw = img ? await decodeImageData(img) : null;
      if (raw) onResult(raw);
      else setMessage(t.noQrFound);
    } catch {
      setMessage(t.noQrFound);
    }
  };

  const onPaste = (e: FormEvent) => {
    e.preventDefault();
    if (pasted.trim()) onResult(pasted);
  };

  return (
    <div className="space-y-4">
      <div className="relative aspect-square w-full overflow-hidden rounded-3xl border border-white/10 bg-slate-900">
        <video ref={videoRef} playsInline muted className={`h-full w-full object-cover ${cameraOn ? '' : 'hidden'}`} />
        {cameraOn ? (
          <div aria-hidden className="pointer-events-none absolute inset-10 rounded-2xl border-2 border-emerald-400/80" />
        ) : (
          <button
            type="button"
            onClick={startCamera}
            className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-slate-300 hover:bg-white/5"
          >
            <span aria-hidden className="text-5xl">📷</span>
            <span className="font-medium">{t.startCamera}</span>
          </button>
        )}
      </div>

      {cameraOn && (
        <div className="flex items-center justify-between text-sm text-slate-400">
          <span>{t.pointCamera}</span>
          <button type="button" onClick={stopCamera} className="rounded-full px-3 py-1 hover:bg-white/10">
            {t.stopCamera}
          </button>
        </div>
      )}

      <label className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border border-white/10 bg-slate-900 py-3 font-medium hover:bg-slate-800">
        <span aria-hidden>🖼️</span>
        {t.uploadImage}
        <input type="file" accept="image/*" className="sr-only" onChange={(e) => void onUpload(e.target.files?.[0])} />
      </label>

      <form onSubmit={onPaste} className="space-y-2">
        <label htmlFor="paste-url" className="text-sm text-slate-400">
          {t.pasteLabel}
        </label>
        <div className="flex gap-2">
          <input
            id="paste-url"
            type="text"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
            placeholder="https://…"
            className="min-w-0 flex-1 rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 outline-none focus:border-emerald-400"
          />
          <button type="submit" className="rounded-2xl bg-emerald-500 px-5 font-semibold text-slate-950 hover:bg-emerald-400">
            {t.check}
          </button>
        </div>
      </form>

      {message && <p className="rounded-2xl bg-amber-500/10 p-3 text-sm text-amber-300">{message}</p>}
    </div>
  );
}

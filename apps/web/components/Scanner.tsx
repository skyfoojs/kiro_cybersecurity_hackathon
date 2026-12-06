'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { Language } from '@safe-qr/shared';
import { decodeImageData } from '@/lib/qr';
import { strings } from '@/lib/i18n';
import { BackIcon, CameraIcon, CheckIcon, LinkIcon, UploadIcon } from './icons';
import { Logo } from './Logo';
import { PrimaryButton, Screen, SecondaryButton } from './Screen';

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
  const [mode, setMode] = useState<'home' | 'camera' | 'paste'>('home');
  const fileRef = useRef<HTMLInputElement>(null);
  const live = useRef(false);
  const [starting, setStarting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [pasted, setPasted] = useState('');

  const getCanvas = () => (canvasRef.current ??= document.createElement('canvas'));

  const stopCamera = useCallback(() => {
    if (timerRef.current !== null) window.clearInterval(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    streamRef.current = null;
    setMode((m) => (m === 'camera' ? 'home' : m));
  }, []);

  const startCamera = () => {
    setMessage(null);
    setMode('camera');
  };

  // The camera runs only while the camera screen is showing. The <video> exists once mode === 'camera'.
  useEffect(() => {
    if (mode !== 'camera') return;
    let cancelled = false;
    setStarting(true);

    const fail = (text: string) => {
      stopCamera();
      setMessage(text);
    };
    const reason = (err: unknown): string => {
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'SecurityError') return t.cameraBlocked;
      if (name === 'NotFoundError' || name === 'OverconstrainedError') return t.cameraNone;
      return t.cameraError;
    };

    // If the browser never answers (no prompt shown), do not sit on a black screen forever.
    const giveUp = window.setTimeout(() => {
      if (!cancelled && !live.current) fail(t.cameraBlocked);
    }, 15000);

    const run = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        // Browsers only allow the camera on https:// or http://localhost.
        fail(t.cameraError);
        return;
      }
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      } catch (err) {
        if (cancelled) return;
        const name = err instanceof DOMException ? err.name : '';
        if (name !== 'OverconstrainedError' && name !== 'NotFoundError') {
          fail(reason(err));
          return;
        }
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        } catch (err2) {
          if (!cancelled) fail(reason(err2));
          return;
        }
      }
      const video = videoRef.current;
      if (cancelled || !video) {
        stream.getTracks().forEach((tr) => tr.stop());
        return;
      }
      streamRef.current = stream;
      video.srcObject = stream;
      try {
        await video.play();
      } catch (err) {
        if (!cancelled) fail(reason(err));
        return;
      }
      live.current = true;
      setStarting(false);
      let busy = false;
      timerRef.current = window.setInterval(async () => {
        if (busy || !video.videoWidth) return;
        busy = true;
        try {
          const img = imageDataFrom(video, video.videoWidth, video.videoHeight, getCanvas());
          const raw = img ? await decodeImageData(img) : null;
          if (raw && !cancelled) {
            stopCamera();
            onResult(raw);
          }
        } finally {
          busy = false;
        }
      }, SCAN_INTERVAL_MS);
    };
    void run();

    return () => {
      cancelled = true;
      window.clearTimeout(giveUp);
      live.current = false;
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
      timerRef.current = null;
      streamRef.current?.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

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

  const fileInput = (
    <input ref={fileRef} type="file" accept="image/*" className="sr-only" onChange={(e) => void onUpload(e.target.files?.[0])} />
  );

  if (mode === 'camera') {
    const dark = 'flex min-h-[52px] flex-1 items-center justify-center gap-2 rounded-lg border border-[#3a3a37] bg-[#2a2a28] px-3 text-sm font-semibold text-cream hover:bg-[#343432]';
    return (
      <div className="relative h-full overflow-hidden bg-ink">
        <video ref={videoRef} playsInline muted className="absolute inset-0 h-full w-full object-cover" />
        <div aria-hidden className="pointer-events-none absolute left-1/2 top-[44%] h-[232px] w-[232px] -translate-x-1/2 -translate-y-1/2">
          <span className="absolute left-0 top-0 h-8 w-8 border-l-2 border-t-2 border-cream" />
          <span className="absolute right-0 top-0 h-8 w-8 border-r-2 border-t-2 border-cream" />
          <span className="absolute bottom-0 left-0 h-8 w-8 border-b-2 border-l-2 border-cream" />
          <span className="absolute bottom-0 right-0 h-8 w-8 border-b-2 border-r-2 border-cream" />
        </div>
        <p className="absolute inset-x-0 top-[calc(44%+140px)] text-center text-sm text-cream/80">{starting ? t.cameraStarting : t.pointCamera}</p>
        <div className="absolute inset-x-0 bottom-0 flex gap-2.5 px-5 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-2">
          <button type="button" onClick={stopCamera} className={dark}>
            <BackIcon />
            {t.cancel}
          </button>
          <button type="button" onClick={() => fileRef.current?.click()} className={dark}>
            <UploadIcon />
            {t.uploadImageShort}
          </button>
        </div>
        {fileInput}
      </div>
    );
  }

  if (mode === 'paste') {
    return (
      <Screen
        center
        actions={
          <SecondaryButton onClick={() => setMode('home')}>
            <BackIcon />
            {t.back}
          </SecondaryButton>
        }
      >
        <form onSubmit={onPaste} className="space-y-3">
          <label htmlFor="paste-url" className="font-heading text-2xl">
            {t.pasteLink}
          </label>
          <input
            id="paste-url"
            type="text"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            autoFocus
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
            placeholder="https://…"
            className="h-[54px] w-full rounded-lg border border-line bg-card px-4 outline-none focus:border-accent"
          />
          <PrimaryButton submit>
            <CheckIcon />
            {t.check}
          </PrimaryButton>
        </form>
      </Screen>
    );
  }

  return (
    <div className="h-full overflow-y-auto overscroll-contain">
            <div className="flex min-h-full flex-col">
        <div className="flex flex-1 flex-col justify-center px-7 py-6">
          <div className="space-y-6 text-center">
            <Logo />
            <div className="space-y-2.5">
              <h1 className="mx-auto max-w-[300px] font-heading text-[43px] leading-[47px] tracking-[-0.027em]">{t.headline}</h1>
              <p className="text-sm text-muted">{t.neverOpen}</p>
            </div>
            <div className="space-y-2.5">
              <PrimaryButton onClick={startCamera}>
                <CameraIcon />
                {t.scanWithCamera}
              </PrimaryButton>
              <SecondaryButton onClick={() => fileRef.current?.click()}>
                <UploadIcon />
                {t.uploadImage}
              </SecondaryButton>
              <SecondaryButton onClick={() => setMode('paste')}>
                <LinkIcon />
                {t.pasteLink}
              </SecondaryButton>
            </div>
            {fileInput}
            {message && <p className="rounded-lg bg-warn-bg p-3 text-left text-sm text-warn">{message}</p>}
          </div>
        </div>
      </div>
    </div>
  );
}

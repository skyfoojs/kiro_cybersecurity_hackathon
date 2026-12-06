/** The tiny part of a CDP session we need. Keeps the API free of a Playwright dependency. */
export type CdpLike = {
  send(method: string, params?: Record<string, unknown>): Promise<unknown>;
  on(event: string, listener: (params: unknown) => void): void;
};

type ScreencastFrame = { data: string; sessionId: number };

function isFrame(p: unknown): p is ScreencastFrame {
  return (
    typeof p === 'object' &&
    p !== null &&
    typeof (p as ScreencastFrame).data === 'string' &&
    typeof (p as ScreencastFrame).sessionId === 'number'
  );
}

/**
 * CDP Page.startScreencast → JPEG frames → onFrame (the pipeline forwards them as WS `frame` events).
 * TODO: wire to the sandbox's CDP endpoint once pool.ts can start containers.
 */
export async function startScreencast(cdp: CdpLike, onFrame: (jpegBase64: string) => void): Promise<() => Promise<void>> {
  cdp.on('Page.screencastFrame', (p) => {
    if (!isFrame(p)) return;
    onFrame(p.data);
    void cdp.send('Page.screencastFrameAck', { sessionId: p.sessionId });
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 60, maxWidth: 390, maxHeight: 844, everyNthFrame: 2 });
  return async () => {
    await cdp.send('Page.stopScreencast');
  };
}

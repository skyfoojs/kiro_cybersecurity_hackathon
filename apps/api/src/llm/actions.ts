import { z } from 'zod';

/**
 * The only things the Inspector's agent loop may ask the sandbox to do. All READ-ONLY:
 * no goto, no typing, no clicking free-form elements. Served by the Vercel Sandbox browser over
 * stdin/stdout (`action` commands, see sandbox/run.ts startBrowser() and sandbox/browser-server.ts).
 */
export type SandboxActions = {
  scroll(direction: 'up' | 'down'): Promise<void>;
  /** A fresh JPEG of the current view, base64 without the data: prefix. */
  screenshot(): Promise<string>;
  /** Visible form inputs on the current view. */
  findInputs(): Promise<unknown>;
};

/** What Claude may ask for. Validated before anything reaches the sandbox. */
export const ScrollInput = z.object({ direction: z.enum(['up', 'down']) }).strict();

const MAX_SCREENSHOT_B64 = 3_000_000;
export const ScreenshotResult = z.string().max(MAX_SCREENSHOT_B64).regex(/^[A-Za-z0-9+/]+={0,2}$/);

/** Sandbox output is untrusted too: bound it before it goes back to the model. */
export const InputsResult = z
  .array(
    z.object({
      type: z.string().max(50),
      name: z.string().max(200),
      autocomplete: z.string().max(100),
    }),
  )
  .max(50);

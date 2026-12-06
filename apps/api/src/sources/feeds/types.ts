import { z } from 'zod';

/** One shared shape for every feed file. Every key is always present; unknown = null. */
export const FeedEntry = z
  .object({
    url: z.string().min(1),
    urlNorm: z.string().min(1),
    host: z.string().min(1),
    brand: z.string().nullable(),
    score: z.number().int().min(0).max(100).nullable(),
    firstSeen: z.string().nullable(),
  })
  .strict();
export type FeedEntry = z.infer<typeof FeedEntry>;

export const FeedFile = z
  .object({
    schemaVersion: z.literal(1),
    source: z.string().min(1),
    category: z.enum(['phishing', 'malware']),
    upstreamUrl: z.string(),
    license: z.string(),
    fetchedAt: z.string(),
    count: z.number().int().nonnegative(),
    entries: z.array(FeedEntry),
  })
  .strict()
  .refine((f) => f.count === f.entries.length, { message: 'count must equal entries.length' });
export type FeedFile = z.infer<typeof FeedFile>;

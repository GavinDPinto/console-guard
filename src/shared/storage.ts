import { sanitizeSettings } from './settings';
import type { Settings } from './types';

/**
 * chrome.storage.sync allows 8 KB per item and ~100 KB total, so the settings JSON is split
 * into chunks. A meta key records how many chunks make up the current version.
 */
export const META_KEY = 'cg_meta';
export const CHUNK_PREFIX = 'cg_chunk_';
/** Characters per chunk. Worst case (3-byte UTF-8 + JSON escaping) stays well under 8 KB. */
export const CHUNK_CHARS = 2000;
/** Leave headroom below chrome.storage.sync.QUOTA_BYTES (102400). */
export const MAX_TOTAL_BYTES = 96_000;

export interface StorageAreaLike {
  get(keys?: string | string[] | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
}

interface Meta {
  v: 1;
  chunks: number;
}

export class SettingsTooLargeError extends Error {
  constructor(public readonly bytes: number) {
    super(
      `Your configuration is ${Math.ceil(bytes / 1024)} KB, but Chrome sync storage allows about ${Math.floor(
        MAX_TOTAL_BYTES / 1024,
      )} KB. Remove some rules or combine IDs into fewer rules.`,
    );
  }
}

function isMeta(v: unknown): v is Meta {
  return (
    typeof v === 'object' &&
    v !== null &&
    (v as Meta).v === 1 &&
    Number.isInteger((v as Meta).chunks) &&
    (v as Meta).chunks >= 0 &&
    (v as Meta).chunks < 1000
  );
}

/** Loads settings. Missing, partial or corrupt data falls back to defaults rather than throwing. */
export async function loadSettings(area: StorageAreaLike): Promise<Settings> {
  const all = await area.get(null);
  const meta = all[META_KEY];
  if (!isMeta(meta)) return sanitizeSettings({}).settings;

  let json = '';
  for (let i = 0; i < meta.chunks; i++) {
    const chunk = all[`${CHUNK_PREFIX}${i}`];
    if (typeof chunk !== 'string') return sanitizeSettings({}).settings;
    json += chunk;
  }
  try {
    return sanitizeSettings(JSON.parse(json)).settings;
  } catch {
    return sanitizeSettings({}).settings;
  }
}

export async function saveSettings(area: StorageAreaLike, settings: Settings): Promise<void> {
  const json = JSON.stringify(settings);
  const bytes = new TextEncoder().encode(json).length;
  if (bytes > MAX_TOTAL_BYTES) throw new SettingsTooLargeError(bytes);

  const items: Record<string, unknown> = {};
  let count = 0;
  for (let i = 0; i < json.length; i += CHUNK_CHARS) {
    items[`${CHUNK_PREFIX}${count++}`] = json.slice(i, i + CHUNK_CHARS);
  }
  items[META_KEY] = { v: 1, chunks: count } satisfies Meta;

  const existing = await area.get(null);
  // Chunks and meta are written in one call so readers never see a mix of versions.
  await area.set(items);

  const stale = Object.keys(existing).filter(
    (k) => k.startsWith(CHUNK_PREFIX) && Number(k.slice(CHUNK_PREFIX.length)) >= count,
  );
  if (stale.length > 0) await area.remove(stale);
}

/** Whether a chrome.storage.onChanged payload touches our settings. */
export function isSettingsChange(changes: Record<string, unknown>): boolean {
  return Object.keys(changes).some((k) => k === META_KEY || k.startsWith(CHUNK_PREFIX));
}

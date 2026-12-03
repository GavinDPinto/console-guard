import { describe, expect, it } from 'vitest';
import { defaultSettings } from '../src/shared/settings';
import {
  CHUNK_PREFIX,
  META_KEY,
  SettingsTooLargeError,
  isSettingsChange,
  loadSettings,
  saveSettings,
  type StorageAreaLike,
} from '../src/shared/storage';
import type { Rule } from '../src/shared/types';

/** In-memory chrome.storage.sync with the per-item quota enforced. */
class FakeSync implements StorageAreaLike {
  data: Record<string, unknown> = {};
  setCalls = 0;
  async get(keys?: string | string[] | null) {
    if (keys == null) return structuredClone(this.data);
    const list = Array.isArray(keys) ? keys : [keys];
    return Object.fromEntries(list.filter((k) => k in this.data).map((k) => [k, structuredClone(this.data[k])]));
  }
  async set(items: Record<string, unknown>) {
    this.setCalls++;
    for (const [k, v] of Object.entries(items)) {
      const bytes = new TextEncoder().encode(k + JSON.stringify(v)).length;
      if (bytes > 8192) throw new Error(`QUOTA_BYTES_PER_ITEM exceeded by ${k} (${bytes})`);
    }
    Object.assign(this.data, structuredClone(items));
  }
  async remove(keys: string | string[]) {
    for (const k of Array.isArray(keys) ? keys : [keys]) delete this.data[k];
  }
}

const manyRules = (n: number, text = 'acme'): Rule[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `rule-${i}`,
    enabled: true,
    cloud: 'aws' as const,
    matchType: 'regex' as const,
    field: 'name' as const,
    pattern: `^${text}-${i}-(prod|production)$`,
    envId: 'prod',
    alias: `${text} account number ${i}`,
  }));

describe('settings storage', () => {
  it('returns defaults when nothing is stored', async () => {
    const area = new FakeSync();
    expect(await loadSettings(area)).toEqual(defaultSettings());
  });

  it('round-trips', async () => {
    const area = new FakeSync();
    const s = defaultSettings();
    s.banner.position = 'bottom';
    await saveSettings(area, s);
    expect(await loadSettings(area)).toEqual(s);
  });

  it('splits large configs into chunks under the per-item quota', async () => {
    const area = new FakeSync();
    const s = defaultSettings();
    s.rules = manyRules(150);
    await saveSettings(area, s);
    const meta = area.data[META_KEY] as { chunks: number };
    expect(meta.chunks).toBeGreaterThan(5);
    expect(await loadSettings(area)).toEqual(s);
  });

  it('handles multi-byte text without exceeding the quota', async () => {
    const area = new FakeSync();
    const s = defaultSettings();
    s.rules = manyRules(40, '本番環境');
    await saveSettings(area, s);
    expect(await loadSettings(area)).toEqual(s);
  });

  it('removes stale chunks when the config shrinks', async () => {
    const area = new FakeSync();
    const big = defaultSettings();
    big.rules = manyRules(150);
    await saveSettings(area, big);
    await saveSettings(area, defaultSettings());
    const chunkKeys = Object.keys(area.data).filter((k) => k.startsWith(CHUNK_PREFIX));
    expect(chunkKeys).toHaveLength((area.data[META_KEY] as { chunks: number }).chunks);
    expect(await loadSettings(area)).toEqual(defaultSettings());
  });

  it('writes chunks and meta in a single set() call', async () => {
    const area = new FakeSync();
    const s = defaultSettings();
    s.rules = manyRules(100);
    await saveSettings(area, s);
    expect(area.setCalls).toBe(1);
  });

  it('refuses configs that would not fit in sync storage', async () => {
    const area = new FakeSync();
    const s = defaultSettings();
    s.rules = manyRules(2000);
    await expect(saveSettings(area, s)).rejects.toBeInstanceOf(SettingsTooLargeError);
    expect(area.data).toEqual({});
  });

  it('falls back to defaults on missing or corrupt chunks', async () => {
    const area = new FakeSync();
    await saveSettings(area, defaultSettings());
    area.data[`${CHUNK_PREFIX}0`] = '{broken';
    expect(await loadSettings(area)).toEqual(defaultSettings());
    delete area.data[`${CHUNK_PREFIX}0`];
    expect(await loadSettings(area)).toEqual(defaultSettings());
    area.data[META_KEY] = { v: 1, chunks: -1 };
    expect(await loadSettings(area)).toEqual(defaultSettings());
  });

  it('recognizes settings changes', () => {
    expect(isSettingsChange({ [META_KEY]: {} })).toBe(true);
    expect(isSettingsChange({ [`${CHUNK_PREFIX}3`]: {} })).toBe(true);
    expect(isSettingsChange({ unrelated: {} })).toBe(false);
  });
});

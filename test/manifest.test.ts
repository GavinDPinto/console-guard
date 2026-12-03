import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- plain JS build helper
import { crc32, createZip } from '../scripts/zip.mjs';
import { DETECTORS } from '../src/detectors';

const manifest = JSON.parse(readFileSync(join(__dirname, '../src/manifest.json'), 'utf8'));

/** Chrome match-pattern host check (enough for the patterns we use). */
function hostMatches(pattern: string, host: string): boolean {
  const h = /^https:\/\/([^/]+)\//.exec(pattern)![1]!;
  if (h.startsWith('*.')) return host === h.slice(2) || host.endsWith(h.slice(1));
  return host === h;
}

describe('manifest', () => {
  it('is Manifest V3', () => {
    expect(manifest.manifest_version).toBe(3);
  });

  it('asks only for storage, with no host permissions', () => {
    expect(manifest.permissions).toEqual(['storage']);
    expect(manifest.host_permissions).toBeUndefined();
    expect(manifest.optional_permissions).toBeUndefined();
    expect(manifest.optional_host_permissions).toBeUndefined();
    expect(manifest.web_accessible_resources).toBeUndefined();
    expect(manifest.externally_connectable).toBeUndefined();
  });

  it('runs content scripts only on the three console domains', () => {
    const matches: string[] = manifest.content_scripts.flatMap((c: { matches: string[] }) => c.matches);
    expect(matches.sort()).toEqual([
      'https://*.console.aws.amazon.com/*',
      'https://*.portal.azure.com/*',
      'https://console.cloud.google.com/*',
    ]);
  });

  it('runs on every host a detector supports, and nowhere else', () => {
    const matches: string[] = manifest.content_scripts[0].matches;
    const hosts = [
      'console.aws.amazon.com',
      'us-east-1.console.aws.amazon.com',
      '111122223333-x7k2pq9a.us-east-1.console.aws.amazon.com',
      'console.cloud.google.com',
      'portal.azure.com',
      'ms.portal.azure.com',
    ];
    for (const host of hosts) {
      expect(matches.some((p) => hostMatches(p, host)), host).toBe(true);
      expect(DETECTORS.some((d) => d.matchesHost(host)), host).toBe(true);
    }
    for (const host of ['aws.amazon.com', 'signin.aws.amazon.com', 'cloud.google.com', 'azure.com', 'example.com']) {
      expect(matches.some((p) => hostMatches(p, host)), host).toBe(false);
    }
  });

  it('has a store-compliant description', () => {
    expect(manifest.description.length).toBeLessThanOrEqual(132);
  });

  it('does not loosen the default extension CSP', () => {
    expect(manifest.content_security_policy).toBeUndefined();
  });
});

describe('zip writer', () => {
  it('computes CRC-32', () => {
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926);
  });

  it('writes entries that can be read back', () => {
    const text = 'hello '.repeat(100);
    const zip: Buffer = createZip([
      { name: 'manifest.json', data: Buffer.from(text) },
      { name: 'icons/a.png', data: Buffer.from([1, 2, 3]) },
    ]);
    expect(zip.readUInt32LE(0)).toBe(0x04034b50);
    // End of central directory: 2 entries.
    const eocd = zip.length - 22;
    expect(zip.readUInt32LE(eocd)).toBe(0x06054b50);
    expect(zip.readUInt16LE(eocd + 10)).toBe(2);
    // First entry is deflated and round-trips.
    const nameLen = zip.readUInt16LE(26);
    const compressed = zip.readUInt32LE(18);
    expect(zip.readUInt16LE(8)).toBe(8);
    expect(zip.subarray(30, 30 + nameLen).toString()).toBe('manifest.json');
    expect(inflateRawSync(zip.subarray(30 + nameLen, 30 + nameLen + compressed)).toString()).toBe(text);
  });

  it('is deterministic', () => {
    const entries = [{ name: 'a.txt', data: Buffer.from('abc') }];
    expect(createZip(entries).equals(createZip(entries))).toBe(true);
  });
});

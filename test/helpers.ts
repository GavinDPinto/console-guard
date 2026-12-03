import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DetectContext } from '../src/detectors/types';
import { defaultSettings } from '../src/shared/settings';
import type { Identity, Settings } from '../src/shared/types';

const FIXTURES = join(__dirname, 'fixtures');

export interface Fixture extends DetectContext {
  html: string;
}

/** Loads a fixture and the URL/cookie declared in its header comments. */
export function loadFixture(name: string): Fixture {
  const html = readFileSync(join(FIXTURES, name), 'utf8');
  const url = /<!--\s*url:\s*(\S+)\s*-->/.exec(html)?.[1];
  if (!url) throw new Error(`${name} has no <!-- url: ... --> comment`);
  const cookie = /<!--\s*cookie:\s*(.*?)\s*-->/.exec(html)?.[1] ?? '';
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return { html, url: new URL(url), cookie, doc };
}

export function emptyContext(url: string, html = '<!doctype html><html><head></head><body></body></html>'): DetectContext {
  return { url: new URL(url), doc: new DOMParser().parseFromString(html, 'text/html'), cookie: '' };
}

export function identity(partial: Partial<Identity> & Pick<Identity, 'cloud'>): Identity {
  return { sources: [], ...partial };
}

export function settingsWith(patch: Partial<Settings> = {}): Settings {
  return { ...defaultSettings(), ...patch };
}

import type { CloudId, Identity } from '../shared/types';
import type { DetectContext, IdentityFields, Strategy } from './types';

const FIELDS: readonly (keyof IdentityFields)[] = [
  'accountId',
  'accountName',
  'role',
  'user',
  'directory',
  'directoryDomain',
];

/** Collapsed, trimmed text of an element, or undefined if there is none. */
export function textOf(el: Element | null | undefined): string | undefined {
  if (!el) return undefined;
  const t = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  return t.length > 0 ? t : undefined;
}

/** Text of the first matching element that has text. Invalid selectors are skipped. */
export function firstText(root: ParentNode, selectors: readonly string[]): string | undefined {
  for (const selector of selectors) {
    let el: Element | null = null;
    try {
      el = root.querySelector(selector);
    } catch {
      continue;
    }
    const t = textOf(el);
    if (t) return t;
  }
  return undefined;
}

export function firstAttr(root: ParentNode, selectors: readonly string[], attr: string): string | undefined {
  for (const selector of selectors) {
    try {
      const v = root.querySelector(selector)?.getAttribute(attr)?.trim();
      if (v) return v;
    } catch {
      /* invalid selector */
    }
  }
  return undefined;
}

export function readCookie(cookie: string, name: string): string | undefined {
  for (const part of cookie.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return undefined;
}

export function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function clean(fields: IdentityFields | null | undefined): IdentityFields {
  const out: IdentityFields = {};
  if (!fields) return out;
  for (const key of FIELDS) {
    const v = fields[key];
    if (typeof v === 'string') {
      const t = v.trim();
      if (t) out[key] = t.slice(0, 256);
    }
  }
  return out;
}

export interface RunOptions {
  /** Normalizes account IDs before comparing page vs shared signals. */
  normalizeId?: (id: string) => string;
}

/**
 * Runs each strategy in isolation (a throwing strategy is skipped), then merges the results:
 * page-scoped strategies first, in order, then shared ones. The first value found for a field
 * wins. A shared result whose account ID disagrees with the page's is discarded entirely.
 */
export function runStrategies(
  cloud: CloudId,
  strategies: readonly Strategy[],
  ctx: DetectContext,
  options: RunOptions = {},
): Identity | null {
  const norm = options.normalizeId ?? ((id: string) => id.toLowerCase());
  const results: { strategy: Strategy; fields: IdentityFields }[] = [];
  for (const strategy of strategies) {
    let fields: IdentityFields;
    try {
      fields = clean(strategy.run(ctx));
    } catch {
      continue;
    }
    if (Object.keys(fields).length > 0) results.push({ strategy, fields });
  }

  const ordered = [
    ...results.filter((r) => r.strategy.scope === 'page'),
    ...results.filter((r) => r.strategy.scope === 'shared'),
  ];

  const identity: Identity = { cloud, sources: [] };
  for (const { strategy, fields } of ordered) {
    if (
      strategy.scope === 'shared' &&
      identity.accountId &&
      fields.accountId &&
      norm(identity.accountId) !== norm(fields.accountId)
    ) {
      continue;
    }
    let contributed = false;
    for (const key of FIELDS) {
      if (identity[key] === undefined && fields[key] !== undefined) {
        identity[key] = fields[key];
        contributed = true;
      }
    }
    if (contributed) identity.sources.push(strategy.name);
  }
  return identity.sources.length > 0 ? identity : null;
}

import type { Environment, Identity, MatchField, Rule, Settings } from './types';

export interface MatchResult {
  rule: Rule;
  env: Environment;
  /** Rule alias, else the detected account name. */
  alias: string | null;
}

const MAX_VALUE_LENGTH = 512;
const regexCache = new Map<string, RegExp | Error>();

/** Compiles a user-supplied pattern (case-insensitive). Returns an Error instead of throwing. */
export function compilePattern(pattern: string): RegExp | Error {
  const cached = regexCache.get(pattern);
  if (cached) return cached;
  let result: RegExp | Error;
  try {
    result = new RegExp(pattern, 'i');
  } catch (err) {
    result = err instanceof Error ? err : new Error(String(err));
  }
  if (regexCache.size > 500) regexCache.clear();
  regexCache.set(pattern, result);
  return result;
}

/** The identity values a rule field looks at. */
export function fieldValues(identity: Identity, field: MatchField): string[] {
  const pick = (...values: (string | undefined)[]) =>
    values.filter((v): v is string => typeof v === 'string' && v.length > 0).map((v) => v.slice(0, MAX_VALUE_LENGTH));
  switch (field) {
    case 'id':
      return pick(identity.accountId);
    case 'name':
      return pick(identity.accountName);
    case 'role':
      return pick(identity.role, identity.user);
    case 'directory':
      return pick(identity.directory, identity.directoryDomain);
    case 'any':
      return pick(
        identity.accountId,
        identity.accountName,
        identity.role,
        identity.user,
        identity.directory,
        identity.directoryDomain,
      );
  }
}

const NUMERIC_ID = /^[\d\s-]+$/;

/** Normalizes a value for exact comparison: trimmed, lowercase, and "1234-5678-9012" == "123456789012". */
export function normalizeExact(value: string): string {
  const v = value.trim().toLowerCase();
  return NUMERIC_ID.test(v) ? v.replace(/[\s-]/g, '') : v;
}

/** Splits an exact-match pattern into its values (comma or newline separated). */
export function exactValues(pattern: string): string[] {
  return pattern
    .split(/[,\n\r]+/)
    .map(normalizeExact)
    .filter((v) => v.length > 0);
}

export function ruleMatches(rule: Rule, identity: Identity): boolean {
  if (!rule.enabled) return false;
  if (rule.cloud !== 'any' && rule.cloud !== identity.cloud) return false;
  const values = fieldValues(identity, rule.field);
  if (values.length === 0) return false;

  if (rule.matchType === 'exact') {
    const wanted = new Set(exactValues(rule.pattern));
    return values.some((v) => wanted.has(normalizeExact(v)));
  }

  const re = compilePattern(rule.pattern);
  if (re instanceof Error) return false;
  return values.some((v) => {
    re.lastIndex = 0;
    return re.test(v);
  });
}

/** First enabled rule (in list order) that matches and points at an existing environment. */
export function resolveEnvironment(settings: Settings, identity: Identity | null): MatchResult | null {
  if (!identity) return null;
  for (const rule of settings.rules) {
    if (!ruleMatches(rule, identity)) continue;
    const env = settings.environments.find((e) => e.id === rule.envId);
    if (!env) continue;
    const alias = rule.alias?.trim() || identity.accountName || null;
    return { rule, env, alias };
  }
  return null;
}

/** Returns an error message for an invalid rule, or null if it's fine. */
export function validateRule(rule: Rule, envIds: ReadonlySet<string>): string | null {
  if (!rule.pattern.trim()) return 'Pattern is empty.';
  if (rule.pattern.length > 2000) return 'Pattern is longer than 2000 characters.';
  if (rule.matchType === 'regex') {
    const re = compilePattern(rule.pattern);
    if (re instanceof Error) return `Invalid regular expression: ${re.message}`;
  } else if (exactValues(rule.pattern).length === 0) {
    return 'Pattern has no values.';
  }
  if (!envIds.has(rule.envId)) return `Unknown environment "${rule.envId}".`;
  return null;
}

/** Text for the toolbar badge (max 4 characters). */
export function badgeText(env: Environment): string {
  const source = env.badge?.trim() || env.label.trim();
  return Array.from(source).slice(0, 4).join('').toUpperCase();
}

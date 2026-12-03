import { normalizeHex } from './color';
import { validateRule } from './rules';
import {
  CLOUDS,
  type CloudId,
  type CloudSettings,
  type Environment,
  type MatchField,
  type MatchType,
  type Rule,
  type Settings,
} from './types';

export const EXPORT_FORMAT = 'console-guard';
export const EXPORT_VERSION = 1;

export const DEFAULT_DESTRUCTIVE_WORDS = ['delete', 'terminate', 'destroy', 'remove'];

/** Word-boundary helper used by the starter rules: matches "acme-prod", "prod_eu", "PROD" but not "product". */
const word = (alts: string) => `(^|[^a-z0-9])(${alts})([^a-z0-9]|$)`;

export function defaultSettings(): Settings {
  const cloud = (): CloudSettings => ({
    enabled: true,
    banner: true,
    headerTint: true,
    confirmMode: true,
    badge: true,
  });
  return {
    version: 1,
    environments: [
      { id: 'prod', label: 'PROD', color: '#d32f2f', badge: 'PROD', confirmDestructive: true, frame: true },
      { id: 'staging', label: 'STAGING', color: '#f59e0b', badge: 'STG', confirmDestructive: false, frame: false },
      { id: 'dev', label: 'DEV', color: '#16a34a', badge: 'DEV', confirmDestructive: false, frame: false },
    ],
    rules: [
      {
        id: 'starter-prod',
        enabled: true,
        cloud: 'any',
        matchType: 'regex',
        field: 'any',
        pattern: word('prod|production|prd'),
        envId: 'prod',
      },
      {
        id: 'starter-staging',
        enabled: true,
        cloud: 'any',
        matchType: 'regex',
        field: 'any',
        pattern: word('staging|stage|stg|preprod|uat'),
        envId: 'staging',
      },
      {
        id: 'starter-dev',
        enabled: true,
        cloud: 'any',
        matchType: 'regex',
        field: 'any',
        pattern: word('dev|development|sandbox|test'),
        envId: 'dev',
      },
    ],
    clouds: { aws: cloud(), gcp: cloud(), azure: cloud() },
    banner: { position: 'top', showUnmatched: true, reserveSpace: false },
    confirm: { words: [...DEFAULT_DESTRUCTIVE_WORDS], requireTyping: false },
  };
}

export function newId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${rand}`;
}

const ENV_ID = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const MATCH_TYPES: readonly MatchType[] = ['exact', 'regex'];
const MATCH_FIELDS: readonly MatchField[] = ['id', 'name', 'role', 'directory', 'any'];

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);

export function slugify(label: string): string {
  return (
    label
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'env'
  );
}

function sanitizeEnvironment(raw: unknown, index: number, errors: string[]): Environment | null {
  const where = `environments[${index}]`;
  if (!isObj(raw)) {
    errors.push(`${where}: must be an object.`);
    return null;
  }
  const label = str(raw.label)?.trim();
  if (!label) {
    errors.push(`${where}: "label" is required.`);
    return null;
  }
  if (label.length > 32) {
    errors.push(`${where}: "label" must be 32 characters or fewer.`);
    return null;
  }
  const id = str(raw.id)?.trim() || slugify(label);
  if (!ENV_ID.test(id)) {
    errors.push(`${where}: "id" must be lowercase letters, digits, "-" or "_" (max 32).`);
    return null;
  }
  const color = normalizeHex(str(raw.color) ?? '');
  if (!color) {
    errors.push(`${where} (${id}): "color" must be a hex color like #d32f2f.`);
    return null;
  }
  const badge = str(raw.badge)?.trim();
  if (badge && Array.from(badge).length > 4) {
    errors.push(`${where} (${id}): "badge" must be 4 characters or fewer.`);
    return null;
  }
  return {
    id,
    label,
    color,
    ...(badge ? { badge } : {}),
    confirmDestructive: bool(raw.confirmDestructive, false),
    frame: bool(raw.frame, false),
  };
}

function sanitizeRule(raw: unknown, index: number, envIds: ReadonlySet<string>, errors: string[]): Rule | null {
  const where = `rules[${index}]`;
  if (!isObj(raw)) {
    errors.push(`${where}: must be an object.`);
    return null;
  }
  const cloud = str(raw.cloud) ?? 'any';
  if (cloud !== 'any' && !CLOUDS.includes(cloud as CloudId)) {
    errors.push(`${where}: "cloud" must be one of any, ${CLOUDS.join(', ')}.`);
    return null;
  }
  const matchType = (str(raw.matchType) ?? 'exact') as MatchType;
  if (!MATCH_TYPES.includes(matchType)) {
    errors.push(`${where}: "matchType" must be "exact" or "regex".`);
    return null;
  }
  const field = (str(raw.field) ?? (matchType === 'exact' ? 'id' : 'any')) as MatchField;
  if (!MATCH_FIELDS.includes(field)) {
    errors.push(`${where}: "field" must be one of ${MATCH_FIELDS.join(', ')}.`);
    return null;
  }
  const alias = str(raw.alias)?.trim();
  const rule: Rule = {
    id: str(raw.id)?.trim() || newId('rule'),
    enabled: bool(raw.enabled, true),
    cloud: cloud as Rule['cloud'],
    matchType,
    field,
    pattern: str(raw.pattern) ?? '',
    envId: str(raw.envId)?.trim() ?? '',
    ...(alias ? { alias: alias.slice(0, 64) } : {}),
  };
  const problem = validateRule(rule, envIds);
  if (problem) {
    errors.push(`${where}: ${problem}`);
    return null;
  }
  return rule;
}

/**
 * Turns untrusted data (from storage or an imported file) into valid Settings.
 * Missing sections fall back to defaults; invalid entries are dropped and reported in `errors`.
 */
export function sanitizeSettings(raw: unknown): { settings: Settings; errors: string[] } {
  const defaults = defaultSettings();
  const errors: string[] = [];
  if (!isObj(raw)) return { settings: defaults, errors: ['Settings must be a JSON object.'] };

  let environments = defaults.environments;
  if (raw.environments !== undefined) {
    if (!Array.isArray(raw.environments)) {
      errors.push('"environments" must be an array.');
    } else {
      environments = [];
      const seen = new Set<string>();
      raw.environments.forEach((e, i) => {
        const env = sanitizeEnvironment(e, i, errors);
        if (!env) return;
        if (seen.has(env.id)) {
          errors.push(`environments[${i}]: duplicate id "${env.id}".`);
          return;
        }
        seen.add(env.id);
        environments.push(env);
      });
    }
  }

  const envIds = new Set(environments.map((e) => e.id));
  let rules = defaults.rules.filter((r) => envIds.has(r.envId));
  if (raw.rules !== undefined) {
    if (!Array.isArray(raw.rules)) {
      errors.push('"rules" must be an array.');
    } else {
      rules = [];
      const seen = new Set<string>();
      raw.rules.forEach((r, i) => {
        const rule = sanitizeRule(r, i, envIds, errors);
        if (!rule) return;
        if (seen.has(rule.id)) rule.id = newId('rule');
        seen.add(rule.id);
        rules.push(rule);
      });
    }
  }

  const clouds = defaults.clouds;
  if (isObj(raw.clouds)) {
    for (const cloud of CLOUDS) {
      const c = raw.clouds[cloud];
      if (!isObj(c)) continue;
      const d = clouds[cloud];
      clouds[cloud] = {
        enabled: bool(c.enabled, d.enabled),
        banner: bool(c.banner, d.banner),
        headerTint: bool(c.headerTint, d.headerTint),
        confirmMode: bool(c.confirmMode, d.confirmMode),
        badge: bool(c.badge, d.badge),
      };
    }
  }

  const banner = defaults.banner;
  if (isObj(raw.banner)) {
    if (raw.banner.position === 'top' || raw.banner.position === 'bottom') banner.position = raw.banner.position;
    banner.showUnmatched = bool(raw.banner.showUnmatched, banner.showUnmatched);
    banner.reserveSpace = bool(raw.banner.reserveSpace, banner.reserveSpace);
  }

  const confirm = defaults.confirm;
  if (isObj(raw.confirm)) {
    if (Array.isArray(raw.confirm.words)) {
      confirm.words = raw.confirm.words
        .filter((w): w is string => typeof w === 'string')
        .map((w) => w.trim())
        .filter((w) => w.length > 0 && w.length <= 40)
        .slice(0, 50);
    }
    confirm.requireTyping = bool(raw.confirm.requireTyping, confirm.requireTyping);
  }

  return { settings: { version: 1, environments, rules, clouds, banner, confirm }, errors };
}

/** JSON that teams can commit to a repo and share. */
export function exportSettings(settings: Settings, now = new Date()): string {
  const { version: _v, ...rest } = settings;
  return `${JSON.stringify({ format: EXPORT_FORMAT, version: EXPORT_VERSION, exportedAt: now.toISOString(), ...rest }, null, 2)}\n`;
}

export type ImportMode = 'replace' | 'merge';

export type ImportResult =
  | { ok: true; settings: Settings; summary: string }
  | { ok: false; errors: string[] };

function rawRuleKey(r: unknown): string | null {
  if (!isObj(r)) return null;
  const matchType = str(r.matchType) ?? 'exact';
  const field = str(r.field) ?? (matchType === 'exact' ? 'id' : 'any');
  return [str(r.cloud) ?? 'any', matchType, field, (str(r.pattern) ?? '').trim().toLowerCase()].join('\u0000');
}

/** Imported rules replace existing rules with the same id or the same matcher; the rest are appended. */
function mergeRules(existing: readonly Rule[], incoming: readonly unknown[]): unknown[] {
  const merged: unknown[] = [...existing];
  for (const rule of incoming) {
    const id = isObj(rule) ? str(rule.id) : undefined;
    const key = rawRuleKey(rule);
    const idx = merged.findIndex(
      (r) => (id !== undefined && isObj(r) && r.id === id) || (key !== null && rawRuleKey(r) === key),
    );
    if (idx >= 0) merged[idx] = rule;
    else merged.push(rule);
  }
  return merged;
}

/**
 * Parses an exported config. Imports are all-or-nothing: any invalid entry rejects the file
 * so a team never ends up with half of a shared config.
 */
export function importSettings(text: string, current: Settings, mode: ImportMode): ImportResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    return { ok: false, errors: [`Not valid JSON: ${err instanceof Error ? err.message : String(err)}`] };
  }
  if (!isObj(raw)) return { ok: false, errors: ['The file must contain a JSON object.'] };
  if (raw.format !== undefined && raw.format !== EXPORT_FORMAT) {
    return { ok: false, errors: [`Unknown format "${String(raw.format)}" (expected "${EXPORT_FORMAT}").`] };
  }
  if (typeof raw.version === 'number' && raw.version > EXPORT_VERSION) {
    return { ok: false, errors: [`This file is version ${raw.version}; update Console Guard to import it.`] };
  }
  if (raw.environments === undefined && raw.rules === undefined) {
    return { ok: false, errors: ['The file has no "environments" or "rules".'] };
  }

  // Environments referenced by imported rules may already exist locally (merge mode).
  const importedEnvs = Array.isArray(raw.environments) ? raw.environments : [];
  const candidate: Obj = {
    ...current,
    ...(raw.clouds !== undefined ? { clouds: raw.clouds } : {}),
    ...(raw.banner !== undefined ? { banner: raw.banner } : {}),
    ...(raw.confirm !== undefined ? { confirm: raw.confirm } : {}),
  };

  if (mode === 'replace') {
    candidate.environments = raw.environments ?? current.environments;
    candidate.rules = raw.rules ?? [];
  } else {
    const byId = new Map<string, unknown>(current.environments.map((e) => [e.id, e]));
    importedEnvs.forEach((e) => {
      const id = isObj(e) ? str(e.id) ?? (str(e.label) ? slugify(str(e.label)!) : undefined) : undefined;
      byId.set(id ?? newId('env'), e);
    });
    candidate.environments = [...byId.values()];
    candidate.rules = mergeRules(current.rules, Array.isArray(raw.rules) ? raw.rules : []);
  }

  const { settings, errors } = sanitizeSettings(candidate);
  if (errors.length > 0) return { ok: false, errors };

  const envCount = importedEnvs.length;
  const ruleCount = Array.isArray(raw.rules) ? raw.rules.length : 0;
  return {
    ok: true,
    settings,
    summary: `${mode === 'replace' ? 'Replaced with' : 'Merged'} ${envCount} environment(s) and ${ruleCount} rule(s).`,
  };
}

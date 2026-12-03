import { describe, expect, it } from 'vitest';
import {
  badgeText,
  compilePattern,
  exactValues,
  fieldValues,
  normalizeExact,
  resolveEnvironment,
  ruleMatches,
  validateRule,
} from '../src/shared/rules';
import { defaultSettings } from '../src/shared/settings';
import type { Rule, Settings } from '../src/shared/types';
import { identity } from './helpers';

const rule = (partial: Partial<Rule>): Rule => ({
  id: 'r',
  enabled: true,
  cloud: 'any',
  matchType: 'exact',
  field: 'id',
  pattern: '',
  envId: 'prod',
  ...partial,
});

const awsProd = identity({
  cloud: 'aws',
  accountId: '123456789012',
  accountName: 'acme-prod',
  role: 'AdministratorAccess',
  user: 'jane@example.com',
});

describe('exact matching', () => {
  it('normalizes numeric IDs and case', () => {
    expect(normalizeExact(' 1234-5678-9012 ')).toBe('123456789012');
    expect(normalizeExact('Acme-Prod')).toBe('acme-prod');
    expect(normalizeExact('my-project-1')).toBe('my-project-1');
  });

  it('splits on commas and new lines', () => {
    expect(exactValues('1234-5678-9012, 210987654321\nacme-prod\r\n,,')).toEqual(['123456789012', '210987654321', 'acme-prod']);
  });

  it('matches AWS account IDs written with dashes', () => {
    expect(ruleMatches(rule({ pattern: '1234-5678-9012' }), awsProd)).toBe(true);
    expect(ruleMatches(rule({ pattern: '111111111111, 123456789012' }), awsProd)).toBe(true);
    expect(ruleMatches(rule({ pattern: '111111111111' }), awsProd)).toBe(false);
  });

  it('does not do substring matches', () => {
    expect(ruleMatches(rule({ pattern: '12345678901' }), awsProd)).toBe(false);
    expect(ruleMatches(rule({ field: 'name', pattern: 'acme' }), awsProd)).toBe(false);
    expect(ruleMatches(rule({ field: 'name', pattern: 'ACME-PROD' }), awsProd)).toBe(true);
  });

  it('matches Azure subscription IDs case-insensitively', () => {
    const az = identity({ cloud: 'azure', accountId: '3f2504e0-4f89-11d3-9a0c-0305e82c3301' });
    expect(ruleMatches(rule({ pattern: '3F2504E0-4F89-11D3-9A0C-0305E82C3301' }), az)).toBe(true);
  });
});

describe('regex matching', () => {
  it('is case-insensitive', () => {
    expect(ruleMatches(rule({ matchType: 'regex', field: 'name', pattern: '-PROD$' }), awsProd)).toBe(true);
  });

  it('only looks at the selected field', () => {
    expect(ruleMatches(rule({ matchType: 'regex', field: 'role', pattern: '^Admin' }), awsProd)).toBe(true);
    expect(ruleMatches(rule({ matchType: 'regex', field: 'name', pattern: '^Admin' }), awsProd)).toBe(false);
    expect(ruleMatches(rule({ matchType: 'regex', field: 'any', pattern: '^Admin' }), awsProd)).toBe(true);
  });

  it('role field also covers the user/session name', () => {
    expect(ruleMatches(rule({ matchType: 'regex', field: 'role', pattern: '@example\\.com$' }), awsProd)).toBe(true);
  });

  it('directory field covers both the display name and the tenant domain', () => {
    const az = identity({ cloud: 'azure', directory: 'CONTOSO', directoryDomain: 'contoso.onmicrosoft.com' });
    expect(ruleMatches(rule({ matchType: 'regex', field: 'directory', pattern: '^contoso$' }), az)).toBe(true);
    expect(ruleMatches(rule({ matchType: 'regex', field: 'directory', pattern: 'onmicrosoft' }), az)).toBe(true);
  });

  it('never matches with an invalid pattern', () => {
    expect(compilePattern('(unclosed')).toBeInstanceOf(Error);
    expect(ruleMatches(rule({ matchType: 'regex', field: 'any', pattern: '(unclosed' }), awsProd)).toBe(false);
  });

  it('does not match when the field is missing', () => {
    expect(ruleMatches(rule({ matchType: 'regex', field: 'directory', pattern: '.*' }), awsProd)).toBe(false);
  });
});

describe('rule filters', () => {
  it('respects the cloud filter', () => {
    expect(ruleMatches(rule({ cloud: 'gcp', pattern: '123456789012' }), awsProd)).toBe(false);
    expect(ruleMatches(rule({ cloud: 'aws', pattern: '123456789012' }), awsProd)).toBe(true);
  });

  it('skips disabled rules', () => {
    expect(ruleMatches(rule({ enabled: false, pattern: '123456789012' }), awsProd)).toBe(false);
  });
});

describe('resolveEnvironment', () => {
  const settings = (rules: Rule[]): Settings => ({ ...defaultSettings(), rules });

  it('returns the first matching rule in order', () => {
    const s = settings([
      rule({ id: 'a', pattern: '999999999999', envId: 'dev' }),
      rule({ id: 'b', pattern: '123456789012', envId: 'staging' }),
      rule({ id: 'c', matchType: 'regex', field: 'any', pattern: 'prod', envId: 'prod' }),
    ]);
    const match = resolveEnvironment(s, awsProd);
    expect(match?.rule.id).toBe('b');
    expect(match?.env.id).toBe('staging');
  });

  it('uses the rule alias, then the detected name', () => {
    const s = settings([rule({ pattern: '123456789012', alias: 'Payments (prod)' })]);
    expect(resolveEnvironment(s, awsProd)?.alias).toBe('Payments (prod)');
    const s2 = settings([rule({ pattern: '123456789012' })]);
    expect(resolveEnvironment(s2, awsProd)?.alias).toBe('acme-prod');
  });

  it('skips rules pointing at a deleted environment', () => {
    const s = settings([rule({ id: 'gone', pattern: '123456789012', envId: 'nope' }), rule({ id: 'ok', pattern: '123456789012', envId: 'dev' })]);
    expect(resolveEnvironment(s, awsProd)?.rule.id).toBe('ok');
  });

  it('returns null without an identity or a match', () => {
    expect(resolveEnvironment(settings([]), awsProd)).toBeNull();
    expect(resolveEnvironment(defaultSettings(), null)).toBeNull();
  });

  describe('starter rules', () => {
    const s = defaultSettings();
    const envFor = (partial: Parameters<typeof identity>[0]) => resolveEnvironment(s, identity(partial))?.env.id ?? null;

    it.each([
      ['acme-prod', 'prod'],
      ['payments-production-eu', 'prod'],
      ['PRD_core', 'prod'],
      ['acme-staging', 'staging'],
      ['web-stg', 'staging'],
      ['shop-uat-2', 'staging'],
      ['acme-dev', 'dev'],
      ['jane-sandbox', 'dev'],
      ['product-analytics', null],
      ['devops-tools', null],
      ['latest-build', null],
    ])('%s -> %s', (name, env) => {
      expect(envFor({ cloud: 'gcp', accountId: name })).toBe(env);
    });

    it('can match on the AWS alias', () => {
      expect(envFor({ cloud: 'aws', accountId: '123456789012', accountName: 'acme-prod' })).toBe('prod');
    });
  });
});

describe('fieldValues', () => {
  it('drops empty values and truncates long ones', () => {
    const long = 'x'.repeat(2000);
    const values = fieldValues(identity({ cloud: 'aws', accountName: long, role: '' }), 'any');
    expect(values).toHaveLength(1);
    expect(values[0]).toHaveLength(512);
  });
});

describe('validateRule', () => {
  const envs = new Set(['prod']);
  it('accepts valid rules', () => {
    expect(validateRule(rule({ pattern: '123456789012' }), envs)).toBeNull();
    expect(validateRule(rule({ matchType: 'regex', pattern: '^a' }), envs)).toBeNull();
  });
  it('reports problems', () => {
    expect(validateRule(rule({ pattern: '  ' }), envs)).toMatch(/empty/);
    expect(validateRule(rule({ pattern: ',,' }), envs)).toMatch(/no values/);
    expect(validateRule(rule({ matchType: 'regex', pattern: '[' }), envs)).toMatch(/Invalid regular expression/);
    expect(validateRule(rule({ pattern: 'x', envId: 'missing' }), envs)).toMatch(/Unknown environment/);
  });
});

describe('badgeText', () => {
  it('uses the badge, else the label, max 4 chars, uppercase', () => {
    expect(badgeText({ id: 'p', label: 'production', color: '#000000', confirmDestructive: false, frame: false })).toBe('PROD');
    expect(badgeText({ id: 'p', label: 'production', badge: 'p!', color: '#000000', confirmDestructive: false, frame: false })).toBe('P!');
  });
});

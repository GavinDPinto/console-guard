import { describe, expect, it } from 'vitest';
import { contrastRatio, mix, normalizeHex, textColorFor } from '../src/shared/color';
import { defaultSettings, exportSettings, importSettings, sanitizeSettings } from '../src/shared/settings';
import type { Settings } from '../src/shared/types';

describe('defaultSettings', () => {
  it('is valid and round-trips through sanitize unchanged', () => {
    const d = defaultSettings();
    const { settings, errors } = sanitizeSettings(JSON.parse(JSON.stringify(d)));
    expect(errors).toEqual([]);
    expect(settings).toEqual(d);
  });

  it('returns a fresh copy each time', () => {
    const a = defaultSettings();
    a.environments[0]!.label = 'changed';
    expect(defaultSettings().environments[0]!.label).toBe('PROD');
  });
});

describe('sanitizeSettings', () => {
  it('fills missing sections with defaults', () => {
    const { settings, errors } = sanitizeSettings({ banner: { position: 'bottom' } });
    expect(errors).toEqual([]);
    expect(settings.banner).toEqual({ position: 'bottom', showUnmatched: true, reserveSpace: false });
    expect(settings.environments).toHaveLength(3);
  });

  it('drops invalid entries and reports them', () => {
    const { settings, errors } = sanitizeSettings({
      environments: [
        { id: 'prod', label: 'PROD', color: '#f00' },
        { id: 'Bad Id', label: 'x', color: '#000000' },
        { label: 'no color' },
        { id: 'prod', label: 'dup', color: '#000000' },
      ],
      rules: [
        { pattern: '123456789012', envId: 'prod' },
        { matchType: 'regex', pattern: '(', envId: 'prod' },
        { pattern: 'x', envId: 'unknown' },
        { cloud: 'oracle', pattern: 'x', envId: 'prod' },
        'nonsense',
      ],
    });
    expect(settings.environments).toEqual([
      { id: 'prod', label: 'PROD', color: '#ff0000', confirmDestructive: false, frame: false },
    ]);
    expect(settings.rules).toHaveLength(1);
    expect(settings.rules[0]).toMatchObject({ cloud: 'any', matchType: 'exact', field: 'id', enabled: true, envId: 'prod' });
    expect(errors).toHaveLength(7);
  });

  it('derives an environment id from its label', () => {
    const { settings } = sanitizeSettings({ environments: [{ label: 'Pre Prod', color: '#123456' }], rules: [] });
    expect(settings.environments[0]!.id).toBe('pre-prod');
  });

  it('defaults the field to "any" for regex rules', () => {
    const { settings } = sanitizeSettings({ rules: [{ matchType: 'regex', pattern: 'x', envId: 'dev' }] });
    expect(settings.rules[0]!.field).toBe('any');
  });

  it('cleans destructive words', () => {
    const { settings } = sanitizeSettings({ confirm: { words: [' delete ', '', 5, 'x'.repeat(41)], requireTyping: true } });
    expect(settings.confirm).toEqual({ words: ['delete'], requireTyping: true });
  });

  it('rejects non-objects', () => {
    expect(sanitizeSettings(null).errors).toHaveLength(1);
    expect(sanitizeSettings([]).errors).toHaveLength(1);
  });
});

describe('export / import', () => {
  const custom = (): Settings => {
    const s = defaultSettings();
    s.rules = [
      { id: 'payments', enabled: true, cloud: 'aws', matchType: 'exact', field: 'id', pattern: '123456789012', envId: 'prod', alias: 'Payments' },
    ];
    s.clouds.azure.confirmMode = false;
    return s;
  };

  it('round-trips', () => {
    const text = exportSettings(custom(), new Date('2026-01-01T00:00:00Z'));
    const parsed = JSON.parse(text);
    expect(parsed.format).toBe('console-guard');
    expect(parsed.version).toBe(1);
    expect(parsed.exportedAt).toBe('2026-01-01T00:00:00.000Z');
    const result = importSettings(text, defaultSettings(), 'replace');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.settings).toEqual(custom());
  });

  it('replace drops existing rules', () => {
    const current = custom();
    const result = importSettings(JSON.stringify({ rules: [{ pattern: 'acme-dev', field: 'name', envId: 'dev' }] }), current, 'replace');
    expect(result.ok && result.settings.rules.map((r) => r.pattern)).toEqual(['acme-dev']);
  });

  it('merge appends new rules and updates matching ones', () => {
    const current = custom();
    const file = {
      environments: [{ id: 'dr', label: 'DR', color: '#7c3aed' }],
      rules: [
        { id: 'other', pattern: '123456789012', envId: 'staging', cloud: 'aws' }, // same matcher as "payments"
        { pattern: '999999999999', envId: 'dr' },
      ],
    };
    const result = importSettings(JSON.stringify(file), current, 'merge');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.settings.environments.map((e) => e.id)).toEqual(['prod', 'staging', 'dev', 'dr']);
    expect(result.settings.rules.map((r) => [r.pattern, r.envId])).toEqual([
      ['123456789012', 'staging'],
      ['999999999999', 'dr'],
    ]);
    expect(result.summary).toMatch(/Merged 1 environment\(s\) and 2 rule\(s\)/);
    // Untouched sections are kept.
    expect(result.settings.clouds.azure.confirmMode).toBe(false);
  });

  it('merge replaces a rule with the same id', () => {
    const current = custom();
    const result = importSettings(JSON.stringify({ rules: [{ id: 'payments', pattern: '210987654321', envId: 'prod' }] }), current, 'merge');
    expect(result.ok && result.settings.rules.map((r) => r.pattern)).toEqual(['210987654321']);
  });

  it('merge can override an existing environment', () => {
    const result = importSettings(JSON.stringify({ environments: [{ id: 'prod', label: 'LIVE', color: '#000000' }] }), defaultSettings(), 'merge');
    expect(result.ok && result.settings.environments.find((e) => e.id === 'prod')?.label).toBe('LIVE');
  });

  it('is all-or-nothing', () => {
    const result = importSettings(
      JSON.stringify({ rules: [{ pattern: '1', envId: 'prod' }, { matchType: 'regex', pattern: '(', envId: 'prod' }] }),
      defaultSettings(),
      'merge',
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.join()).toMatch(/Invalid regular expression/);
  });

  it.each([
    ['not json', /Not valid JSON/],
    ['[]', /JSON object/],
    ['{"format":"something-else","rules":[]}', /Unknown format/],
    ['{"version":99,"rules":[]}', /update Console Guard/],
    ['{"banner":{}}', /no "environments" or "rules"/],
  ])('rejects %s', (text, message) => {
    const result = importSettings(text, defaultSettings(), 'replace');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0]).toMatch(message);
  });
});

describe('color helpers', () => {
  it('normalizes hex colors', () => {
    expect(normalizeHex('#ABC')).toBe('#aabbcc');
    expect(normalizeHex(' #D32F2F ')).toBe('#d32f2f');
    expect(normalizeHex('red')).toBeNull();
  });

  it('picks a readable text color', () => {
    expect(textColorFor('#d32f2f')).toBe('#ffffff');
    expect(textColorFor('#f59e0b')).toBe('#000000');
    expect(textColorFor('#16a34a')).toBe('#000000');
    for (const env of defaultSettings().environments) {
      expect(contrastRatio(env.color, textColorFor(env.color))).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('mixes colors', () => {
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(mix('#d32f2f', '#000000', 0)).toBe('#d32f2f');
  });
});

describe('examples/team-config.json', () => {
  it('imports cleanly and classifies accounts as documented', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { resolveEnvironment } = await import('../src/shared/rules');
    const text = readFileSync(join(__dirname, '../examples/team-config.json'), 'utf8');
    const result = importSettings(text, defaultSettings(), 'replace');
    expect(result.ok, result.ok ? '' : result.errors.join('\n')).toBe(true);
    if (!result.ok) return;
    const s = result.settings;
    const env = (i: Parameters<typeof resolveEnvironment>[1]) => resolveEnvironment(s, i)?.env.id;
    expect(env({ cloud: 'aws', accountId: '111122223333', sources: [] })).toBe('prod');
    expect(env({ cloud: 'aws', accountId: '777788889999', sources: [] })).toBe('security');
    expect(env({ cloud: 'aws', accountId: '000000000000', role: 'ReadOnlyAccess', sources: [] })).toBe('staging');
    expect(env({ cloud: 'gcp', accountId: 'acme-payments-prod-2', sources: [] })).toBe('prod');
    expect(env({ cloud: 'azure', directory: 'CONTOSO DEV', sources: [] })).toBe('dev');
    expect(s.confirm.requireTyping).toBe(true);
  });
});

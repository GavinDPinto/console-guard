import { normalizeHex, textColorFor } from '../shared/color';
import { resolveEnvironment, validateRule } from '../shared/rules';
import { defaultSettings, exportSettings, importSettings, newId, slugify, type ImportMode } from '../shared/settings';
import { isSettingsChange, loadSettings, saveSettings } from '../shared/storage';
import {
  CLOUD_LABELS,
  CLOUDS,
  type CloudId,
  type CloudSettings,
  type Environment,
  type Identity,
  type MatchField,
  type Rule,
  type Settings,
} from '../shared/types';

// ---------- tiny DOM helper ----------

type Child = Node | string | null | undefined | false;
function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<Omit<HTMLElementTagNameMap[K], 'style'>> & { dataset?: Record<string, string> } = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const { dataset, ...rest } = props;
  const el = Object.assign(document.createElement(tag), rest);
  if (dataset) Object.assign(el.dataset, dataset);
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

// ---------- state ----------

let saved: Settings = defaultSettings();
let draft: Settings = clone(saved);
const isDirty = () => JSON.stringify(saved) !== JSON.stringify(draft);

const FIELD_LABELS: Record<MatchField, string> = {
  id: 'ID',
  name: 'Name / alias',
  role: 'Role / user',
  directory: 'Directory / org',
  any: 'Any field',
};

const CLOUD_FEATURES: { key: keyof CloudSettings; label: string }[] = [
  { key: 'enabled', label: 'Enabled' },
  { key: 'banner', label: 'Banner' },
  { key: 'headerTint', label: 'Header tint' },
  { key: 'confirmMode', label: 'Confirm mode' },
  { key: 'badge', label: 'Toolbar badge' },
];

// ---------- validation ----------

interface Problems {
  env: Map<number, string>;
  rule: Map<number, string>;
}

function findProblems(s: Settings): Problems {
  const env = new Map<number, string>();
  const ids = new Set<string>();
  s.environments.forEach((e, i) => {
    if (!e.label.trim()) env.set(i, 'Label is required.');
    else if (e.label.length > 32) env.set(i, 'Label must be 32 characters or fewer.');
    else if (!normalizeHex(e.color)) env.set(i, 'Pick a color.');
    else if (e.badge && Array.from(e.badge).length > 4) env.set(i, 'Badge must be 4 characters or fewer.');
    else if (ids.has(e.id)) env.set(i, `Duplicate id "${e.id}".`);
    ids.add(e.id);
  });
  const rule = new Map<number, string>();
  s.rules.forEach((r, i) => {
    const problem = validateRule(r, ids);
    if (problem) rule.set(i, problem);
  });
  return { env, rule };
}

// ---------- status bar ----------

function setStatus(text: string, kind: '' | 'dirty' | 'error' | 'ok' = ''): void {
  const el = $('save-status');
  el.textContent = text;
  el.className = `status ${kind}`;
}

function changed(): void {
  const problems = findProblems(draft);
  const count = problems.env.size + problems.rule.size;
  $<HTMLButtonElement>('save').disabled = count > 0 || !isDirty();
  $<HTMLButtonElement>('revert').disabled = !isDirty();
  if (count > 0) setStatus(`${count} problem${count > 1 ? 's' : ''} to fix before saving`, 'error');
  else if (isDirty()) setStatus('Unsaved changes', 'dirty');
  else setStatus('All changes saved');
  updateRuleErrors(problems);
  runTester();
}

// ---------- environments ----------

function uniqueEnvId(label: string): string {
  const base = slugify(label);
  let id = base;
  for (let n = 2; draft.environments.some((e) => e.id === id); n++) id = `${base.slice(0, 28)}-${n}`;
  return id;
}

function renderEnvs(): void {
  const table = $<HTMLTableElement>('env-table');
  const problems = findProblems(draft);
  table.replaceChildren(
    h(
      'thead',
      {},
      h(
        'tr',
        {},
        h('th', {}, 'Preview'),
        h('th', {}, 'Label'),
        h('th', {}, 'Color'),
        h('th', {}, 'Badge'),
        h('th', { className: 'center' }, 'Confirm'),
        h('th', { className: 'center' }, 'Frame'),
        h('th', {}, 'ID'),
        h('th', {}, ''),
      ),
    ),
  );
  const body = h('tbody');
  draft.environments.forEach((env, i) => {
    const preview = h('span', { className: 'swatch' }, env.label || '—');
    const paint = () => {
      preview.textContent = env.label || '—';
      preview.style.background = env.color;
      preview.style.color = textColorFor(env.color);
    };
    paint();

    const label = h('input', { value: env.label, maxLength: 32, size: 12, ariaLabel: `Environment ${i + 1} label` });
    label.addEventListener('input', () => {
      env.label = label.value;
      label.classList.toggle('invalid', !env.label.trim());
      paint();
      renderRules();
      changed();
    });
    const color = h('input', { type: 'color', value: env.color, ariaLabel: `${env.label} color` });
    color.addEventListener('input', () => {
      env.color = color.value;
      paint();
      renderRules();
      changed();
    });
    const badge = h('input', { value: env.badge ?? '', maxLength: 4, size: 5, placeholder: env.label.slice(0, 4), ariaLabel: `${env.label} badge text` });
    badge.addEventListener('input', () => {
      const v = badge.value.trim();
      if (v) env.badge = v;
      else delete env.badge;
      changed();
    });
    const confirm = h('input', { type: 'checkbox', checked: env.confirmDestructive, ariaLabel: `${env.label}: confirm destructive actions` });
    confirm.addEventListener('change', () => {
      env.confirmDestructive = confirm.checked;
      changed();
    });
    const frame = h('input', { type: 'checkbox', checked: env.frame, ariaLabel: `${env.label}: frame the window` });
    frame.addEventListener('change', () => {
      env.frame = frame.checked;
      changed();
    });
    const remove = h('button', { type: 'button', className: 'icon', title: 'Delete environment', ariaLabel: `Delete ${env.label}` }, '✕');
    remove.addEventListener('click', () => {
      const used = draft.rules.filter((r) => r.envId === env.id).length;
      if (used > 0 && !window.confirm(`${used} rule(s) use ${env.label}. Delete the environment and those rules?`)) return;
      draft.rules = draft.rules.filter((r) => r.envId !== env.id);
      draft.environments.splice(i, 1);
      renderAll();
    });

    const row = h(
      'tr',
      {},
      h('td', {}, preview),
      h('td', {}, label),
      h('td', {}, color),
      h('td', {}, badge),
      h('td', { className: 'center' }, confirm),
      h('td', { className: 'center' }, frame),
      h('td', {}, h('code', {}, env.id)),
      h('td', {}, remove),
    );
    if (problems.env.has(i)) row.title = problems.env.get(i)!;
    body.append(row);
  });
  table.append(body);
}

// ---------- rules ----------

function select<T extends string>(value: T, options: [T, string][], ariaLabel: string): HTMLSelectElement {
  const el = h('select', { ariaLabel });
  for (const [v, text] of options) el.append(h('option', { value: v, selected: v === value }, text));
  return el;
}

function renderRules(): void {
  const list = $('rules-list');
  list.replaceChildren();
  if (draft.rules.length === 0) {
    list.append(h('p', { className: 'hint' }, 'No rules yet. Add one, or open the toolbar popup on a console page and click "Classify this account".'));
  }
  draft.rules.forEach((rule, i) => list.append(ruleRow(rule, i)));
  updateRuleErrors(findProblems(draft));
}

function ruleRow(rule: Rule, i: number): HTMLElement {
  const env = draft.environments.find((e) => e.id === rule.envId);
  const row = h('div', { className: `rule${rule.enabled ? '' : ' disabled'}`, dataset: { index: String(i) } });
  row.style.setProperty('--rule-color', env?.color ?? 'var(--border)');

  const enabled = h('input', { type: 'checkbox', checked: rule.enabled, ariaLabel: `Rule ${i + 1} enabled` });
  enabled.addEventListener('change', () => {
    rule.enabled = enabled.checked;
    row.classList.toggle('disabled', !rule.enabled);
    changed();
  });

  const cloud = select<Rule['cloud']>(rule.cloud, [['any', 'Any cloud'], ...CLOUDS.map((c): [CloudId, string] => [c, CLOUD_LABELS[c]])], `Rule ${i + 1} cloud`);
  cloud.addEventListener('change', () => {
    rule.cloud = cloud.value as Rule['cloud'];
    changed();
  });

  const matchType = select(rule.matchType, [['exact', 'Exact'], ['regex', 'Regex']], `Rule ${i + 1} match type`);
  matchType.addEventListener('change', () => {
    rule.matchType = matchType.value as Rule['matchType'];
    changed();
  });

  const field = select(rule.field, (Object.keys(FIELD_LABELS) as MatchField[]).map((f): [MatchField, string] => [f, FIELD_LABELS[f]]), `Rule ${i + 1} field`);
  field.addEventListener('change', () => {
    rule.field = field.value as MatchField;
    changed();
  });

  const pattern = h('textarea', {
    value: rule.pattern,
    rows: Math.min(4, Math.max(1, rule.pattern.split('\n').length)),
    placeholder: rule.matchType === 'exact' ? '123456789012, 210987654321' : '^acme-.*-prod$',
    spellcheck: false,
    wrap: 'off',
    ariaLabel: `Rule ${i + 1} pattern`,
  });
  pattern.addEventListener('input', () => {
    rule.pattern = pattern.value;
    changed();
  });

  const envSelect = select(rule.envId, draft.environments.map((e): [string, string] => [e.id, e.label || e.id]), `Rule ${i + 1} environment`);
  if (!env) envSelect.prepend(h('option', { value: rule.envId, selected: true }, `(missing: ${rule.envId})`));
  envSelect.addEventListener('change', () => {
    rule.envId = envSelect.value;
    const e = draft.environments.find((x) => x.id === rule.envId);
    row.style.setProperty('--rule-color', e?.color ?? 'var(--border)');
    changed();
  });

  const alias = h('input', { value: rule.alias ?? '', placeholder: 'optional', maxLength: 64, ariaLabel: `Rule ${i + 1} alias` });
  alias.addEventListener('input', () => {
    const v = alias.value.trim();
    if (v) rule.alias = v;
    else delete rule.alias;
    changed();
  });

  const move = (delta: number) => {
    const j = i + delta;
    if (j < 0 || j >= draft.rules.length) return;
    [draft.rules[i], draft.rules[j]] = [draft.rules[j]!, draft.rules[i]!];
    renderRules();
    changed();
    (document.querySelector(`.rule[data-index="${j}"] button[data-move="${delta}"]`) as HTMLElement | null)?.focus();
  };
  const up = h('button', { type: 'button', className: 'icon', title: 'Move up', ariaLabel: `Move rule ${i + 1} up`, disabled: i === 0, dataset: { move: '-1' } }, '↑');
  up.addEventListener('click', () => move(-1));
  const down = h('button', { type: 'button', className: 'icon', title: 'Move down', ariaLabel: `Move rule ${i + 1} down`, disabled: i === draft.rules.length - 1, dataset: { move: '1' } }, '↓');
  down.addEventListener('click', () => move(1));
  const remove = h('button', { type: 'button', className: 'icon', title: 'Delete rule', ariaLabel: `Delete rule ${i + 1}` }, '✕');
  remove.addEventListener('click', () => {
    draft.rules.splice(i, 1);
    renderRules();
    changed();
  });

  const lbl = (text: string, control: HTMLElement, cls = '') => h('label', { className: cls }, text, control);
  row.append(
    h('span', { className: 'num' }, `${i + 1}`),
    lbl('On', enabled),
    lbl('Cloud', cloud),
    lbl('Match', matchType),
    lbl('Field', field),
    lbl('Pattern', pattern, 'pattern'),
    lbl('Environment', envSelect),
    lbl('Alias (banner name)', alias),
    h('div', { className: 'row-actions' }, up, down, remove),
    h('p', { className: 'error', hidden: true }),
  );
  return row;
}

function updateRuleErrors(problems: Problems): void {
  document.querySelectorAll<HTMLElement>('.rule').forEach((row) => {
    const i = Number(row.dataset.index);
    const msg = problems.rule.get(i);
    const err = row.querySelector<HTMLElement>('.error');
    if (err) {
      err.textContent = msg ?? '';
      err.hidden = !msg;
    }
    row.querySelector('textarea')?.classList.toggle('invalid', Boolean(msg));
  });
}

function addRule(partial: Partial<Rule> = {}): void {
  const rule: Rule = {
    id: newId('rule'),
    enabled: true,
    cloud: 'any',
    matchType: 'exact',
    field: 'id',
    pattern: '',
    envId: draft.environments[0]?.id ?? '',
    ...partial,
  };
  draft.rules.unshift(rule);
  renderRules();
  changed();
  const row = document.querySelector<HTMLElement>('.rule[data-index="0"]');
  row?.classList.add('flash');
  row?.scrollIntoView({ block: 'center' });
  (partial.pattern ? row?.querySelector<HTMLElement>('select[aria-label$="environment"]') : row?.querySelector<HTMLElement>('textarea'))?.focus();
}

// ---------- rule tester ----------

function runTester(): void {
  const cloud = ($<HTMLSelectElement>('test-cloud').value || 'aws') as CloudId;
  const identity: Identity = { cloud, sources: [] };
  const v = (id: string) => $<HTMLInputElement>(id).value.trim() || undefined;
  identity.accountId = v('test-id');
  identity.accountName = v('test-name');
  identity.role = v('test-role');
  identity.directory = v('test-dir');
  const out = $('test-result');
  if (!identity.accountId && !identity.accountName && !identity.role && !identity.directory) {
    out.textContent = 'Fill in any field to see which rule matches.';
    return;
  }
  const match = resolveEnvironment(draft, identity);
  out.replaceChildren();
  if (!match) {
    out.textContent = draft.banner.showUnmatched ? 'No rule matches → grey UNCLASSIFIED banner.' : 'No rule matches → no banner.';
    return;
  }
  const n = draft.rules.indexOf(match.rule) + 1;
  const swatch = h('span', { className: 'swatch' }, match.env.label);
  swatch.style.background = match.env.color;
  swatch.style.color = textColorFor(match.env.color);
  out.append(`Rule ${n} matches → `, swatch, match.alias ? ` shown as “${match.alias}”` : '');
}

// ---------- clouds & banner ----------

function renderClouds(): void {
  const table = $<HTMLTableElement>('cloud-table');
  table.replaceChildren(
    h('thead', {}, h('tr', {}, h('th', {}, 'Cloud'), ...CLOUD_FEATURES.map((f) => h('th', { className: 'center' }, f.label)))),
  );
  const body = h('tbody');
  for (const cloud of CLOUDS) {
    const row = h('tr', {}, h('td', {}, CLOUD_LABELS[cloud]));
    for (const f of CLOUD_FEATURES) {
      const box = h('input', { type: 'checkbox', checked: draft.clouds[cloud][f.key], ariaLabel: `${CLOUD_LABELS[cloud]}: ${f.label}` });
      box.addEventListener('change', () => {
        draft.clouds[cloud][f.key] = box.checked;
        changed();
      });
      row.append(h('td', { className: 'center' }, box));
    }
    body.append(row);
  }
  table.append(body);
}

function renderBannerFields(): void {
  document.querySelectorAll<HTMLInputElement>('input[name="position"]').forEach((r) => {
    r.checked = r.value === draft.banner.position;
  });
  $<HTMLInputElement>('show-unmatched').checked = draft.banner.showUnmatched;
  $<HTMLInputElement>('reserve-space').checked = draft.banner.reserveSpace;
  $<HTMLInputElement>('words').value = draft.confirm.words.join(', ');
  $<HTMLInputElement>('require-typing').checked = draft.confirm.requireTyping;
}

function bindBannerFields(): void {
  document.querySelectorAll<HTMLInputElement>('input[name="position"]').forEach((r) =>
    r.addEventListener('change', () => {
      if (r.checked) draft.banner.position = r.value as 'top' | 'bottom';
      changed();
    }),
  );
  $<HTMLInputElement>('show-unmatched').addEventListener('change', (e) => {
    draft.banner.showUnmatched = (e.target as HTMLInputElement).checked;
    changed();
  });
  $<HTMLInputElement>('reserve-space').addEventListener('change', (e) => {
    draft.banner.reserveSpace = (e.target as HTMLInputElement).checked;
    changed();
  });
  $<HTMLInputElement>('words').addEventListener('input', (e) => {
    draft.confirm.words = (e.target as HTMLInputElement).value
      .split(',')
      .map((w) => w.trim())
      .filter(Boolean);
    changed();
  });
  $<HTMLInputElement>('require-typing').addEventListener('change', (e) => {
    draft.confirm.requireTyping = (e.target as HTMLInputElement).checked;
    changed();
  });
}

// ---------- import / export ----------

function showImportResult(text: string, kind: 'ok' | 'error'): void {
  const el = $('import-result');
  el.textContent = text;
  el.className = `import-result ${kind}`;
}

function bindImportExport(): void {
  $('export').addEventListener('click', () => {
    if (findProblems(draft).rule.size + findProblems(draft).env.size > 0) {
      showImportResult('Fix the problems above before exporting.', 'error');
      return;
    }
    const blob = new Blob([exportSettings(draft)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: 'console-guard-config.json' });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  $('copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(exportSettings(draft));
      showImportResult('Copied the configuration to the clipboard.', 'ok');
    } catch {
      showImportResult('Could not access the clipboard; use Export JSON instead.', 'error');
    }
  });
  const file = $<HTMLInputElement>('import-file');
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    file.value = '';
    if (!f) return;
    if (f.size > 512 * 1024) {
      showImportResult('That file is too large to be a Console Guard config.', 'error');
      return;
    }
    const mode = $<HTMLSelectElement>('import-mode').value as ImportMode;
    const result = importSettings(await f.text(), draft, mode);
    if (!result.ok) {
      showImportResult(`Import failed — nothing was changed:\n• ${result.errors.slice(0, 20).join('\n• ')}`, 'error');
      return;
    }
    draft = result.settings;
    renderAll();
    showImportResult(`${result.summary} Review below, then click Save.`, 'ok');
  });
  $('reset').addEventListener('click', () => {
    if (!window.confirm('Replace all environments, rules and options with the defaults? (You can still Revert before saving.)')) return;
    draft = defaultSettings();
    renderAll();
  });
}

// ---------- save / load ----------

async function save(): Promise<void> {
  if (findProblems(draft).rule.size + findProblems(draft).env.size > 0) return;
  try {
    await saveSettings(chrome.storage.sync, draft);
    saved = clone(draft);
    changed();
    setStatus('Saved', 'ok');
  } catch (err) {
    setStatus(err instanceof Error ? err.message : 'Saving failed', 'error');
  }
}

function renderAll(): void {
  renderEnvs();
  renderRules();
  renderClouds();
  renderBannerFields();
  changed();
}

function consumeNewRuleHash(): void {
  const m = /^#new=(.+)$/.exec(location.hash);
  if (!m) return;
  history.replaceState(null, '', location.pathname);
  try {
    const raw = JSON.parse(decodeURIComponent(m[1]!)) as Partial<Rule>;
    const partial: Partial<Rule> = {};
    if (raw.cloud === 'any' || CLOUDS.includes(raw.cloud as CloudId)) partial.cloud = raw.cloud as Rule['cloud'];
    if (raw.matchType === 'exact' || raw.matchType === 'regex') partial.matchType = raw.matchType;
    if (typeof raw.field === 'string' && raw.field in FIELD_LABELS) partial.field = raw.field as MatchField;
    if (typeof raw.pattern === 'string') partial.pattern = raw.pattern.slice(0, 500);
    addRule(partial);
  } catch {
    /* ignore malformed links */
  }
}

async function main(): Promise<void> {
  const testCloud = $<HTMLSelectElement>('test-cloud');
  for (const c of CLOUDS) testCloud.append(h('option', { value: c }, CLOUD_LABELS[c]));
  for (const id of ['test-cloud', 'test-id', 'test-name', 'test-role', 'test-dir']) $(id).addEventListener('input', runTester);

  saved = await loadSettings(chrome.storage.sync);
  draft = clone(saved);
  bindBannerFields();
  bindImportExport();
  renderAll();
  consumeNewRuleHash();
  window.addEventListener('hashchange', consumeNewRuleHash);

  $('save').addEventListener('click', save);
  $('revert').addEventListener('click', () => {
    draft = clone(saved);
    renderAll();
  });
  $('add-rule').addEventListener('click', () => addRule());
  $('add-env').addEventListener('click', () => {
    const env: Environment = {
      id: uniqueEnvId('custom'),
      label: 'CUSTOM',
      color: '#7c3aed',
      confirmDestructive: false,
      frame: false,
    };
    draft.environments.push(env);
    renderAll();
    const inputs = document.querySelectorAll<HTMLInputElement>('#env-table tbody tr td:nth-child(2) input');
    inputs[inputs.length - 1]?.select();
  });
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 's') {
      e.preventDefault();
      void save();
    }
  });
  window.addEventListener('beforeunload', (e) => {
    if (isDirty()) e.preventDefault();
  });
  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area !== 'sync' || !isSettingsChange(changes)) return;
    const latest = await loadSettings(chrome.storage.sync);
    if (JSON.stringify(latest) === JSON.stringify(saved)) return;
    if (isDirty()) {
      saved = latest;
      setStatus('Settings changed in another window — saving will overwrite them', 'error');
      return;
    }
    saved = latest;
    draft = clone(latest);
    renderAll();
  });
}

main();

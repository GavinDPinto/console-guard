import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { badgeFor } from '../src/background/badge';
import { ConfirmGuard, GRACE_MS, actionLabel, destructiveLabel, destructiveMatcher, findActionElement } from '../src/content/confirm';
import { DEBOUNCE_MS, FrameGuard, Guard, accountLabel, principalOf } from '../src/content/guard';
import { HOST_TAG } from '../src/content/ui';
import { awsDetector } from '../src/detectors/aws';
import { azureDetector } from '../src/detectors/azure';
import { gcpDetector } from '../src/detectors/gcp';
import type { Detector } from '../src/detectors/types';
import { defaultSettings } from '../src/shared/settings';
import type { Settings, TabStatus } from '../src/shared/types';
import { identity, loadFixture } from './helpers';

/** Puts a fixture's markup into the live jsdom document. */
function mount(name: string): void {
  const fixture = loadFixture(name);
  document.title = fixture.doc.title;
  document.head.innerHTML = fixture.doc.head.innerHTML;
  document.body.innerHTML = fixture.doc.body.innerHTML;
}

function shadow(): ShadowRoot {
  const host = document.querySelector(HOST_TAG) as HTMLElement | null;
  if (!host?.shadowRoot) throw new Error('Console Guard UI not mounted');
  return host.shadowRoot;
}

const bar = () => shadow().querySelector<HTMLElement>('.bar')!;
const frame = () => shadow().querySelector<HTMLElement>('.frame')!;
const dialog = () => shadow().querySelector<HTMLElement>('.dialog');
const tintCss = () => document.querySelector('style[data-console-guard="tint"]')?.textContent ?? '';
const reserveCss = () => document.querySelector('style[data-console-guard="reserve"]')?.textContent ?? '';
const flushMutations = () => new Promise<void>((r) => queueMicrotask(r));

let guard: Guard | null = null;
let reports: TabStatus[] = [];

function startGuard(detector: Detector, settings: Settings = defaultSettings()): Guard {
  reports = [];
  guard = new Guard({ win: window, detector, settings, report: (s) => reports.push(s), trustedClicksOnly: false });
  guard.start();
  return guard;
}

beforeEach(() => {
  vi.useFakeTimers();
  history.replaceState(null, '', '/');
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  document.title = '';
});

afterEach(() => {
  guard?.stop();
  guard = null;
  vi.useRealTimers();
  document.cookie.split(';').forEach((c) => {
    document.cookie = `${c.split('=')[0]!.trim()}=; expires=Thu, 01 Jan 1970 00:00:00 GMT`;
  });
});

describe('banner', () => {
  it('shows env, account, ID and role for a matched AWS account', () => {
    mount('aws/sso-role.html');
    startGuard(awsDetector);
    expect(bar().hidden).toBe(false);
    expect(bar().textContent).toBe('PROD' + 'AWS' + 'acme-prod' + '1234-5678-9012' + 'AdministratorAccess / jane@example.com');
    expect(bar().style.background).toBe('rgb(211, 47, 47)');
    expect(bar().classList.contains('top')).toBe(true);
    expect(frame().hidden).toBe(false);
    expect(reports.at(-1)).toMatchObject({ cloud: 'aws', env: { id: 'prod' }, ruleId: 'starter-prod', confirmActive: true });
  });

  it('honours rule alias, position and frame settings', () => {
    mount('aws/sso-role.html');
    const s = defaultSettings();
    s.rules.unshift({ id: 'pay', enabled: true, cloud: 'aws', matchType: 'exact', field: 'id', pattern: '1234-5678-9012', envId: 'staging', alias: 'Payments' });
    s.banner.position = 'bottom';
    startGuard(awsDetector, s);
    expect(bar().textContent).toContain('STAGING');
    expect(bar().textContent).toContain('Payments');
    expect(bar().textContent).not.toContain('acme-prod');
    expect(bar().classList.contains('bottom')).toBe(true);
    expect(frame().hidden).toBe(true);
  });

  it('shows a grey UNCLASSIFIED banner when no rule matches', () => {
    mount('aws/iam-user-legacy.html');
    const s = defaultSettings();
    s.rules = [];
    startGuard(awsDetector, s);
    expect(bar().hidden).toBe(false);
    expect(bar().textContent).toContain('UNCLASSIFIED');
    expect(bar().classList.contains('unmatched')).toBe(true);
    expect(reports.at(-1)?.env).toBeNull();
    expect(tintCss()).toBe('');
  });

  it('shows nothing for unmatched accounts when showUnmatched is off', () => {
    mount('aws/iam-user-legacy.html');
    const s = defaultSettings();
    s.rules = [];
    s.banner.showUnmatched = false;
    startGuard(awsDetector, s);
    expect(bar().hidden).toBe(true);
  });

  it('does nothing when the cloud is disabled', () => {
    mount('aws/sso-role.html');
    const s = defaultSettings();
    s.clouds.aws.enabled = false;
    startGuard(awsDetector, s);
    expect(bar().hidden).toBe(true);
    expect(tintCss()).toBe('');
    expect(reports.at(-1)).toMatchObject({ enabled: false, identity: null, showBadge: false });
  });

  it('can be hidden from the popup', () => {
    mount('aws/sso-role.html');
    const g = startGuard(awsDetector);
    g.setHidden(true);
    expect(bar().hidden).toBe(true);
    g.setHidden(false);
    expect(bar().hidden).toBe(false);
  });

  it('renders detected values as text, never HTML', () => {
    mount('aws/sso-role.html');
    document.querySelector('[data-testid="awsc-nav-account-menu-button"] [title]')!.setAttribute('title', '<img src=x onerror=alert(1)>/x @ <b>prod</b>');
    startGuard(awsDetector);
    expect(shadow().querySelector('img, b')).toBeNull();
    expect(bar().textContent).toContain('<b>prod</b>');
  });

  it('re-attaches the banner if the page removes it', async () => {
    mount('aws/sso-role.html');
    startGuard(awsDetector);
    document.querySelector(HOST_TAG)!.remove();
    document.body.append(document.createElement('div'));
    await flushMutations();
    vi.advanceTimersByTime(DEBOUNCE_MS + 10);
    expect(document.querySelector(HOST_TAG)).not.toBeNull();
    expect(bar().hidden).toBe(false);
  });
});

describe('header tint', () => {
  it('tints AWS headers with a dark shade of the env color', () => {
    mount('aws/sso-role.html');
    startGuard(awsDetector);
    expect(tintCss()).toContain('#awsc-top-navigation');
    expect(tintCss()).toContain('background-color: #891f1f !important');
    expect(tintCss()).toContain('inset 0 -3px 0 #d32f2f');
  });

  it('tints the GCP header with a light shade', () => {
    history.replaceState(null, '', '/compute?project=acme-prod-381207');
    mount('gcp/project-dashboard.html');
    startGuard(gcpDetector);
    expect(tintCss()).toContain('.cfc-platform-bar');
    expect(tintCss()).toMatch(/background-color: #f[0-9a-f]{5} !important/);
  });

  it('only reserves space when asked to', () => {
    mount('aws/sso-role.html');
    const s = defaultSettings();
    startGuard(awsDetector, s);
    expect(reserveCss()).toBe('');
    s.banner.reserveSpace = true;
    guard!.updateSettings(s);
    expect(reserveCss()).toContain('margin-top: 24px !important');
    expect(reserveCss()).toContain('contain: layout !important');
    s.banner.position = 'bottom';
    guard!.updateSettings(structuredClone(s));
    expect(reserveCss()).toContain('margin-bottom: 24px !important');
    guard!.setHidden(true);
    expect(reserveCss()).toBe('');
  });

  it('can be turned off per cloud', () => {
    mount('aws/sso-role.html');
    const s = defaultSettings();
    s.clouds.aws.headerTint = false;
    startGuard(awsDetector, s);
    expect(tintCss()).toBe('');
    expect(bar().hidden).toBe(false);
  });
});

describe('SPA navigation', () => {
  it('re-detects after DOM changes (debounced)', async () => {
    mount('aws/sso-role.html');
    startGuard(awsDetector);
    expect(bar().textContent).toContain('PROD');
    const before = reports.length;

    // Switch role: the console re-renders its nav with a dev account.
    const title = document.querySelector('[data-testid="awsc-nav-account-menu-button"] [title]')!;
    title.setAttribute('title', 'Developer/jane @ acme-dev');
    document.querySelector('[data-testid="awsc-copy-accountid"]')!.textContent = '9999-8888-7777';
    await flushMutations();
    expect(bar().textContent).toContain('PROD'); // not yet: debounced
    vi.advanceTimersByTime(DEBOUNCE_MS + 10);

    expect(bar().textContent).toContain('DEV');
    expect(bar().textContent).toContain('9999-8888-7777');
    expect(reports.length).toBe(before + 1);
    expect(reports.at(-1)).toMatchObject({ env: { id: 'dev' }, confirmActive: false });
  });

  it('re-detects after a pushState URL change', async () => {
    history.replaceState(null, '', '/run?project=acme-dev-1234');
    startGuard(gcpDetector);
    expect(bar().textContent).toContain('DEV');
    history.pushState(null, '', '/run?project=acme-prod-1234');
    vi.advanceTimersByTime(2000);
    expect(bar().textContent).toContain('PROD');
    expect(bar().textContent).toContain('acme-prod-1234');
  });

  it('re-detects on hashchange (Azure)', () => {
    history.replaceState(null, '', '/#home');
    mount('azure/home.html');
    const s = defaultSettings();
    s.rules.unshift({ id: 'sub', enabled: true, cloud: 'azure', matchType: 'exact', field: 'id', pattern: '3f2504e0-4f89-11d3-9a0c-0305e82c3301', envId: 'prod', alias: 'Payments' });
    startGuard(azureDetector, s);
    expect(bar().textContent).toContain('DEV'); // "CONTOSO DEV" directory matches the starter dev rule
    history.replaceState(null, '', '/#@contoso.onmicrosoft.com/resource/subscriptions/3f2504e0-4f89-11d3-9a0c-0305e82c3301/overview');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    vi.advanceTimersByTime(DEBOUNCE_MS + 10);
    expect(bar().textContent).toContain('PROD');
    expect(bar().textContent).toContain('Payments');
  });

  it('does not re-render or re-report when nothing changed', async () => {
    mount('aws/sso-role.html');
    startGuard(awsDetector);
    const count = reports.length;
    document.querySelector('main')!.append(document.createElement('p'));
    await flushMutations();
    vi.advanceTimersByTime(DEBOUNCE_MS + 10);
    expect(reports.length).toBe(count);
  });

  it('keeps running if a detector throws', () => {
    const broken: Detector = { ...awsDetector, detect: () => { throw new Error('DOM changed'); } };
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    mount('aws/sso-role.html');
    expect(() => startGuard(broken)).not.toThrow();
    expect(bar().hidden).toBe(true);
    expect(reports.at(-1)?.identity).toBeNull();
    debug.mockRestore();
  });

  it('applies new settings immediately', () => {
    mount('aws/sso-role.html');
    const g = startGuard(awsDetector);
    const s = defaultSettings();
    s.environments[0]!.label = 'LIVE';
    g.updateSettings(s);
    expect(bar().textContent).toContain('LIVE');
  });
});

describe('confirm mode', () => {
  function setupProd(settings = defaultSettings()) {
    mount('aws/sso-role.html');
    const button = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Terminate instance')!;
    const handler = vi.fn();
    button.addEventListener('click', handler);
    startGuard(awsDetector, settings);
    return { button, handler };
  }

  const clickDialog = (selector: string) => shadow().querySelector<HTMLButtonElement>(`.dialog ${selector}`)!.click();

  it('stops destructive clicks and asks first', () => {
    const { button, handler } = setupProd();
    button.click();
    expect(handler).not.toHaveBeenCalled();
    expect(dialog()).not.toBeNull();
    expect(dialog()!.textContent).toContain('“Terminate instance”');
    expect(dialog()!.textContent).toContain('AWS acme-prod (1234-5678-9012)');
  });

  it('replays the click once confirmed', async () => {
    const { button, handler } = setupProd();
    button.click();
    clickDialog('button.danger');
    await vi.waitFor(() => expect(handler).toHaveBeenCalledTimes(1));
    expect(dialog()).toBeNull();
  });

  it('drops the click when cancelled or Escape is pressed', async () => {
    const { button, handler } = setupProd();
    button.click();
    clickDialog('button.cancel');
    await vi.advanceTimersByTimeAsync(10);
    button.click();
    shadow().querySelector('.backdrop')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await vi.advanceTimersByTimeAsync(10);
    expect(handler).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
  });

  it('can require typing the environment label', async () => {
    const s = defaultSettings();
    s.confirm.requireTyping = true;
    const { button, handler } = setupProd(s);
    button.click();
    const ok = shadow().querySelector<HTMLButtonElement>('.dialog button.danger')!;
    const input = shadow().querySelector<HTMLInputElement>('.dialog input')!;
    expect(ok.disabled).toBe(true);
    ok.click();
    input.value = 'pro';
    input.dispatchEvent(new Event('input'));
    expect(ok.disabled).toBe(true);
    input.value = 'prod';
    input.dispatchEvent(new Event('input'));
    expect(ok.disabled).toBe(false);
    ok.click();
    await vi.waitFor(() => expect(handler).toHaveBeenCalledTimes(1));
  });

  it('does not prompt again within the grace period', async () => {
    const { button, handler } = setupProd();
    button.click();
    clickDialog('button.danger');
    await vi.waitFor(() => expect(handler).toHaveBeenCalledTimes(1));
    button.click();
    expect(handler).toHaveBeenCalledTimes(2);
    expect(dialog()).toBeNull();
    vi.advanceTimersByTime(GRACE_MS + 1);
    button.click();
    expect(handler).toHaveBeenCalledTimes(2);
    expect(dialog()).not.toBeNull();
  });

  it('ignores non-destructive buttons', () => {
    setupProd();
    const launch = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Launch instances')!;
    const handler = vi.fn();
    launch.addEventListener('click', handler);
    launch.click();
    expect(handler).toHaveBeenCalled();
    expect(dialog()).toBeNull();
  });

  it('is off for environments without confirmDestructive', () => {
    const s = defaultSettings();
    s.environments[0]!.confirmDestructive = false;
    const { button, handler } = setupProd(s);
    button.click();
    expect(handler).toHaveBeenCalled();
  });

  it('is off when confirm mode is disabled for the cloud', () => {
    const s = defaultSettings();
    s.clouds.aws.confirmMode = false;
    const { button, handler } = setupProd(s);
    button.click();
    expect(handler).toHaveBeenCalled();
  });

  it('uses the configured words', () => {
    const s = defaultSettings();
    s.confirm.words = ['launch'];
    const { button, handler } = setupProd(s);
    button.click();
    expect(handler).toHaveBeenCalled();
  });
});

describe('subframe confirm mode', () => {
  it('follows the status relayed from the top frame', () => {
    document.body.innerHTML = '<button>Delete stack</button>';
    const button = document.querySelector('button')!;
    const handler = vi.fn();
    button.addEventListener('click', handler);
    const frameGuard = new FrameGuard(window, false);
    const settings = defaultSettings();
    const status: TabStatus = {
      cloud: 'aws',
      enabled: true,
      identity: identity({ cloud: 'aws', accountId: '123456789012' }),
      env: settings.environments[0]!,
      ruleId: 'r',
      alias: 'acme-prod',
      showBadge: true,
      confirmActive: false,
    };

    frameGuard.update(status, settings);
    button.click();
    expect(handler).toHaveBeenCalledTimes(1);

    frameGuard.update({ ...status, confirmActive: true }, settings);
    button.click();
    expect(handler).toHaveBeenCalledTimes(1);
    expect(dialog()?.textContent).toContain('AWS acme-prod (1234-5678-9012)');

    frameGuard.update(null, settings);
    expect(dialog()).not.toBeNull(); // an open dialog stays until answered
  });
});

describe('confirm helpers', () => {
  const m = destructiveMatcher(['delete', 'terminate', 'destroy', 'remove'])!;
  const btn = (html: string) => {
    const div = document.createElement('div');
    div.innerHTML = html;
    return div.firstElementChild!;
  };

  it.each([
    ['<button>Delete</button>', 'Delete'],
    ['<button>  Delete\n bucket </button>', 'Delete bucket'],
    ['<button aria-label="Remove user"><svg></svg></button>', 'Remove user'],
    ['<input type="submit" value="Terminate">', 'Terminate'],
    ['<a href="#" role="menuitem">Destroy stack</a>', 'Destroy stack'],
    ['<button>Delete-protection</button>', 'Delete-protection'],
  ])('flags %s', (html, label) => {
    expect(destructiveLabel(btn(html), m)).toBe(label);
  });

  it.each([
    '<button>Create</button>',
    '<button>Deleted items</button>',
    '<button>Undelete</button>',
    '<button disabled>Delete</button>',
    '<button aria-disabled="true">Delete</button>',
    `<button>${'Delete '.repeat(20)}</button>`,
  ])('does not flag %s', (html) => {
    expect(destructiveLabel(btn(html), m)).toBeNull();
  });

  it('finds the action element from an inner click target', () => {
    const button = btn('<button><span><svg></svg>Delete</span></button>');
    const span = button.querySelector('span')!;
    expect(findActionElement([span, button, document.body])).toBe(button);
    expect(findActionElement([document.body])).toBeNull();
    expect(actionLabel(button)).toBe('Delete');
  });

  it('returns no matcher for an empty word list', () => {
    expect(destructiveMatcher([' ', ''])).toBeNull();
  });

  it('lets untrusted clicks through by default', () => {
    const ask = vi.fn(() => Promise.resolve(false));
    const cg = new ConfirmGuard({ win: window, ask, isOwnUi: () => false });
    cg.update(true, ['delete']);
    document.body.innerHTML = '<button>Delete</button>';
    const handler = vi.fn();
    document.querySelector('button')!.addEventListener('click', handler);
    document.querySelector('button')!.click();
    expect(ask).not.toHaveBeenCalled();
    expect(handler).toHaveBeenCalled();
    cg.destroy();
  });
});

describe('labels', () => {
  it('formats principals and accounts', () => {
    expect(principalOf(identity({ cloud: 'aws', role: 'Admin', user: 'jane' }))).toBe('Admin / jane');
    expect(principalOf(identity({ cloud: 'aws', user: 'bob' }))).toBe('bob');
    expect(accountLabel(identity({ cloud: 'aws', accountId: '123456789012', accountName: 'acme' }), null)).toBe('acme (1234-5678-9012)');
    expect(accountLabel(identity({ cloud: 'gcp', accountId: 'acme-prod-1' }), null)).toBe('acme-prod-1');
    expect(accountLabel(identity({ cloud: 'azure', directory: 'CONTOSO' }), null)).toBe('CONTOSO');
  });
});

describe('toolbar badge', () => {
  const env = defaultSettings().environments[0]!;
  const base: TabStatus = {
    cloud: 'aws',
    enabled: true,
    identity: identity({ cloud: 'aws', accountId: '123456789012', accountName: 'acme-prod' }),
    env,
    ruleId: 'r',
    alias: 'acme-prod',
    showBadge: true,
    confirmActive: true,
  };

  it('shows the env badge and color', () => {
    expect(badgeFor(base)).toEqual({ text: 'PROD', color: '#d32f2f', textColor: '#ffffff', title: 'Console Guard: PROD — AWS acme-prod' });
  });

  it('shows ? for unclassified accounts', () => {
    expect(badgeFor({ ...base, env: null, alias: null }).text).toBe('?');
  });

  it('is empty when disabled, turned off, or nothing is detected', () => {
    expect(badgeFor(null).text).toBe('');
    expect(badgeFor({ ...base, showBadge: false }).text).toBe('');
    expect(badgeFor({ ...base, enabled: false }).text).toBe('');
    expect(badgeFor({ ...base, env: null, identity: null }).text).toBe('');
  });
});

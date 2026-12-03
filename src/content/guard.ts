import { formatAccountId } from '../detectors/aws';
import type { Detector } from '../detectors/types';
import { resolveEnvironment } from '../shared/rules';
import { CLOUD_LABELS, type Identity, type Settings, type TabStatus } from '../shared/types';
import { ConfirmGuard } from './confirm';
import { PageStyle, PageUi, reserveSpaceCss, tintCss, type BannerView } from './ui';

export const DEBOUNCE_MS = 250;
export const MAX_WAIT_MS = 1000;
export const URL_POLL_MS = 1000;

const UNMATCHED_COLOR = '#4b5563';

export interface GuardOptions {
  win: Window;
  detector: Detector;
  settings: Settings;
  /** Called whenever the status changes (badge + subframes). */
  report(status: TabStatus): void;
  /** Passed to ConfirmGuard; tests disable it because jsdom events are untrusted. */
  trustedClicksOnly?: boolean;
}

export function principalOf(identity: Identity): string | undefined {
  if (identity.role && identity.user) return `${identity.role} / ${identity.user}`;
  return identity.role ?? identity.user;
}

export function accountLabel(identity: Identity, alias: string | null): string {
  const id = identity.accountId ? (identity.cloud === 'aws' ? formatAccountId(identity.accountId) : identity.accountId) : '';
  const name = alias ?? identity.accountName ?? identity.directory ?? identity.directoryDomain ?? '';
  if (name && id && name !== id) return `${name} (${id})`;
  return name || id || 'this account';
}

/**
 * Runs in the top frame of a console tab: detects the account, resolves the environment,
 * renders the banner/tint and arms confirm mode. Re-detects on DOM changes (SPA navigation),
 * URL changes and tab visibility changes. Detection errors never break the page.
 */
export class Guard {
  private settings: Settings;
  private readonly ui: PageUi;
  private readonly tint: PageStyle;
  private readonly reserve: PageStyle;
  private readonly confirmGuard: ConfirmGuard;
  private observer: MutationObserver | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private maxWaitTimer: ReturnType<typeof setTimeout> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private lastHref = '';
  private lastKey = '';
  private hidden = false;
  private errorLogged = false;
  private current: TabStatus;

  constructor(private readonly opts: GuardOptions) {
    this.settings = opts.settings;
    const doc = opts.win.document;
    this.ui = new PageUi(doc);
    this.tint = new PageStyle(doc, 'tint');
    this.reserve = new PageStyle(doc, 'reserve');
    this.confirmGuard = new ConfirmGuard({
      win: opts.win,
      isOwnUi: (t) => this.ui.contains(t),
      ask: (label) => this.ask(label),
      trustedOnly: opts.trustedClicksOnly ?? true,
    });
    this.current = this.emptyStatus();
  }

  get status(): TabStatus {
    return this.current;
  }

  get pageUi(): PageUi {
    return this.ui;
  }


  start(): void {
    const { win } = this.opts;
    this.evaluate();
    this.observer = new MutationObserver((records) => {
      // Ignore our own nodes.
      if (records.every((r) => this.isOwnNode(r.target))) {
        return;
      }
      this.schedule();
    });
    this.observer.observe(win.document.documentElement as Node, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['content', 'title', 'aria-label'],
    });
    win.addEventListener('popstate', this.schedule);
    win.addEventListener('hashchange', this.schedule);
    win.document.addEventListener('visibilitychange', this.onVisibility);
    // pushState doesn't fire an event the isolated world can see; a cheap poll catches it.
    this.lastHref = win.location.href;
    this.pollTimer = setInterval(() => {
      if (win.location.href !== this.lastHref) {
        this.lastHref = win.location.href;
        this.schedule();
      }
    }, URL_POLL_MS);
  }

  private isOwnNode(node: Node): boolean {
    if (this.ui.contains(node)) return true;
    const el = node instanceof Element ? node : node.parentElement;
    return Boolean(el?.closest('[data-console-guard]'));
  }

  stop(): void {
    const { win } = this.opts;
    this.observer?.disconnect();
    this.observer = null;
    win.removeEventListener('popstate', this.schedule);
    win.removeEventListener('hashchange', this.schedule);
    win.document.removeEventListener('visibilitychange', this.onVisibility);
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.clearTimers();
    this.confirmGuard.destroy();
    this.tint.clear();
    this.reserve.clear();
    this.ui.destroy();
  }

  updateSettings(settings: Settings): void {
    this.settings = settings;
    this.lastKey = '';
    this.evaluate();
  }

  /** Hide the banner on this page until reload (from the popup). */
  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    this.lastKey = '';
    this.evaluate();
  }

  get isHidden(): boolean {
    return this.hidden;
  }

  /** Debounced re-detection (trailing, with a max wait so constant DOM churn can't starve it). */
  schedule = (): void => {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(this.flush, DEBOUNCE_MS);
    if (!this.maxWaitTimer) this.maxWaitTimer = setTimeout(this.flush, MAX_WAIT_MS);
  };

  private flush = (): void => {
    this.clearTimers();
    this.evaluate();
  };

  private clearTimers(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    if (this.maxWaitTimer) clearTimeout(this.maxWaitTimer);
    this.debounceTimer = null;
    this.maxWaitTimer = null;
  }

  private onVisibility = (): void => {
    if (this.opts.win.document.visibilityState === 'visible') this.schedule();
  };

  private emptyStatus(): TabStatus {
    return {
      cloud: this.opts.detector.cloud,
      enabled: this.settings.clouds[this.opts.detector.cloud].enabled,
      identity: null,
      env: null,
      ruleId: null,
      alias: null,
      showBadge: false,
      confirmActive: false,
    };
  }

  private detect(): Identity | null {
    const { win, detector } = this.opts;
    try {
      let cookie = '';
      try {
        cookie = win.document.cookie;
      } catch {
        /* sandboxed */
      }
      return detector.detect({ url: new URL(win.location.href), doc: win.document, cookie });
    } catch (err) {
      if (!this.errorLogged) {
        this.errorLogged = true;
        console.debug('[Console Guard] detection failed; will keep trying', err);
      }
      return null;
    }
  }

  /** Detects, resolves and renders. Safe to call at any time. */
  evaluate(): TabStatus {
    const { detector } = this.opts;
    const cloudSettings = this.settings.clouds[detector.cloud];
    const identity = cloudSettings.enabled ? this.detect() : null;
    const match = cloudSettings.enabled ? resolveEnvironment(this.settings, identity) : null;

    const status: TabStatus = {
      cloud: detector.cloud,
      enabled: cloudSettings.enabled,
      identity,
      env: match?.env ?? null,
      ruleId: match?.rule.id ?? null,
      alias: match?.alias ?? null,
      showBadge: cloudSettings.enabled && cloudSettings.badge,
      confirmActive: Boolean(cloudSettings.enabled && cloudSettings.confirmMode && match?.env.confirmDestructive),
    };

    const key = JSON.stringify({ status, hidden: this.hidden, s: this.settings });
    if (key === this.lastKey) {
      // Nothing changed, but the SPA may have thrown away our nodes.
      if (this.ui.bannerVisible) this.ui.ensureAttached();
      this.tint.ensureAttached();
      this.reserve.ensureAttached();
      return this.current;
    }
    this.lastKey = key;
    this.current = status;
    this.render(status);
    try {
      this.opts.report(status);
    } catch {
      /* extension context invalidated (e.g. after an update) */
    }
    return status;
  }

  private render(status: TabStatus): void {
    const { detector } = this.opts;
    const cloudSettings = this.settings.clouds[detector.cloud];
    const { identity, env } = status;

    let view: BannerView | null = null;
    if (status.enabled && cloudSettings.banner && !this.hidden && identity) {
      const id = identity.accountId
        ? identity.cloud === 'aws'
          ? formatAccountId(identity.accountId)
          : identity.accountId
        : undefined;
      const name = status.alias ?? identity.accountName;
      const base = {
        cloudLabel: CLOUD_LABELS[detector.cloud],
        accountName: name && name !== id ? name : undefined,
        accountId: id,
        principal: principalOf(identity),
        directory:
          identity.cloud === 'gcp' && identity.directory ? `org ${identity.directory}` : identity.directory ?? identity.directoryDomain,
        position: this.settings.banner.position,
      };
      if (env) {
        view = { ...base, envLabel: env.label, color: env.color, frame: env.frame, unmatched: false };
      } else if (this.settings.banner.showUnmatched) {
        view = { ...base, envLabel: 'UNCLASSIFIED', color: UNMATCHED_COLOR, frame: false, unmatched: true };
      }
    }
    this.ui.showBanner(view);
    this.reserve.set(view && this.settings.banner.reserveSpace ? reserveSpaceCss(view.position) : '');

    if (status.enabled && cloudSettings.headerTint && env) {
      this.tint.set(tintCss(detector.headerSelectors, env.color, detector.headerTone));
    } else {
      this.tint.clear();
    }

    this.confirmGuard.update(status.confirmActive, this.settings.confirm.words);
  }

  private ask(label: string): Promise<boolean> {
    const { env, identity } = this.current;
    if (!env) return Promise.resolve(true);
    return this.ui.confirm({
      envLabel: env.label,
      color: env.color,
      actionLabel: label,
      account: identity ? `${CLOUD_LABELS[identity.cloud]} ${accountLabel(identity, this.current.alias)}` : 'this account',
      requireTyping: this.settings.confirm.requireTyping,
    });
  }
}

/**
 * Runs in console subframes: no detection or banner, just confirm mode driven by the
 * top frame's status (relayed by the background worker).
 */
export class FrameGuard {
  private readonly ui: PageUi;
  private readonly confirmGuard: ConfirmGuard;
  private status: TabStatus | null = null;
  private requireTyping = false;

  constructor(win: Window, trustedClicksOnly = true) {
    this.ui = new PageUi(win.document);
    this.confirmGuard = new ConfirmGuard({
      win,
      isOwnUi: (t) => this.ui.contains(t),
      ask: (label) => this.ask(label),
      trustedOnly: trustedClicksOnly,
    });
  }

  update(status: TabStatus | null, settings: Settings): void {
    this.status = status;
    this.requireTyping = settings.confirm.requireTyping;
    this.confirmGuard.update(Boolean(status?.confirmActive), settings.confirm.words);
  }

  private ask(label: string): Promise<boolean> {
    const env = this.status?.env;
    if (!env || !this.status) return Promise.resolve(true);
    const identity = this.status.identity;
    return this.ui.confirm({
      envLabel: env.label,
      color: env.color,
      actionLabel: label,
      account: identity ? `${CLOUD_LABELS[identity.cloud]} ${accountLabel(identity, this.status.alias)}` : 'this account',
      requireTyping: this.requireTyping,
    });
  }
}

import { mix, textColorFor } from '../shared/color';

export const HOST_TAG = 'console-guard-root';

export interface BannerView {
  envLabel: string;
  color: string;
  cloudLabel: string;
  /** e.g. "acme-prod" */
  accountName?: string;
  /** e.g. "1234-5678-9012" */
  accountId?: string;
  /** e.g. "AdministratorAccess / jane@example.com" */
  principal?: string;
  directory?: string;
  frame: boolean;
  position: 'top' | 'bottom';
  /** Account detected but no rule matched. */
  unmatched: boolean;
}

export interface ConfirmRequest {
  envLabel: string;
  color: string;
  actionLabel: string;
  account: string;
  requireTyping: boolean;
}

export const BANNER_HEIGHT = 24;

const STYLES = `
:host { all: initial; }
* { box-sizing: border-box; }
.bar {
  position: fixed; left: 0; right: 0; height: ${BANNER_HEIGHT}px; z-index: 2147483647;
  display: flex; align-items: center; justify-content: center; gap: 10px; padding: 0 12px;
  font: 600 12px/1 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; letter-spacing: .02em;
  white-space: nowrap; overflow: hidden; pointer-events: none;
  box-shadow: 0 1px 4px rgba(0,0,0,.35); transition: opacity .12s ease;
}
.bar.top { top: 0; }
.bar.bottom { bottom: 0; }
.bar.peek { opacity: .12; }
.bar.unmatched { background-image: repeating-linear-gradient(45deg, rgba(255,255,255,.08) 0 8px, transparent 8px 16px); }
.env { padding: 3px 8px; border-radius: 3px; font-weight: 800; letter-spacing: .08em; }
.details { display: flex; gap: 10px; align-items: center; overflow: hidden; text-overflow: ellipsis; }
.details > span { overflow: hidden; text-overflow: ellipsis; }
.muted { opacity: .8; font-weight: 500; }
.frame {
  position: fixed; inset: 0; z-index: 2147483646; pointer-events: none;
  border: 3px solid var(--cg-color);
}
.backdrop {
  position: fixed; inset: 0; z-index: 2147483647; background: rgba(0,0,0,.55);
  display: flex; align-items: center; justify-content: center;
  font: 14px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
}
.dialog {
  width: min(460px, calc(100vw - 32px)); background: #fff; color: #1a1a1a; border-radius: 8px;
  overflow: hidden; box-shadow: 0 12px 40px rgba(0,0,0,.45);
}
.dialog-head { padding: 12px 16px; font-weight: 800; font-size: 15px; letter-spacing: .04em; }
.dialog-body { padding: 16px; }
.dialog-body p { margin: 0 0 12px; }
.dialog-body strong { word-break: break-word; }
.dialog-body label { display: block; margin: 12px 0 4px; font-weight: 600; }
.dialog-body input {
  width: 100%; padding: 8px 10px; font: inherit; border: 1px solid #888; border-radius: 4px; color: #1a1a1a; background: #fff;
}
.actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; }
.actions button {
  font: 600 14px/1 system-ui, sans-serif; padding: 9px 14px; border-radius: 4px; cursor: pointer;
  border: 1px solid #888; background: #f3f3f3; color: #1a1a1a;
}
.actions button.danger { border-color: transparent; }
.actions button:disabled { opacity: .45; cursor: not-allowed; }
.actions button:focus-visible, .dialog-body input:focus-visible { outline: 3px solid #2563eb; outline-offset: 1px; }
[hidden] { display: none !important; }
`;

function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * Everything Console Guard draws lives in one shadow root attached to <html>,
 * so console CSS can't restyle it and SPA re-renders of <body> don't remove it.
 */
export class PageUi {
  readonly host: HTMLElement;
  private readonly root: ShadowRoot;
  private readonly bar: HTMLDivElement;
  private readonly frame: HTMLDivElement;
  private view: BannerView | null = null;
  private pendingConfirm: { resolve: (ok: boolean) => void; node: HTMLElement } | null = null;
  private peekFrame = 0;

  constructor(private readonly doc: Document) {
    this.host = doc.createElement(HOST_TAG);
    this.host.setAttribute('data-console-guard', '');
    this.root = this.host.attachShadow({ mode: 'open' });
    const style = el(doc, 'style');
    style.textContent = STYLES;
    this.frame = el(doc, 'div', 'frame');
    this.frame.hidden = true;
    this.bar = el(doc, 'div', 'bar top');
    this.bar.hidden = true;
    this.bar.setAttribute('role', 'status');
    this.bar.setAttribute('aria-label', 'Console Guard environment');
    this.root.append(style, this.frame, this.bar);
    doc.defaultView?.addEventListener('mousemove', this.onMouseMove, { passive: true, capture: true });
    this.ensureAttached();
  }

  /** Re-attaches the host if the page removed it. */
  ensureAttached(): void {
    if (!this.host.isConnected) this.doc.documentElement.appendChild(this.host);
  }

  contains(node: EventTarget | null): boolean {
    return node === this.host || (node instanceof Node && this.root.contains(node));
  }

  showBanner(view: BannerView | null): void {
    this.view = view;
    this.ensureAttached();
    if (!view) {
      this.bar.hidden = true;
      this.frame.hidden = true;
      return;
    }
    const fg = textColorFor(view.color);
    this.bar.className = `bar ${view.position}${view.unmatched ? ' unmatched' : ''}`;
    this.bar.style.background = view.color;
    this.bar.style.color = fg;
    this.bar.replaceChildren();

    const env = el(this.doc, 'span', 'env', view.envLabel);
    env.style.background = fg;
    env.style.color = view.color;
    const details = el(this.doc, 'span', 'details');
    details.append(el(this.doc, 'span', 'muted', view.cloudLabel));
    if (view.accountName) details.append(el(this.doc, 'span', 'account', view.accountName));
    if (view.accountId) details.append(el(this.doc, 'span', view.accountName ? 'muted' : 'account', view.accountId));
    if (view.directory) details.append(el(this.doc, 'span', 'muted', view.directory));
    if (view.principal) details.append(el(this.doc, 'span', 'principal', view.principal));
    this.bar.append(env, details);
    this.bar.setAttribute(
      'aria-label',
      `Console Guard: ${view.envLabel} ${view.cloudLabel} ${view.accountName ?? ''} ${view.accountId ?? ''}`.trim(),
    );
    this.bar.hidden = false;

    this.frame.hidden = !view.frame;
    this.frame.style.setProperty('--cg-color', view.color);
  }

  get bannerVisible(): boolean {
    return !this.bar.hidden;
  }

  get confirmOpen(): boolean {
    return this.pendingConfirm !== null;
  }

  /** The bar is click-through; fade it while the pointer is over it so the console underneath is visible. */
  private onMouseMove = (e: MouseEvent): void => {
    if (this.bar.hidden || this.peekFrame) return;
    const win = this.doc.defaultView;
    const schedule = win?.requestAnimationFrame?.bind(win) ?? ((cb: FrameRequestCallback) => setTimeout(cb, 16));
    this.peekFrame = schedule(() => {
      this.peekFrame = 0;
      const rect = this.bar.getBoundingClientRect();
      const inside = e.clientY >= rect.top - 4 && e.clientY <= rect.bottom + 4;
      this.bar.classList.toggle('peek', inside);
    }) as number;
  };

  confirm(req: ConfirmRequest): Promise<boolean> {
    this.cancelConfirm();
    this.ensureAttached();
    const d = this.doc;
    const backdrop = el(d, 'div', 'backdrop');
    const dialog = el(d, 'div', 'dialog');
    dialog.setAttribute('role', 'alertdialog');
    dialog.setAttribute('aria-modal', 'true');
    const titleId = 'cg-confirm-title';
    const bodyId = 'cg-confirm-body';
    dialog.setAttribute('aria-labelledby', titleId);
    dialog.setAttribute('aria-describedby', bodyId);

    const head = el(d, 'div', 'dialog-head', `⚠ ${req.envLabel}: confirm destructive action`);
    head.id = titleId;
    head.style.background = req.color;
    head.style.color = textColorFor(req.color);

    const body = el(d, 'div', 'dialog-body');
    const p = el(d, 'p');
    p.id = bodyId;
    p.append('You clicked ', el(d, 'strong', undefined, `“${req.actionLabel}”`), ' in ');
    p.append(el(d, 'strong', undefined, req.account), '. Are you sure?');
    body.append(p);

    let input: HTMLInputElement | null = null;
    if (req.requireTyping) {
      const label = el(d, 'label', undefined, `Type ${req.envLabel} to continue`);
      label.htmlFor = 'cg-confirm-input';
      input = el(d, 'input');
      input.id = 'cg-confirm-input';
      input.autocomplete = 'off';
      input.spellcheck = false;
      body.append(label, input);
    }

    const actions = el(d, 'div', 'actions');
    const cancel = el(d, 'button', 'cancel', 'Cancel');
    cancel.type = 'button';
    const ok = el(d, 'button', 'danger', 'Continue');
    ok.type = 'button';
    ok.style.background = req.color;
    ok.style.color = textColorFor(req.color);
    actions.append(cancel, ok);
    body.append(actions);
    dialog.append(head, body);
    backdrop.append(dialog);

    const typedOk = () => !input || input.value.trim().toLowerCase() === req.envLabel.trim().toLowerCase();
    ok.disabled = !typedOk();

    return new Promise<boolean>((resolve) => {
      const finish = (result: boolean) => {
        if (this.pendingConfirm?.node !== backdrop) return;
        this.pendingConfirm = null;
        backdrop.remove();
        resolve(result);
      };
      this.pendingConfirm = { resolve: finish, node: backdrop };
      cancel.addEventListener('click', () => finish(false));
      ok.addEventListener('click', () => {
        if (typedOk()) finish(true);
      });
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) finish(false);
      });
      input?.addEventListener('input', () => {
        ok.disabled = !typedOk();
      });
      // Keep keystrokes away from console keyboard shortcuts while the dialog is open.
      backdrop.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Escape') {
          e.preventDefault();
          finish(false);
        } else if (e.key === 'Enter' && e.target === input && typedOk()) {
          e.preventDefault();
          finish(true);
        }
      });
      this.root.append(backdrop);
      (input ?? cancel).focus();
    });
  }

  cancelConfirm(): void {
    this.pendingConfirm?.resolve(false);
  }

  get currentView(): BannerView | null {
    return this.view;
  }

  destroy(): void {
    this.cancelConfirm();
    this.doc.defaultView?.removeEventListener('mousemove', this.onMouseMove, { capture: true });
    this.host.remove();
  }
}

/** CSS that tints the console header with the environment color. */
export function tintCss(selectors: readonly string[], color: string, tone: 'dark' | 'light'): string {
  const bg = tone === 'dark' ? mix(color, '#000000', 0.35) : mix(color, '#ffffff', 0.82);
  return `${selectors.join(',\n')} {\n  background-color: ${bg} !important;\n  background-image: none !important;\n  box-shadow: inset 0 -3px 0 ${color} !important;\n}\n`;
}

/**
 * CSS that makes room for the banner instead of covering the console. `contain: layout` makes
 * <body> the containing block for the console's fixed/absolute elements, so full-viewport
 * layouts shift too, while the banner (a child of <html>) stays pinned to the viewport.
 * Opt-in: popovers positioned with viewport coordinates can end up slightly offset.
 */
export function reserveSpaceCss(position: 'top' | 'bottom'): string {
  const margin = position === 'top' ? 'margin-top' : 'margin-bottom';
  return `body {\n  ${margin}: ${BANNER_HEIGHT}px !important;\n  min-height: calc(100vh - ${BANNER_HEIGHT}px) !important;\n  contain: layout !important;\n}\n`;
}

/** A <style> element in the page (outside our shadow root) that we can update or remove. */
export class PageStyle {
  private style: HTMLStyleElement | null = null;
  private css = '';

  constructor(
    private readonly doc: Document,
    private readonly name: string,
  ) {}

  set(css: string): void {
    this.css = css;
    if (!css) {
      this.clear();
      return;
    }
    this.ensureAttached();
  }

  clear(): void {
    this.css = '';
    this.style?.remove();
    this.style = null;
  }

  ensureAttached(): void {
    if (!this.css) return;
    if (!this.style) {
      this.style = this.doc.createElement('style');
      this.style.setAttribute('data-console-guard', this.name);
    }
    if (this.style.textContent !== this.css) this.style.textContent = this.css;
    if (!this.style.isConnected) (this.doc.head ?? this.doc.documentElement).appendChild(this.style);
  }

  get cssText(): string {
    return this.css;
  }
}

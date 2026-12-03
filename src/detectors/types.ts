import type { CloudId, Identity } from '../shared/types';

export interface DetectContext {
  url: URL;
  doc: Document;
  /** document.cookie (only non-HttpOnly cookies are visible, which is all we use). */
  cookie: string;
}

export type IdentityFields = Omit<Identity, 'cloud' | 'sources'>;

export interface Strategy {
  name: string;
  /**
   * 'page': the signal belongs to this page (URL, page DOM) and is trusted.
   * 'shared': the signal is shared across tabs (e.g. a cookie) and may describe a different
   * session; it's ignored if it disagrees with a page signal about the account ID.
   */
  scope: 'page' | 'shared';
  run(ctx: DetectContext): IdentityFields | null | undefined;
}

export interface Detector {
  cloud: CloudId;
  matchesHost(hostname: string): boolean;
  detect(ctx: DetectContext): Identity | null;
  /** Elements to tint with the environment color. Best-effort; missing elements are fine. */
  headerSelectors: readonly string[];
  /** Whether the console header is dark (tint with a dark shade) or light (tint with a pale shade). */
  headerTone: 'dark' | 'light';
}

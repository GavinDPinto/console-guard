import type { Detector, IdentityFields, Strategy } from './types';
import { firstAttr, firstText, readCookie, runStrategies, safeDecode } from './util';

const ACCOUNT_ID = /(?<!\d)(\d{4})-?(\d{4})-?(\d{4})(?!\d)/;

/** "1234-5678-9012" / "123456789012" -> "123456789012", else undefined. */
export function parseAccountId(text: string | undefined | null): string | undefined {
  if (!text) return undefined;
  const m = ACCOUNT_ID.exec(text);
  return m ? `${m[1]}${m[2]}${m[3]}` : undefined;
}

export function formatAccountId(id: string): string {
  return /^\d{12}$/.test(id) ? `${id.slice(0, 4)}-${id.slice(4, 8)}-${id.slice(8)}` : id;
}

export interface ParsedArn {
  accountId?: string;
  role?: string;
  user?: string;
  sso: boolean;
}

/** IAM Identity Center roles look like AWSReservedSSO_<PermissionSet>_<16 hex>. */
export function ssoPermissionSet(roleName: string): string | undefined {
  const m = /^AWSReservedSSO_(.+)_[0-9a-f]{16}$/i.exec(roleName);
  return m?.[1];
}

/**
 * Parses STS/IAM ARNs:
 *   arn:aws:sts::123456789012:assumed-role/AWSReservedSSO_Admin_0123456789abcdef/jane@example.com
 *   arn:aws:iam::123456789012:user/path/bob
 *   arn:aws:iam::123456789012:root
 */
export function parseArn(arn: string | undefined | null): ParsedArn | null {
  if (!arn) return null;
  const m = /^arn:aws(?:-[a-z-]+)?:(?:sts|iam)::(\d{12}):(.+)$/.exec(arn.trim());
  if (!m) return null;
  const accountId = m[1]!;
  const resource = m[2]!;
  const parts = resource.split('/');
  const kind = parts[0];
  if (kind === 'assumed-role' && parts.length >= 2) {
    const roleName = parts[1]!;
    const permissionSet = ssoPermissionSet(roleName);
    return {
      accountId,
      role: permissionSet ?? roleName,
      ...(parts.length > 2 ? { user: parts.slice(2).join('/') } : {}),
      sso: permissionSet !== undefined,
    };
  }
  if (kind === 'user' || kind === 'federated-user') {
    return { accountId, user: parts[parts.length - 1], sso: false };
  }
  if (kind === 'root') return { accountId, user: 'root', sso: false };
  return { accountId, sso: false };
}

/**
 * Parses the account menu label, e.g.
 *   "AdministratorAccess/jane@example.com @ acme-prod"
 *   "bob @ 1234-5678-9012"
 *   "AWSReservedSSO_ReadOnly_0123456789abcdef/jane"
 */
export function parseMenuLabel(label: string | undefined): IdentityFields {
  if (!label) return {};
  const out: IdentityFields = {};
  let principal = label.trim();
  const at = principal.lastIndexOf(' @ ');
  if (at >= 0) {
    const account = principal.slice(at + 3).trim();
    principal = principal.slice(0, at).trim();
    const id = /^[\d-]+$/.test(account) ? parseAccountId(account) : undefined;
    if (id) out.accountId = id;
    else if (account) out.accountName = account;
  }
  if (principal) {
    const slash = principal.indexOf('/');
    if (slash > 0) {
      const role = principal.slice(0, slash);
      out.role = ssoPermissionSet(role) ?? role;
      const user = principal.slice(slash + 1);
      if (user) out.user = user;
    } else {
      out.user = principal;
    }
  }
  return out;
}

/** Recursively finds the first string value whose key matches one of `keys` (case-insensitive). */
function findKey(obj: unknown, keys: readonly string[], depth = 0): string | undefined {
  if (depth > 4 || typeof obj !== 'object' || obj === null) return undefined;
  const wanted = keys.map((k) => k.toLowerCase());
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'string' && v && wanted.includes(k.toLowerCase())) return v;
  }
  for (const v of Object.values(obj)) {
    const found = findKey(v, keys, depth + 1);
    if (found) return found;
  }
  return undefined;
}

const NAV_ROOTS = [
  '#awsc-navigation-container',
  '[data-testid="awsc-nav-header"]',
  '#awsc-nav-header',
  'header',
  'nav',
];

const MENU_BUTTON_SELECTORS = [
  '[data-testid="awsc-nav-account-menu-button"] [title]',
  '[data-testid="awsc-nav-account-menu-button"]',
  '#nav-usernameMenu .nav-elt-label',
  '#nav-usernameMenu',
];

const ACCOUNT_ID_SELECTORS = [
  '[data-testid="awsc-copy-accountid"]',
  '[data-testid="account-detail-menu"] [data-testid*="account-id"]',
  '[data-testid="account-detail-menu"]',
  '#awsc-login-display-name-account',
  '#menu--account [data-testid*="account"]',
];

const strategies: Strategy[] = [
  {
    // <meta name="awsc-session-data" content='{"accountId":"...","sessionARN":"..."}'>
    name: 'aws:session-meta',
    scope: 'page',
    run({ doc }) {
      const content = doc.querySelector('meta[name="awsc-session-data"]')?.getAttribute('content');
      if (!content) return null;
      const data: unknown = JSON.parse(content);
      const arn = parseArn(findKey(data, ['sessionARN', 'sessionArn', 'arn']));
      const accountId = parseAccountId(findKey(data, ['accountId'])) ?? arn?.accountId;
      return {
        accountId,
        accountName: findKey(data, ['accountAlias', 'alias']),
        role: arn?.role,
        user: arn?.user,
      };
    },
  },
  {
    name: 'aws:nav-menu',
    scope: 'page',
    run({ doc }) {
      const label =
        firstAttr(doc, ['[data-testid="awsc-nav-account-menu-button"] [title]'], 'title') ??
        firstText(doc, MENU_BUTTON_SELECTORS);
      const fields = parseMenuLabel(label);
      if (!fields.accountId) {
        for (const root of NAV_ROOTS) {
          const scope = doc.querySelector(root);
          if (!scope) continue;
          const id = parseAccountId(firstText(scope, ACCOUNT_ID_SELECTORS));
          if (id) {
            fields.accountId = id;
            break;
          }
        }
      }
      if (!fields.accountId) fields.accountId = parseAccountId(firstText(doc, ACCOUNT_ID_SELECTORS));
      return fields;
    },
  },
  {
    // Multi-session URLs: https://123456789012-abcd1234.us-east-1.console.aws.amazon.com/
    name: 'aws:multi-session-host',
    scope: 'page',
    run({ url }) {
      const m = /^(\d{12})-[a-z0-9]+\./i.exec(url.hostname);
      return m ? { accountId: m[1] } : null;
    },
  },
  {
    // aws-userInfo is a non-HttpOnly cookie shared by every console tab. With multi-session
    // enabled it can describe another session, so it only fills gaps.
    name: 'aws:userinfo-cookie',
    scope: 'shared',
    run({ cookie }) {
      const raw = readCookie(cookie, 'aws-userInfo');
      if (!raw) return null;
      const data = JSON.parse(safeDecode(raw)) as Record<string, unknown>;
      const arn = parseArn(typeof data.arn === 'string' ? data.arn : undefined);
      return {
        accountId: arn?.accountId,
        accountName: typeof data.alias === 'string' ? data.alias : undefined,
        role: arn?.role,
        user: arn?.user,
      };
    },
  },
];

export const awsDetector: Detector = {
  cloud: 'aws',
  matchesHost: (host) => host === 'console.aws.amazon.com' || host.endsWith('.console.aws.amazon.com'),
  detect: (ctx) => runStrategies('aws', strategies, ctx, { normalizeId: (id) => parseAccountId(id) ?? id }),
  headerSelectors: [
    '#awsc-navigation-container header',
    '#awsc-top-navigation',
    '[data-testid="awsc-nav-header"]',
    '#awsc-nav-header',
    '#nav-menubar',
  ],
  headerTone: 'dark',
};

import type { Detector, Strategy } from './types';
import { firstText, runStrategies, safeDecode, textOf } from './util';

const GUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const SUBSCRIPTION_IN_URL = new RegExp(`(?:/subscriptions/|subscriptionId[=/:])(${GUID})`, 'i');

/** Finds the subscription ID in a portal URL (path, hash, or URL-encoded resource IDs in the hash). */
export function subscriptionFromUrl(url: URL): string | undefined {
  const haystack = safeDecode(`${url.pathname}${url.search}${url.hash}`);
  return SUBSCRIPTION_IN_URL.exec(haystack)?.[1]?.toLowerCase();
}

/** "#@contoso.onmicrosoft.com/resource/..." or "/contoso.onmicrosoft.com/#home" -> "contoso.onmicrosoft.com" */
export function tenantFromUrl(url: URL): string | undefined {
  const fromHash = /^#@([^/?#]+)/.exec(url.hash)?.[1];
  if (fromHash) return safeDecode(fromHash).toLowerCase();
  const firstSegment = url.pathname.split('/').filter(Boolean)[0];
  if (firstSegment && (firstSegment.includes('.') || new RegExp(`^${GUID}$`, 'i').test(firstSegment))) {
    return safeDecode(firstSegment).toLowerCase();
  }
  return undefined;
}

/** The "Subscription" row of a resource's Essentials panel. */
function essentialsSubscriptionName(doc: Document): string | undefined {
  for (const label of Array.from(doc.querySelectorAll('.fxc-essentials-label'))) {
    const text = textOf(label) ?? '';
    if (!/^subscription\b/i.test(text) || /\bid\b/i.test(text)) continue;
    let container: Element | null = label.parentElement;
    for (let i = 0; i < 3 && container; i++, container = container.parentElement) {
      const value = textOf(container.querySelector('.fxc-essentials-value'));
      if (value) return value;
    }
  }
  return undefined;
}

const strategies: Strategy[] = [
  {
    name: 'azure:url',
    scope: 'page',
    run({ url }) {
      return { accountId: subscriptionFromUrl(url), directoryDomain: tenantFromUrl(url) };
    },
  },
  {
    // Top bar "avatar menu": signed-in user and current directory name.
    name: 'azure:avatar-menu',
    scope: 'page',
    run({ doc }) {
      return {
        user: firstText(doc, ['.fxs-avatarmenu-username', '.fxs-avatarmenu-header .fxs-avatarmenu-username']),
        directory: firstText(doc, ['.fxs-avatarmenu-tenant', '.fxs-avatarmenu-tenant-container']),
      };
    },
  },
  {
    name: 'azure:essentials',
    scope: 'page',
    run({ doc }) {
      return { accountName: essentialsSubscriptionName(doc) };
    },
  },
];

export const azureDetector: Detector = {
  cloud: 'azure',
  matchesHost: (host) => host === 'portal.azure.com' || host.endsWith('.portal.azure.com'),
  detect: (ctx) => {
    const identity = runStrategies('azure', strategies, ctx);
    // A signed-in user alone doesn't identify a subscription or directory.
    if (identity && !identity.accountId && !identity.accountName && !identity.directory && !identity.directoryDomain) {
      return null;
    }
    return identity;
  },
  headerSelectors: ['.fxs-topbar', 'header.fxs-topbar'],
  headerTone: 'dark',
};

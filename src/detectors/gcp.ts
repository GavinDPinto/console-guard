import type { Detector, Strategy } from './types';
import { firstAttr, firstText, runStrategies } from './util';

/**
 * Project IDs: 6-30 chars, lowercase letters, digits and hyphens, starting with a letter.
 * Legacy domain-scoped projects look like "example.com:my-project".
 */
const PROJECT_ID = /^(?:[a-z0-9.-]+\.[a-z]{2,}:)?[a-z][a-z0-9-]{4,28}[a-z0-9]$/;

export function isProjectId(value: string | null | undefined): value is string {
  return typeof value === 'string' && PROJECT_ID.test(value);
}

const SWITCHER_SELECTORS = [
  '[data-prober="cloud-console-core-functions-project-switcher"] .cfc-switcher-button-label-text',
  '.cfc-switcher-button .cfc-switcher-button-label-text',
  '[data-prober="cloud-console-core-functions-project-switcher"]',
  'pcc-purview-switcher button',
  '.cfc-switcher-button',
];

const TITLE_SUFFIX = /\s*[–—-]\s*Google Cloud( Platform)?( [Cc]onsole)?\s*$/;
const NOT_A_PROJECT = /^(select a project|google cloud|no organization|loading)/i;

/**
 * "VM instances – Compute Engine – acme-prod – Google Cloud console" -> "acme-prod".
 * Titles with fewer segments ("Reports – Billing – Google Cloud console") often have no
 * project at all, so they're ignored rather than risk reporting "Billing" as the project.
 */
export function projectNameFromTitle(title: string): string | undefined {
  if (!TITLE_SUFFIX.test(title)) return undefined;
  const parts = title.replace(TITLE_SUFFIX, '').split(/\s+[–—]\s+/);
  if (parts.length < 3) return undefined;
  const name = parts[parts.length - 1]!.trim();
  return name && !NOT_A_PROJECT.test(name) ? name : undefined;
}

const strategies: Strategy[] = [
  {
    // ?project=acme-prod&organizationId=1234 is present on nearly every console URL.
    name: 'gcp:url',
    scope: 'page',
    run({ url }) {
      const project = url.searchParams.get('project');
      const pathProject = /\/projects\/([^/?#]+)/.exec(url.pathname)?.[1];
      const org = url.searchParams.get('organizationId');
      return {
        accountId: isProjectId(project) ? project : isProjectId(pathProject) ? pathProject : undefined,
        directory: org && /^\d+$/.test(org) ? org : undefined,
      };
    },
  },
  {
    name: 'gcp:project-switcher',
    scope: 'page',
    run({ doc }) {
      const label = firstText(doc, SWITCHER_SELECTORS);
      return label && !NOT_A_PROJECT.test(label) ? { accountName: label } : null;
    },
  },
  {
    name: 'gcp:title',
    scope: 'page',
    run({ doc }) {
      const name = projectNameFromTitle(doc.title);
      return name ? { accountName: name } : null;
    },
  },
  {
    // Standard Google account chip: aria-label="Google Account: Jane Doe (jane@example.com)"
    name: 'gcp:account-chip',
    scope: 'page',
    run({ doc }) {
      const label = firstAttr(doc, ['a[aria-label^="Google Account:"]', '[aria-label^="Google Account:"]'], 'aria-label');
      const email = label ? /\(([^()\s]+@[^()\s]+)\)/.exec(label)?.[1] : undefined;
      return email ? { user: email } : null;
    },
  },
];

export const gcpDetector: Detector = {
  cloud: 'gcp',
  matchesHost: (host) => host === 'console.cloud.google.com',
  detect: (ctx) => {
    const identity = runStrategies('gcp', strategies, ctx);
    // A signed-in user alone doesn't identify a project.
    if (identity && !identity.accountId && !identity.accountName && !identity.directory) return null;
    return identity;
  },
  headerSelectors: ['.cfc-platform-bar', 'cfc-platform-bar', 'pcc-platform-bar', '.pcc-platform-bar-container'],
  headerTone: 'light',
};


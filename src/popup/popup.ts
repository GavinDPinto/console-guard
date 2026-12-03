import { formatAccountId } from '../detectors/aws';
import { textColorFor } from '../shared/color';
import type { GetStatusMessage, SetHiddenMessage, StatusResponse } from '../shared/messages';
import { CLOUD_LABELS, type Identity, type Rule } from '../shared/types';

const content = document.getElementById('content')!;

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
}

/** Options page URL that pre-fills a new rule for this account. */
export function newRuleUrl(identity: Identity): string {
  const draft: Partial<Rule> = identity.accountId
    ? { cloud: identity.cloud, matchType: 'exact', field: 'id', pattern: identity.accountId }
    : identity.accountName
      ? { cloud: identity.cloud, matchType: 'exact', field: 'name', pattern: identity.accountName }
      : { cloud: identity.cloud, matchType: 'exact', field: 'directory', pattern: identity.directory ?? identity.directoryDomain ?? '' };
  return chrome.runtime.getURL(`options/options.html#new=${encodeURIComponent(JSON.stringify(draft))}`);
}

async function activeTabId(): Promise<number | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.id;
}

function render(tabId: number, res: StatusResponse): void {
  const { status, hidden } = res;
  const id = status.identity;
  content.replaceChildren();

  if (!status.enabled) {
    content.append(h('p', { className: 'muted' }, `Console Guard is turned off for ${CLOUD_LABELS[status.cloud]}.`));
    return;
  }
  if (!id) {
    content.append(
      h('p', {}, `This is the ${CLOUD_LABELS[status.cloud]} console, but no account could be detected yet.`),
      h('p', { className: 'muted' }, 'Detection retries as the page changes. If it never works, the console layout may have changed.'),
    );
    return;
  }

  const color = status.env?.color ?? '#4b5563';
  const envBox = h('div', { className: 'env' }, status.env?.label ?? 'UNCLASSIFIED', h('small', {}, CLOUD_LABELS[status.cloud]));
  envBox.style.background = color;
  envBox.style.color = textColorFor(color);
  content.append(envBox);

  const dl = h('dl');
  const row = (label: string, value: string | undefined | null) => {
    if (value) dl.append(h('dt', {}, label), h('dd', {}, value));
  };
  const idLabel = { aws: 'Account ID', gcp: 'Project ID', azure: 'Subscription' }[status.cloud];
  const nameLabel = { aws: 'Alias', gcp: 'Project', azure: 'Sub. name' }[status.cloud];
  row(idLabel, id.accountId && status.cloud === 'aws' ? formatAccountId(id.accountId) : id.accountId);
  row(nameLabel, status.alias ?? id.accountName);
  row('Role', id.role);
  row('User', id.user);
  row(status.cloud === 'gcp' ? 'Org ID' : 'Directory', id.directory);
  row('Tenant', id.directoryDomain);
  content.append(dl);

  const actions = h('div', { className: 'actions' });
  const addRule = h('button', { type: 'button', className: status.env ? '' : 'primary' }, status.env ? 'Add rule for this account' : 'Classify this account');
  addRule.addEventListener('click', () => {
    chrome.tabs.create({ url: newRuleUrl(id) });
    window.close();
  });
  const hide = h('button', { type: 'button' }, hidden ? 'Show banner' : 'Hide banner on this page');
  hide.addEventListener('click', async () => {
    const msg: SetHiddenMessage = { type: 'cg:setHidden', hidden: !hidden };
    const next = (await chrome.tabs.sendMessage(tabId, msg, { frameId: 0 })) as StatusResponse;
    render(tabId, next);
  });
  actions.append(addRule, hide);
  content.append(actions);

  if (status.env && status.confirmActive) {
    content.append(h('p', { className: 'muted sources' }, 'Confirm mode is on: destructive buttons ask before running.'));
  }
  content.append(h('p', { className: 'muted sources' }, `Detected via ${id.sources.join(', ')}`));
}

async function main(): Promise<void> {
  document.getElementById('open-options')!.addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
    window.close();
  });
  const tabId = await activeTabId();
  if (tabId === undefined) return;
  try {
    const msg: GetStatusMessage = { type: 'cg:getStatus' };
    const res = (await chrome.tabs.sendMessage(tabId, msg, { frameId: 0 })) as StatusResponse | undefined;
    if (!res) throw new Error('no response');
    render(tabId, res);
  } catch {
    content.replaceChildren(
      h('p', {}, 'Console Guard runs on the AWS Console, Google Cloud console and Azure Portal.'),
      h('p', { className: 'muted' }, 'Open one of those (or reload the tab if you just installed the extension).'),
    );
  }
}

main();

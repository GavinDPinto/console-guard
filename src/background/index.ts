import { isMessage, type TabStatusBroadcast } from '../shared/messages';
import type { TabStatus } from '../shared/types';
import { badgeFor } from './badge';

const statusKey = (tabId: number) => `tab:${tabId}`;

/** Per-tab status lives in session storage so it survives service-worker restarts. */
async function getTabStatus(tabId: number): Promise<TabStatus | null> {
  const key = statusKey(tabId);
  const data = await chrome.storage.session.get(key);
  return (data[key] as TabStatus | undefined) ?? null;
}

async function setBadge(tabId: number, status: TabStatus | null): Promise<void> {
  const badge = badgeFor(status);
  await Promise.all([
    chrome.action.setBadgeText({ tabId, text: badge.text }),
    chrome.action.setBadgeBackgroundColor({ tabId, color: badge.color }),
    chrome.action.setBadgeTextColor?.({ tabId, color: badge.textColor }),
    chrome.action.setTitle({ tabId, title: badge.title }),
  ]);
}

async function onStatus(tabId: number, status: TabStatus): Promise<void> {
  await chrome.storage.session.set({ [statusKey(tabId)]: status });
  await setBadge(tabId, status);
  // Let console subframes (same tab) arm or disarm confirm mode.
  const broadcast: TabStatusBroadcast = { type: 'cg:tabStatus', status };
  chrome.tabs.sendMessage(tabId, broadcast).catch(() => undefined);
}

chrome.runtime.onMessage.addListener((msg: unknown, sender, sendResponse) => {
  if (!isMessage(msg)) return undefined;
  const tabId = sender.tab?.id;
  if (tabId === undefined) return undefined;

  if (msg.type === 'cg:status' && sender.frameId === 0) {
    onStatus(tabId, msg.status).catch((err) => console.debug('[Console Guard] badge update failed', err));
    return undefined;
  }
  if (msg.type === 'cg:getTabStatus') {
    getTabStatus(tabId).then(sendResponse, () => sendResponse(null));
    return true; // async response
  }
  return undefined;
});

chrome.tabs.onRemoved.addListener((tabId) => {
  chrome.storage.session.remove(statusKey(tabId)).catch(() => undefined);
});

// Defaults are not written on install: Chrome sync may still be downloading the user's config
// from another device, and loadSettings() already falls back to defaults when nothing is saved.
chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') {
    chrome.runtime.openOptionsPage().catch(() => undefined);
  }
});

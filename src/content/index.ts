import { detectorForHost } from '../detectors';
import { isMessage, type Message, type StatusResponse } from '../shared/messages';
import { isSettingsChange, loadSettings } from '../shared/storage';
import type { Settings, TabStatus } from '../shared/types';
import { FrameGuard, Guard } from './guard';

declare global {
  interface Window {
    __consoleGuardLoaded?: boolean;
  }
}

function send(message: Message): Promise<unknown> {
  try {
    return chrome.runtime.sendMessage(message).catch(() => undefined);
  } catch {
    // Extension was reloaded/updated; this orphaned script can't talk to it anymore.
    return Promise.resolve(undefined);
  }
}

function onSettingsChanged(cb: (settings: Settings) => void): void {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync' || !isSettingsChange(changes)) return;
    loadSettings(chrome.storage.sync).then(cb, () => undefined);
  });
}

async function main(): Promise<void> {
  if (window.__consoleGuardLoaded) return;
  window.__consoleGuardLoaded = true;

  const detector = detectorForHost(location.hostname);
  if (!detector) return;

  let settings = await loadSettings(chrome.storage.sync);
  const isTop = window.top === window;

  if (!isTop) {
    const frame = new FrameGuard(window);
    let status: TabStatus | null = null;
    const apply = () => frame.update(status, settings);
    chrome.runtime.onMessage.addListener((msg: unknown) => {
      if (isMessage(msg) && msg.type === 'cg:tabStatus') {
        status = msg.status;
        apply();
      }
    });
    onSettingsChanged((s) => {
      settings = s;
      apply();
    });
    status = ((await send({ type: 'cg:getTabStatus' })) as TabStatus | null | undefined) ?? null;
    apply();
    return;
  }

  const guard = new Guard({
    win: window,
    detector,
    settings,
    report: (status) => void send({ type: 'cg:status', status }),
  });

  chrome.runtime.onMessage.addListener((msg: unknown, _sender, sendResponse) => {
    if (!isMessage(msg)) return undefined;
    if (msg.type === 'cg:setHidden') guard.setHidden(msg.hidden);
    if (msg.type === 'cg:getStatus' || msg.type === 'cg:setHidden') {
      const response: StatusResponse = { status: guard.evaluate(), hidden: guard.isHidden };
      sendResponse(response);
    }
    return undefined;
  });

  onSettingsChanged((s) => guard.updateSettings(s));
  guard.start();
}

main().catch((err) => console.debug('[Console Guard] failed to start', err));

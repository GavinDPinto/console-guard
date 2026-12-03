import type { TabStatus } from './types';

/** Top frame -> background: the tab's current status (drives the badge and subframe guards). */
export interface StatusMessage {
  type: 'cg:status';
  status: TabStatus;
}

/** Background -> all frames of a tab: the top frame's latest status. */
export interface TabStatusBroadcast {
  type: 'cg:tabStatus';
  status: TabStatus | null;
}

/** Subframe -> background: what is the status of my tab? */
export interface GetTabStatusMessage {
  type: 'cg:getTabStatus';
}

/** Popup -> top frame: report your status. */
export interface GetStatusMessage {
  type: 'cg:getStatus';
}

/** Popup -> top frame: hide/show the banner on this page until reload. */
export interface SetHiddenMessage {
  type: 'cg:setHidden';
  hidden: boolean;
}

/** Top frame's reply to GetStatusMessage / SetHiddenMessage. */
export interface StatusResponse {
  status: TabStatus;
  hidden: boolean;
}

export type Message =
  | StatusMessage
  | TabStatusBroadcast
  | GetTabStatusMessage
  | GetStatusMessage
  | SetHiddenMessage;

export function isMessage(value: unknown): value is Message {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { type?: unknown }).type === 'string' &&
    (value as { type: string }).type.startsWith('cg:')
  );
}

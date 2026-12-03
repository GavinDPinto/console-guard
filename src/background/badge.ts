import { textColorFor } from '../shared/color';
import { badgeText } from '../shared/rules';
import { CLOUD_LABELS, type TabStatus } from '../shared/types';

export interface BadgeState {
  text: string;
  color: string;
  textColor: string;
  title: string;
}

const UNKNOWN_COLOR = '#4b5563';

/** What the toolbar icon should show for a tab. */
export function badgeFor(status: TabStatus | null): BadgeState {
  if (!status || !status.enabled || !status.showBadge) {
    return { text: '', color: UNKNOWN_COLOR, textColor: '#ffffff', title: 'Console Guard' };
  }
  const cloud = CLOUD_LABELS[status.cloud];
  if (status.env) {
    const who = status.alias ?? status.identity?.accountName ?? status.identity?.accountId ?? '';
    return {
      text: badgeText(status.env),
      color: status.env.color,
      textColor: textColorFor(status.env.color),
      title: `Console Guard: ${status.env.label} — ${cloud}${who ? ` ${who}` : ''}`,
    };
  }
  if (status.identity) {
    return {
      text: '?',
      color: UNKNOWN_COLOR,
      textColor: '#ffffff',
      title: `Console Guard: ${cloud} account not classified — open the popup to add a rule`,
    };
  }
  return { text: '', color: UNKNOWN_COLOR, textColor: '#ffffff', title: `Console Guard: detecting ${cloud} account…` };
}

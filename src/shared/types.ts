export type CloudId = 'aws' | 'gcp' | 'azure';

export const CLOUDS: readonly CloudId[] = ['aws', 'gcp', 'azure'];

export const CLOUD_LABELS: Record<CloudId, string> = {
  aws: 'AWS',
  gcp: 'Google Cloud',
  azure: 'Azure',
};

/**
 * What a detector found out about the console the user is looking at.
 * Every field is optional: detectors return whatever they could find.
 *
 * | field         | AWS                      | Google Cloud      | Azure                    |
 * |---------------|--------------------------|-------------------|--------------------------|
 * | accountId     | 12-digit account ID      | project ID        | subscription ID          |
 * | accountName   | account alias            | project name      | subscription name        |
 * | role          | IAM role / SSO perm. set | -                 | -                        |
 * | user          | session / IAM user       | signed-in email   | signed-in user           |
 * | directory     | -                        | organization ID   | directory (tenant) name  |
 * | directoryDomain | -                      | -                 | tenant domain            |
 */
export interface Identity {
  cloud: CloudId;
  accountId?: string;
  accountName?: string;
  role?: string;
  user?: string;
  directory?: string;
  directoryDomain?: string;
  /** Names of the signals that contributed, for debugging in the popup. */
  sources: string[];
}

export interface Environment {
  /** Stable identifier referenced by rules, e.g. "prod". */
  id: string;
  /** Text shown in the banner, e.g. "PROD". */
  label: string;
  /** #rrggbb */
  color: string;
  /** Up to 4 characters for the toolbar badge. Defaults to the label. */
  badge?: string;
  /** Ask before clicking destructive buttons (when confirm mode is on for the cloud). */
  confirmDestructive: boolean;
  /** Draw a colored frame around the whole window. */
  frame: boolean;
}

export type MatchType = 'exact' | 'regex';
export type MatchField = 'id' | 'name' | 'role' | 'directory' | 'any';

export interface Rule {
  id: string;
  enabled: boolean;
  cloud: CloudId | 'any';
  matchType: MatchType;
  field: MatchField;
  /**
   * exact: one or more values separated by commas or new lines (case-insensitive;
   * dashes and spaces in numeric IDs such as AWS account IDs are ignored).
   * regex: a JavaScript regular expression, matched case-insensitively.
   */
  pattern: string;
  envId: string;
  /** Friendly name shown in the banner instead of the detected name. */
  alias?: string;
}

export interface CloudSettings {
  enabled: boolean;
  banner: boolean;
  headerTint: boolean;
  confirmMode: boolean;
  badge: boolean;
}

export interface Settings {
  version: 1;
  environments: Environment[];
  rules: Rule[];
  clouds: Record<CloudId, CloudSettings>;
  banner: {
    position: 'top' | 'bottom';
    /** Show a neutral banner when an account is detected but no rule matches. */
    showUnmatched: boolean;
    /** Push the console out of the way instead of overlaying its header (experimental). */
    reserveSpace: boolean;
  };
  confirm: {
    /** Button/link text containing one of these words triggers the confirmation. */
    words: string[];
    /** Require typing the environment label to continue. */
    requireTyping: boolean;
  };
}

/** What the content script reports about a tab. */
export interface TabStatus {
  cloud: CloudId;
  enabled: boolean;
  identity: Identity | null;
  env: Environment | null;
  ruleId: string | null;
  alias: string | null;
  showBadge: boolean;
  confirmActive: boolean;
}

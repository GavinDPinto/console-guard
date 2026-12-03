# Chrome Web Store listing

Copy these fields into the Chrome Web Store Developer Dashboard.

## Store listing

**Name:** Console Guard

**Summary** (max 132 characters):

> Color-coded banner showing which AWS, Google Cloud or Azure account you're in, with a prod confirm-before-delete guard.

**Category:** Developer Tools

**Language:** English

**Description:**

```
Know which cloud account you're in, every time.

Console Guard puts a color-coded banner across the top of the AWS Console, Google Cloud console and Azure Portal that shows the environment (PROD, STAGING, DEV or your own labels), the account alias, the account ID and your role. The console header is tinted the same color, and the toolbar badge matches. Running a command in production because you thought you were in staging becomes much harder.

WHAT IT DETECTS
• AWS: account ID, account alias, and IAM role or IAM Identity Center (SSO) permission set. Works with AWS multi-session.
• Google Cloud: project ID, project name and organization.
• Azure: subscription ID and name, and directory (tenant).

YOUR RULES, YOUR COLORS
• Map account IDs, project IDs or subscription IDs to an environment with exact rules. One rule can list many IDs.
• Match names, aliases, roles or directories with regular expressions.
• Pick any label and color: prod = red, staging = amber, dev = green, or whatever your team uses.
• Starter rules recognize names containing "prod", "staging", "dev" and similar words out of the box.
• Click the toolbar icon on any console page and choose "Classify this account" to create a rule in two clicks.

CONFIRM MODE FOR PRODUCTION
Turn on confirm mode for an environment. In that environment, clicking a button labeled Delete, Terminate, Destroy or Remove (or your own words) first shows a confirmation that names the account. You can also require typing the environment name to continue.

BUILT FOR TEAMS
Export your environments and rules as JSON, commit the file, and have everyone import it. Invalid files are rejected as a whole, so nobody ends up with half a config. Settings sync between your browsers through Chrome sync.

PRIVATE BY DESIGN
• No network requests, no analytics, no tracking.
• Runs only on the three console sites.
• Only one permission: "storage", to save your settings.
• The source code is readable and not minified.

You can turn each feature (banner, header tint, confirm mode, badge) on or off separately for each cloud.

Console Guard is an independent project. It is not affiliated with or endorsed by Amazon Web Services, Google or Microsoft.
```

**Screenshots** (1280×800, in `store/screenshots/`):

1. `1-aws-prod.png`: PROD banner, tinted header and window frame on the AWS Console
2. `2-confirm.png`: confirm mode asking before "Terminate instance"
3. `3-gcp-prod.png`: Google Cloud project classified as PROD
4. `4-azure-prod.png`: Azure subscription classified as PROD from its name
5. `5-options.png`: environments and rules on the settings page

`popup.png` (340×360) is for the README; it is not the right size for the store.

The screenshots are produced by `npm run screenshots` against the test fixtures, so they
contain only fake account data.

## Privacy practices tab

**Single purpose:**

> Show which cloud account and environment the user is currently working in on the AWS, Google Cloud and Azure web consoles, and optionally ask for confirmation before destructive actions in sensitive environments.

**Permission justification:**

| Permission | Justification |
|---|---|
| `storage` | Stores the user's environments, rules and options in chrome.storage.sync. Also keeps each console tab's detected account in chrome.storage.session so the toolbar badge shows the right environment. |
| Host access (content script on `https://*.console.aws.amazon.com/*`, `https://console.cloud.google.com/*`, `https://*.portal.azure.com/*`) | The extension reads the current account from these console pages and draws the environment banner on them. It does not run on any other site. |

**Remote code:** No, I am not using remote code. All JavaScript is included in the package.

**Data usage.** Leave every category unticked, because the extension does not collect or
transmit user data. "Website content" is read locally to identify the account and never
leaves the browser.

Then certify all three statements:

- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

**Privacy policy URL:** `https://github.com/GavinDPinto/console-guard/blob/main/PRIVACY.md`

## Distribution

- **Visibility:** Public, or Unlisted or Private for an internal team rollout. Organizations
  using Google Workspace can also force-install the extension through Chrome Enterprise policy.
- **Regions:** All regions.
- **Pricing:** Free.

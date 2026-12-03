# Console Guard privacy policy

_Last updated: 5 November 2026_

Console Guard is a browser extension that shows which cloud account and environment you're
working in on the AWS Console, the Google Cloud console and the Azure Portal. This policy
explains what the extension does with information. In short: it doesn't collect, send or
sell anything.

## What the extension reads

The extension only runs on these sites:

- `https://*.console.aws.amazon.com/*`
- `https://console.cloud.google.com/*`
- `https://*.portal.azure.com/*`

On those pages it reads the following, only to work out which account you're in:

- **The page address**, for example the Google Cloud `project` parameter or the Azure
  subscription ID.
- **Parts of the page**: the account menu, project switcher, top bar and page title.
- **On AWS only, the `aws-userInfo` cookie.** The console sets this cookie, and it contains
  your account ID, alias and role.
- **The labels of buttons you click**, when confirm mode is on, to check whether the button
  looks destructive.

All of this is processed in your browser. It is never sent anywhere.

## What the extension stores

- **Your settings**: environments, rules and options. These are stored with
  `chrome.storage.sync`. If Chrome sync is turned on, Google syncs them to the other
  browsers you're signed in to, the same way it syncs your bookmarks. Google's handling of
  that data is covered by
  [Google's privacy policy](https://policies.google.com/privacy).
- **The detected account for each open console tab**: account ID, name, role or user, and
  the matched environment. This is kept in `chrome.storage.session` so the toolbar badge
  stays correct. It is held in memory only, deleted when the tab closes, and cleared when the
  browser exits.

## What the extension does not do

- It makes no network requests. There is no server, and no remote code or configuration is
  loaded.
- It has no analytics, telemetry, crash reporting or tracking.
- It doesn't sell, share or transfer data to anyone.
- It doesn't read pages outside the three console sites listed above.
- It doesn't use data for advertising, creditworthiness or any purpose other than showing
  you your current environment.

## Sharing configs

If you export your configuration, the JSON file is saved to your computer. You decide whether
to share it. Importing a file reads it locally.

## Changes

If this policy changes, the new version will be published in the extension's source
repository, with a new "Last updated" date.

## Contact

Questions or concerns: open an issue at https://github.com/GavinDPinto/console-guard/issues.

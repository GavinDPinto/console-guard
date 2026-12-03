// End-to-end smoke test: loads dist/ into Chromium, serves the test fixtures at real console
// URLs (no network access to AWS/GCP/Azure is needed), and checks the banner, badge and confirm
// dialog. With --screenshots it also writes store/screenshots/*.png.
//
//   npm run build && npm run test:e2e
//
// Needs Playwright with Chromium (not a project dependency).
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const fixtures = join(root, 'test/fixtures');
const shots = process.argv.includes('--screenshots') ? join(root, 'store/screenshots') : null;
const { chromium } = createRequire(import.meta.url)('playwright');

const failures = [];
function check(name, ok, detail = '') {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(name);
}

async function fixture(name) {
  const html = await readFile(join(fixtures, name), 'utf8');
  const url = /<!--\s*url:\s*(\S+)\s*-->/.exec(html)[1];
  const cookie = /<!--\s*cookie:\s*(.*?)\s*-->/.exec(html)?.[1] ?? '';
  return { html, url, cookie };
}

// Extra styling so screenshots look like a console rather than bare HTML.
const DEMO_CSS = `
  body { margin: 0; font: 14px system-ui, sans-serif; background: #f2f3f3; color: #16191f; }
  #awsc-top-navigation, .fxs-topbar { display: flex; align-items: center; gap: 16px; height: 48px; padding: 0 16px; background: #232f3e; color: #fff; }
  #awsc-top-navigation nav { display: flex; gap: 16px; align-items: center; width: 100%; }
  #awsc-top-navigation button, .fxs-topbar button { background: none; border: 0; color: inherit; font: inherit; }
  [data-testid="awsc-nav-search"] { flex: 1; } [data-testid="awsc-nav-search"] input, .fxs-topbar-search input { width: 60%; padding: 6px; }
  .fxs-topbar { background: #1b1a19; } .fxs-topbar-search { flex: 1; } .fxs-topbar-home { color: #fff; text-decoration: none; font-weight: 600; }
  .fxs-avatarmenu-header { text-align: right; font-size: 12px; }
  .cfc-platform-bar { display: flex; align-items: center; gap: 16px; height: 56px; padding: 0 16px; background: #fff; border-bottom: 1px solid #dadce0; }
  .cfc-platform-bar-toolbar { display: flex; align-items: center; gap: 16px; width: 100%; }
  cfc-search-box { flex: 1; } cfc-search-box input { width: 70%; padding: 8px; }
  main, .fxs-blade-content { padding: 24px 32px; } h1, h2 { font-weight: 600; }
  main button, [role="toolbar"] button { margin-right: 8px; padding: 8px 14px; border: 1px solid #879596; background: #fff; border-radius: 2px; }
  #menu--account[hidden] { display: none; } .fxc-essentials { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 24px; max-width: 720px; margin: 16px 0; }
  .fxc-essentials-item { display: flex; gap: 12px; } .fxc-essentials-label { color: #605e5c; min-width: 140px; }
`;

const ext = await mkdtemp(join(tmpdir(), 'cg-e2e-'));
const context = await chromium.launchPersistentContext(ext, {
  channel: 'chromium',
  headless: true,
  viewport: { width: 1280, height: 800 },
  args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
});

try {
  let [worker] = context.serviceWorkers();
  worker ??= await context.waitForEvent('serviceworker');
  const extensionId = new URL(worker.url()).host;
  check('extension loaded', Boolean(extensionId), extensionId);

  // Close the options tab opened on install.
  await new Promise((r) => setTimeout(r, 500));
  for (const p of context.pages()) if (p.url().startsWith('chrome-extension://')) await p.close();

  async function open(name, { css = true } = {}) {
    const { html, url, cookie } = await fixture(name);
    const host = new URL(url).hostname;
    await context.route(`https://${host}/**`, (route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: css ? html.replace('</head>', `<style>${DEMO_CSS}</style></head>`) : html }),
    );
    await context.clearCookies();
    if (cookie) {
      const cookies = cookie
        .split(';')
        .map((c) => c.trim())
        .filter(Boolean)
        .map((c) => ({ name: c.slice(0, c.indexOf('=')), value: c.slice(c.indexOf('=') + 1), domain: '.aws.amazon.com', path: '/', secure: true }));
      await context.addCookies(cookies);
    }
    const page = await context.newPage();
    await page.goto(url);
    await page.waitForFunction(() => {
      const bar = document.querySelector('console-guard-root')?.shadowRoot?.querySelector('.bar');
      return bar && !bar.hidden;
    }, null, { timeout: 5000 });
    return page;
  }

  const barText = (page) => page.evaluate(() => document.querySelector('console-guard-root').shadowRoot.querySelector('.bar').textContent);
  /** Badge for the tab whose reported account matches (the extension has no "tabs" permission to look up titles). */
  async function badge(accountId) {
    return worker.evaluate(async (id) => {
      const all = await chrome.storage.session.get(null);
      const key = Object.keys(all).find((k) => all[k]?.identity?.accountId === id);
      const tabId = Number(key.slice(4));
      return { text: await chrome.action.getBadgeText({ tabId }), color: await chrome.action.getBadgeBackgroundColor({ tabId }) };
    }, accountId);
  }

  // AWS: prod via the starter rule, banner + badge + confirm dialog.
  const aws = await open('aws/sso-role.html');
  const awsBar = await barText(aws);
  check('AWS banner', awsBar.includes('PROD') && awsBar.includes('1234-5678-9012') && awsBar.includes('AdministratorAccess'), awsBar);
  await aws.waitForTimeout(300);
  const awsBadge = await badge('123456789012');
  check('AWS badge', awsBadge.text === 'PROD' && awsBadge.color.join() === '211,47,47,255', JSON.stringify(awsBadge));
  const tinted = await aws.evaluate(() => getComputedStyle(document.querySelector('#awsc-top-navigation')).backgroundColor);
  check('AWS header tint', tinted === 'rgb(137, 31, 31)', tinted);

  await aws.evaluate(() => {
    window.__terminated = 0;
    [...document.querySelectorAll('button')].find((b) => b.textContent === 'Terminate instance').addEventListener('click', () => window.__terminated++);
  });
  await aws.getByText('Terminate instance').click();
  const dialogShown = await aws.evaluate(() => Boolean(document.querySelector('console-guard-root').shadowRoot.querySelector('.dialog')));
  check('confirm dialog appears on a real click', dialogShown);
  check('click is held back', (await aws.evaluate(() => window.__terminated)) === 0);
  if (shots) {
    await mkdir(shots, { recursive: true });
    await aws.screenshot({ path: join(shots, '2-confirm.png') });
  }
  await aws.locator('console-guard-root').locator('.dialog button.danger').click();
  check('confirmed click goes through', (await aws.evaluate(() => window.__terminated)) === 1);
  if (shots) await aws.screenshot({ path: join(shots, '1-aws-prod.png') });

  // GCP: staging by project ID.
  const gcp = await open('gcp/redesigned.html');
  const gcpBar = await barText(gcp);
  check('GCP banner', gcpBar.includes('STAGING') && gcpBar.includes('acme-staging-55'), gcpBar);
  const gcpDash = await open('gcp/project-dashboard.html');
  check('GCP project name', (await barText(gcpDash)).includes('Acme Production'));
  if (shots) await gcpDash.screenshot({ path: join(shots, '3-gcp-prod.png') });

  // Azure: directory "CONTOSO DEV" -> dev.
  const az = await open('azure/home.html');
  const azBar = await barText(az);
  check('Azure banner', azBar.includes('DEV') && azBar.includes('CONTOSO DEV'), azBar);
  const azRes = await open('azure/resource-overview.html');
  const azResBar = await barText(azRes);
  check('Azure subscription banner', azResBar.includes('PROD') && azResBar.includes('Contoso Payments Production'), azResBar);
  if (shots) await azRes.screenshot({ path: join(shots, '4-azure-prod.png') });

  // Popup: outside a console it explains where it works...
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup/popup.html`);
  await popup.waitForSelector('main p:not(.muted), main .env');
  check('popup on a non-console tab', (await popup.textContent('main')).includes('runs on the AWS Console'));
  // ...and on a console tab it shows what was detected. (Opened as a page, the popup's "active
  // tab" is itself, so point its tab query at the AWS tab.)
  const awsTabId = await worker.evaluate(async () => {
    const all = await chrome.storage.session.get(null);
    return Number(Object.keys(all).find((k) => all[k]?.identity?.accountId === '123456789012').slice(4));
  });
  const popup2 = await context.newPage();
  await popup2.setViewportSize({ width: 340, height: 360 });
  await popup2.addInitScript((id) => {
    chrome.tabs.query = async () => [{ id }];
  }, awsTabId);
  await popup2.goto(`chrome-extension://${extensionId}/popup/popup.html`);
  await popup2.waitForSelector('main .env');
  const popupText = (await popup2.textContent('main')).replace(/\s+/g, ' ');
  check('popup shows the detected account', popupText.includes('PROD') && popupText.includes('1234-5678-9012') && popupText.includes('AdministratorAccess'), popupText.slice(0, 160));
  if (shots) await popup2.screenshot({ path: join(shots, 'popup.png') });

  // Options page loads and lists the starter rules.
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options/options.html`);
  await options.waitForSelector('.rule');
  check('options page lists rules', (await options.locator('.rule').count()) === 3);
  if (shots) {
    await options.setViewportSize({ width: 1280, height: 800 });
    await options.screenshot({ path: join(shots, '5-options.png') });
  }

  // Saving a rule on the options page updates an open console tab live.
  await options.click('#add-rule');
  await options.locator('.rule[data-index="0"] textarea').fill('1234-5678-9012');
  await options.locator('.rule[data-index="0"] select[aria-label$="environment"]').selectOption('dev');
  await options.locator('.rule[data-index="0"] input[aria-label$="alias"]').fill('Payments sandbox');
  await options.click('#save');
  await aws.waitForFunction(() => document.querySelector('console-guard-root').shadowRoot.querySelector('.bar').textContent.includes('Payments sandbox'), null, { timeout: 5000 }).catch(() => undefined);
  const updated = await barText(aws);
  check('saved rule applies to open tabs', updated.includes('DEV') && updated.includes('Payments sandbox'), updated);

  // Opt-in "reserve space" pushes the console header below the banner.
  const headerTop = () => aws.evaluate(() => document.querySelector('#awsc-top-navigation').getBoundingClientRect().top);
  check('banner overlays the header by default', (await headerTop()) === 0);
  await options.check('#reserve-space');
  await options.click('#save');
  await aws.waitForFunction(() => document.querySelector('#awsc-top-navigation').getBoundingClientRect().top === 24, null, { timeout: 5000 }).catch(() => undefined);
  check('reserve space moves the header below the banner', (await headerTop()) === 24, String(await headerTop()));
  if (shots) await aws.screenshot({ path: join(shots, '6-aws-reserve-space.png') });
} finally {
  await context.close();
  await rm(ext, { recursive: true, force: true });
}

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed`);
  process.exit(1);
}
console.log('\nAll end-to-end checks passed.');

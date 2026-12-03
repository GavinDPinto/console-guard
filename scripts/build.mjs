// Builds the extension into dist/ and, with --zip, packs release/console-guard-<version>.zip
// ready to upload to the Chrome Web Store.
//
//   node scripts/build.mjs          # dist/ only
//   node scripts/build.mjs --zip    # dist/ + release zip
import { copyFile, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { createZip } from './zip.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'src');
const dist = join(root, 'dist');
const release = join(root, 'release');
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const wantZip = process.argv.includes('--zip');

const common = {
  configFile: false,
  root: src,
  publicDir: false,
  logLevel: 'warn',
};
// Unminified on purpose: the code is small, and readable code makes store review (and your
// own audit of what runs on your cloud consoles) easy.
const buildCommon = { outDir: dist, target: 'chrome116', minify: false, sourcemap: false, reportCompressedSize: false };

// 1. Extension pages + background service worker (ES modules may share chunks).
await build({
  ...common,
  build: {
    ...buildCommon,
    emptyOutDir: true,
    modulePreload: false,
    rollupOptions: {
      input: {
        options: join(src, 'options/options.html'),
        popup: join(src, 'popup/popup.html'),
        background: join(src, 'background/index.ts'),
      },
      output: {
        entryFileNames: '[name].js',
        chunkFileNames: 'chunks/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
});

// 2. Content script: a single classic script (content scripts can't be ES modules).
await build({
  ...common,
  build: {
    ...buildCommon,
    emptyOutDir: false,
    lib: {
      entry: join(src, 'content/index.ts'),
      formats: ['iife'],
      name: 'ConsoleGuardContent',
      fileName: () => 'content.js',
    },
  },
});

// 3. Icons + manifest (version comes from package.json).
await mkdir(join(dist, 'icons'), { recursive: true });
for (const size of [16, 32, 48, 128]) {
  await copyFile(join(src, `icons/icon-${size}.png`), join(dist, `icons/icon-${size}.png`));
}
const manifest = JSON.parse(await readFile(join(src, 'manifest.json'), 'utf8'));
manifest.version = pkg.version;
await writeFile(join(dist, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

// 4. Sanity checks: every file the manifest points at exists.
const referenced = [
  manifest.background.service_worker,
  manifest.action.default_popup,
  manifest.options_ui.page,
  ...Object.values(manifest.icons),
  ...Object.values(manifest.action.default_icon),
  ...manifest.content_scripts.flatMap((c) => c.js),
];
for (const file of referenced) {
  try {
    await stat(join(dist, file));
  } catch {
    throw new Error(`Build is missing ${file}, which manifest.json references.`);
  }
}

async function listFiles(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await listFiles(full)));
    else out.push(full);
  }
  return out;
}

const files = (await listFiles(dist)).sort();
console.log(`Built Console Guard ${pkg.version} -> dist/ (${files.length} files)`);

if (wantZip) {
  await mkdir(release, { recursive: true });
  const zipPath = join(release, `console-guard-${pkg.version}.zip`);
  await rm(zipPath, { force: true });
  const entries = await Promise.all(
    files.map(async (f) => ({ name: relative(dist, f).split(sep).join('/'), data: await readFile(f) })),
  );
  const zip = createZip(entries);
  await writeFile(zipPath, zip);
  console.log(`Packed ${relative(root, zipPath)} (${(zip.length / 1024).toFixed(1)} KB) — upload this to the Chrome Web Store.`);
}

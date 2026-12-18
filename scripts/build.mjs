import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import {copyFile, mkdir, readdir, readFile, writeFile} from 'node:fs/promises';

for (const dir of ['dist/server', 'dist/drizzle']) {
  await mkdir(dir, {recursive: true});
}

const css = await readFile('worker/ui/styles.css', 'utf8');
const appJs = await readFile('worker/ui/app.js', 'utf8');
let html = await readFile('worker/ui/index.html', 'utf8');

const assetManifest = [
  ['__PORTRAIT_HYPERION__', 'comandante-hyperion.webp', 'image/webp'],
  ['__PORTRAIT_MEFESTO__', 'comandante-mefesto.webp', 'image/webp'],
  ['__PORTRAIT_NYX__', 'comandante-nyx.webp', 'image/webp'],
  ['__BRAND_LOGO__', 'birthhub360-logo-horizontal.svg', 'image/svg+xml'],
  ['__SORA_FONT__', 'sora-latin.woff2', 'font/woff2'],
  ['__INTER_FONT__', 'inter-latin.woff2', 'font/woff2'],
];

const staticAssets = {};

for (const [placeholder, file, mime] of assetManifest) {
  const buf = await readFile('worker/assets/' + file);
  const shortHash = createHash('sha256').update(buf).digest('hex').slice(0, 12);
  const dot = file.lastIndexOf('.');
  const hashedName = dot > 0 ? `${file.slice(0, dot)}.${shortHash}${file.slice(dot)}` : `${file}.${shortHash}`;
  const route = '/assets/' + hashedName;
  staticAssets[route] = {mime, etag: `"${shortHash}"`, base64: buf.toString('base64')};
  html = html.replaceAll(placeholder, route);
}

let styleCss = css;
for (const [placeholder, file] of assetManifest) {
  const dot = file.lastIndexOf('.');
  const prefix = dot > 0 ? file.slice(0, dot) : file;
  const matchedRoute = Object.keys(staticAssets).find(r => r.startsWith('/assets/' + prefix + '.'));
  if (matchedRoute) styleCss = styleCss.replaceAll(placeholder, matchedRoute);
}

html = html
  .replace('/*__STYLES__*/', () => styleCss)
  .replace('/*__APP_JS__*/', () => appJs);

const workerSource = await readFile('worker/index.js', 'utf8');
const bundle =
  'const HTML=' + JSON.stringify(html) + ';\n' +
  'const STATIC_ASSETS=' + JSON.stringify(staticAssets) + ';\n' +
  workerSource;

await writeFile('dist/server/index.js', bundle);

if (existsSync('.openai/hosting.json')) {
  await mkdir('dist/.openai', {recursive: true});
  await copyFile('.openai/hosting.json', 'dist/.openai/hosting.json');
}

for (const file of (await readdir('drizzle')).filter(f => /^\d+_[\w-]+\.sql$/.test(f)).sort()) {
  await copyFile('drizzle/' + file, 'dist/drizzle/' + file);
}

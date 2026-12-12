import puppeteer from 'puppeteer-core';
import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const mode = process.argv.includes('--after') ? 'AFTER' : 'BEFORE';

function dirSizeBytes(dir) {
  let t = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) t += dirSizeBytes(p);
    else t += fs.statSync(p).size;
  }
  return t;
}

async function run() {
  console.log(`\n=== CLEANUP BENCHMARK (${mode}) ===`);

  const assetsMB = dirSizeBytes(path.join(process.cwd(), 'public', 'assets')) / (1024 * 1024);
  const pContent = fs.readFileSync('src/data/projects.ts', 'utf8');
  const projects = JSON.parse(pContent.match(/export const PROJECTS: Project\[\] = (\[[\s\S]*?\]);/)[1]);

  const browser = await puppeteer.launch({
    executablePath: CHROME_PATH,
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });

  const client = await page.target().createCDPSession();
  await client.send('Network.enable');
  await client.send('Network.setCacheDisabled', { cacheDisabled: true });
  await client.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 150,
    downloadThroughput: 200 * 1024,
    uploadThroughput: 96 * 1024
  });

  const reqs = new Map();
  let totalBytes = 0;
  client.on('Network.requestWillBeSent', (p) => reqs.set(p.requestId, { bytes: 0 }));
  client.on('Network.dataReceived', (p) => {
    const r = reqs.get(p.requestId);
    if (r) r.bytes += p.encodedDataLength || p.dataLength || 0;
  });
  client.on('Network.loadingFinished', (p) => {
    const r = reqs.get(p.requestId);
    if (r) totalBytes += Math.max(r.bytes, p.encodedDataLength || 0);
  });

  await page.goto('http://localhost:3000', { waitUntil: 'load', timeout: 120000 });
  await new Promise(r => setTimeout(r, 800));
  await browser.close();

  const outPath = path.join(process.cwd(), 'tools', `lh-cleanup-${mode.toLowerCase()}.json`);
  execSync(
    `npx --yes lighthouse http://localhost:3000 --only-categories=performance,accessibility,best-practices,seo --chrome-flags="--headless=new --no-sandbox" --output=json --output-path="${outPath}" --quiet`,
    { stdio: 'pipe', timeout: 180000 }
  );
  const lh = JSON.parse(fs.readFileSync(outPath, 'utf8'));
  const score = (k) => Math.round((lh.categories?.[k]?.score || 0) * 100);

  const summary = {
    mode,
    assetsMB: Number(assetsMB.toFixed(2)),
    videoEntries: projects.length,
    firstLoadBytes: totalBytes,
    firstLoadMB: Number((totalBytes / (1024 * 1024)).toFixed(2)),
    lhPerf: score('performance'),
    lhA11y: score('accessibility'),
    lhBp: score('best-practices'),
    lhSeo: score('seo')
  };

  console.log(summary);
  fs.writeFileSync(path.join(process.cwd(), 'tools', `cleanup-${mode.toLowerCase()}.json`), JSON.stringify(summary, null, 2));
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});

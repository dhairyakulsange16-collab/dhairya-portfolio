import puppeteer from 'puppeteer-core';
import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const mode = process.argv.includes('--after') ? 'after' : 'before';
const SCREENSHOT_DIR = path.join(process.cwd(), 'tools', 'screenshots');
if (!fs.existsSync(SCREENSHOT_DIR)) fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

async function run() {
  console.log(`\n=== TASTE AUDIT (${mode.toUpperCase()}) ===`);
  const browser = await puppeteer.launch({
    executablePath: CHROME_PATH,
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  for (const vp of [
    { name: '375', w: 375, h: 812 },
    { name: '768', w: 768, h: 1024 },
    { name: '1440', w: 1440, h: 900 },
  ]) {
    const page = await browser.newPage();
    await page.setViewport({ width: vp.w, height: vp.h });
    await page.goto('http://localhost:3000', { waitUntil: 'networkidle2', timeout: 45000 });
    // Scroll to trigger lazy images before fullPage screenshot
    await page.evaluate(async () => {
      for (let y = 0; y <= document.body.scrollHeight; y += 600) {
        window.scrollTo(0, y);
        await new Promise(r => setTimeout(r, 80));
      }
      window.scrollTo(0, 0);
    });
    await new Promise(r => setTimeout(r, 500));
    const shotPath = path.join(SCREENSHOT_DIR, `taste-${mode}-${vp.name}.png`);
    await page.screenshot({ path: shotPath, fullPage: true });
    console.log(`Saved full-page screenshot: ${shotPath}`);
    await page.close();
  }

  await browser.close();

  const outPath = path.join(process.cwd(), 'tools', `lh-taste-${mode}.json`);
  execSync(
    `npx --yes lighthouse http://localhost:3000 --only-categories=performance,accessibility,best-practices,seo --chrome-flags="--headless=new --no-sandbox" --output=json --output-path="${outPath}" --quiet`,
    { stdio: 'pipe', timeout: 180000 }
  );
  const lh = JSON.parse(fs.readFileSync(outPath, 'utf8'));
  const scores = {
    Performance: Math.round(lh.categories.performance.score * 100),
    Accessibility: Math.round(lh.categories.accessibility.score * 100),
    BestPractices: Math.round(lh.categories['best-practices'].score * 100),
    SEO: Math.round(lh.categories.seo.score * 100),
  };
  console.log('Lighthouse (mobile):', JSON.stringify(scores));
  fs.rmSync(outPath, { force: true });
}

run().catch(e => { console.error(e); process.exit(1); });

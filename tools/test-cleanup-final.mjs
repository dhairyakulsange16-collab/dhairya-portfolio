import puppeteer from 'puppeteer-core';
import fs from 'fs';
import path from 'path';

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const SCREENSHOT_DIR = path.join(process.cwd(), 'tools', 'screenshots');
if (!fs.existsSync(SCREENSHOT_DIR)) fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

function delay(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function run() {
  console.log('=== FINAL CLEANUP VERIFICATION SUITE ===\n');
  const removed = JSON.parse(fs.readFileSync('tools/removed-videos.json', 'utf8'));
  const removedSlugs = removed.map(r => r.slug);

  const browser = await puppeteer.launch({
    executablePath: CHROME_PATH,
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });

  const allReqs = [];
  const hdReqs = [];
  const removedReqs = [];
  const bad404s = [];
  const consoleErrors = [];

  page.on('request', (req) => {
    const u = req.url();
    allReqs.push(u);
    if (u.includes('-hd.mp4')) hdReqs.push(u);
    for (const s of removedSlugs) {
      if (u.includes(`/${s}-`)) removedReqs.push(u);
    }
  });
  page.on('response', (res) => {
    if (res.status() === 404 && !res.url().includes('/_vercel/')) {
      bad404s.push(res.url());
    }
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !msg.text().includes('_vercel')) {
      consoleErrors.push(msg.text());
    }
  });

  await page.goto('http://localhost:3000', { waitUntil: 'networkidle2', timeout: 30000 });

  // 1. Check initial card video requests = 0
  const initCardVideos = allReqs.filter(u => u.endsWith('.mp4') && !u.includes('/brand/avatar'));
  console.log('[1] Initial portfolio .mp4 requests:', initCardVideos.length);
  if (initCardVideos.length !== 0) throw new Error('Expected 0 portfolio .mp4 requests on first load');

  // 2. Check section counts & poster loading (scroll through each section & carousel so lazy images load)
  await page.evaluate(async () => {
    const secs = Array.from(document.querySelectorAll('#work section'));
    for (const sec of secs) {
      sec.scrollIntoView({ behavior: 'instant', block: 'center' });
      await new Promise(r => setTimeout(r, 150));
      const car = sec.querySelector('.overflow-x-auto');
      if (car) {
        for (let x = 0; x <= car.scrollWidth; x += 250) {
          car.scrollLeft = x;
          await new Promise(r => setTimeout(r, 100));
        }
        car.scrollLeft = 0;
      }
    }
    window.scrollTo(0, 0);
  });
  await delay(1500);

  const sectionData = await page.evaluate(() => {
    const secs = Array.from(document.querySelectorAll('#work section'));
    return secs.map((sec) => {
      const name = sec.querySelector('h3')?.textContent?.trim() || '';
      const cards = Array.from(sec.querySelectorAll('[role="button"]'));
      const brokenImgs = cards.filter((c) => {
        const img = c.querySelector('img');
        return !img || !img.complete || img.naturalWidth === 0;
      });
      return {
        name,
        count: cards.length,
        firstCard: cards[0]?.getAttribute('aria-label')?.replace(/^View /, '') || '',
        brokenImgs: brokenImgs.length,
        brokenSrcs: brokenImgs.map(c => c.querySelector('img')?.getAttribute('src') || 'missing')
      };
    });
  });

  console.log('\n[2] Section counts & poster health:');
  let totalCards = 0;
  for (const s of sectionData) {
    totalCards += s.count;
    console.log(`  - ${s.name}: ${s.count} cards (1st: "${s.firstCard}"), broken posters: ${s.brokenImgs}`);
    if (s.brokenImgs > 0) {
      console.log('    Broken srcs:', s.brokenSrcs);
      throw new Error(`Broken poster in ${s.name}`);
    }
  }
  console.log(`  Total rendered cards: ${totalCards}`);
  if (totalCards !== 37) throw new Error(`Expected 37 cards, got ${totalCards}`);

  // 3. Test Lightbox on first card of every section
  console.log('\n[3] Lightbox SD test across all 7 sections:');
  for (let i = 0; i < sectionData.length; i++) {
    await page.evaluate((idx) => {
      const sec = document.querySelectorAll('#work section')[idx];
      const card = sec.querySelector('[role="button"]');
      card.scrollIntoView({ behavior: 'instant', block: 'center' });
      card.click();
    }, i);
    await delay(500);

    const lb = await page.evaluate(() => {
      const v = document.querySelector('[role="dialog"] video');
      const videos = Array.from(document.querySelectorAll('video'));
      const withSrc = videos.filter(x => Boolean(x.getAttribute('src') || x.currentSrc || x.querySelector('source[src]')));
      return {
        src: v?.getAttribute('src') || null,
        domVideosWithSrc: withSrc.length
      };
    });
    console.log(`  [${i + 1}/7] ${sectionData[i].name}: ${path.basename(lb.src || '')} (DOM videos with src: ${lb.domVideosWithSrc})`);
    if (!lb.src || !lb.src.includes('-sd.mp4')) throw new Error(`Expected -sd.mp4 in section ${i + 1}`);
    if (lb.domVideosWithSrc > 2) throw new Error(`Too many DOM videos: ${lb.domVideosWithSrc}`);

    if (i === 0) {
      await page.click('button[aria-label="Next project"]');
      await delay(300);
      await page.click('button[aria-label="Previous project"]');
      await delay(300);
    }
    await page.keyboard.press('Escape');
    await delay(200);
  }

  // 4. Global checks (Marquee, Discord, Contact)
  const globalOk = await page.evaluate(() => ({
    marquee: Boolean(document.querySelector('.marquee-track--left')),
    discord: Boolean(document.querySelector('a[href*="discord"], button[aria-label*="Discord"]')),
    form: Boolean(
      document.querySelector('input[name="name"]') &&
      document.querySelector('input[name="email"]') &&
      document.querySelector('textarea[name="message"]') &&
      document.querySelector('button[type="submit"]')
    )
  }));
  console.log('\n[4] Global checks:', globalOk);
  if (!globalOk.marquee || !globalOk.discord || !globalOk.form) throw new Error('Global UI check failed!');

  // 5. Screenshots at 375px, 768px, 1440px (top + key sections)
  for (const vp of [
    { name: '1440px', w: 1440, h: 900 },
    { name: '768px', w: 768, h: 1024 },
    { name: '375px', w: 375, h: 812 }
  ]) {
    const vpPage = await browser.newPage();
    await vpPage.setViewport({ width: vp.w, height: vp.h });
    await vpPage.goto('http://localhost:3000', { waitUntil: 'networkidle2', timeout: 30000 });
    await delay(400);

    const ov = await vpPage.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth
    }));
    console.log(`[5] Viewport ${vp.name}: scrollWidth=${ov.sw}, clientWidth=${ov.cw}`);
    if (ov.sw > ov.cw) throw new Error(`Horizontal overflow at ${vp.name}`);

    await vpPage.screenshot({ path: path.join(SCREENSHOT_DIR, `cleanup-top-${vp.name}.png`), fullPage: false });

    // Capture first section (Commercial) and Outdoor Shoot (9 videos) at 1440/768/375
    await vpPage.evaluate(() => {
      document.querySelectorAll('#work section')[1]?.scrollIntoView({ behavior: 'instant', block: 'start' });
    });
    await delay(400);
    await vpPage.screenshot({ path: path.join(SCREENSHOT_DIR, `cleanup-outdoor-${vp.name}.png`), fullPage: false });

    await vpPage.close();
  }

  await browser.close();

  console.log('\n[6] Removed file requests:', removedReqs.length);
  console.log('[7] *-hd.mp4 requests:', hdReqs.length);
  console.log('[8] Non-Vercel 404s:', bad404s.length);
  console.log('[9] Console errors:', consoleErrors.length);

  if (removedReqs.length > 0) throw new Error(`Removed files requested: ${removedReqs.join(', ')}`);
  if (hdReqs.length > 0) throw new Error(`HD files requested: ${hdReqs.join(', ')}`);
  if (bad404s.length > 0) throw new Error(`404s: ${bad404s.join(', ')}`);
  if (consoleErrors.length > 0) throw new Error(`Console errors: ${consoleErrors.join(', ')}`);

  console.log('\n=== ALL CLEANUP VERIFICATIONS PASSED ===');
}

run().catch((e) => {
  console.error('TEST FAILED:', e);
  process.exit(1);
});

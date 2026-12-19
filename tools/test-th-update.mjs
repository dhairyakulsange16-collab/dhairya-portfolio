import puppeteer from 'puppeteer-core';
import fs from 'fs';
import path from 'path';

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const SCREENSHOT_DIR = path.join(process.cwd(), 'tools', 'screenshots');
if (!fs.existsSync(SCREENSHOT_DIR)) fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

function delay(ms) { return new Promise(r => setTimeout(r, ms)); }

async function run() {
  const browser = await puppeteer.launch({ executablePath: CHROME_PATH, headless: true });

  // 1. Initial load & Range/Cache-Control check
  const initPage = await browser.newPage();
  await initPage.setViewport({ width: 1440, height: 900 });
  const initMp4s = [];
  const hdReqs = [];
  initPage.on('request', req => {
    const u = req.url();
    if (u.endsWith('.mp4') && !u.includes('/brand/avatar')) initMp4s.push(u);
    if (u.includes('-hd.mp4')) hdReqs.push(u);
  });
  await initPage.goto('http://localhost:3000', { waitUntil: 'networkidle2', timeout: 30000 });
  const initVideoWithSrc = await initPage.evaluate(() => Array.from(document.querySelectorAll('video')).filter(v => v.getAttribute('src')).length);
  const globalUi = await initPage.evaluate(() => ({
    marquee: Boolean(document.querySelector('[class*="animate-"]')),
    form: Boolean(document.querySelector('form')),
    discord: Boolean(document.querySelector('button[aria-label*="Discord" i], a[href*="discord"]'))
  }));
  console.log('[Initial Load] portfolio .mp4:', initMp4s.length, '| video[src]:', initVideoWithSrc, '| globalUI:', globalUi);
  if (initMp4s.length !== 0 || initVideoWithSrc > 2 || !globalUi.form || !globalUi.discord) {
    throw new Error('Initial load or global UI check failed');
  }
  await initPage.close();

  // Range & Cache-Control check on new files
  for (const urlPath of [
    '/assets/talking-head-videos/play-to-your-strengths-prev.mp4',
    '/assets/talking-head-videos/play-to-your-strengths-sd.mp4',
    '/assets/talking-head-videos/career-sparks-online-degrees-prev.mp4',
    '/assets/talking-head-videos/career-sparks-online-degrees-sd.mp4'
  ]) {
    const res = await fetch(`http://localhost:3000${urlPath}`, { headers: { Range: 'bytes=0-1023' } });
    const cc = res.headers.get('cache-control');
    console.log(`[HTTP Header] ${urlPath}: status=${res.status}, cache-control="${cc}"`);
    if (res.status !== 206) throw new Error(`Expected 206 for ${urlPath}, got ${res.status}`);
  }

  // 2. All 7 sections (43 cards) at 1440px, 768px, 375px
  const expectedCounts = {
    'Commercial Brand Campaigns': 2,
    'On-Location & Event Shoots': 9,
    'Talking Head & Founder Reels': 9,
    'Motion Graphics & App Demos': 3,
    'Gaming Content & Highlights': 9,
    'Podcasts & Long-Form Videos': 3,
    'AI UGC & E-Commerce Reels': 8,
  };

  for (const vp of [
    { name: '1440', w: 1440, h: 900 },
    { name: '768', w: 768, h: 1024 },
    { name: '375', w: 375, h: 812 },
  ]) {
    const page = await browser.newPage();
    page.on('request', req => { if (req.url().includes('-hd.mp4')) hdReqs.push(req.url()); });
    await page.setViewport({ width: vp.w, height: vp.h });
    await page.goto('http://localhost:3000', { waitUntil: 'networkidle2', timeout: 30000 });
    await delay(400);

    const ov = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    if (ov.sw > ov.cw) throw new Error(`Overflow at ${vp.name}px: ${ov.sw} > ${ov.cw}`);

    await page.evaluate(async () => {
      const secs = Array.from(document.querySelectorAll('#work section'));
      for (const sec of secs) {
        sec.scrollIntoView({ behavior: 'instant', block: 'center' });
        await new Promise(r => setTimeout(r, 120));
        const car = sec.querySelector('.overflow-x-auto');
        if (car) {
          for (let x = 0; x <= car.scrollWidth; x += 250) {
            car.scrollLeft = x;
            await new Promise(r => setTimeout(r, 70));
          }
          car.scrollLeft = 0;
        }
      }
      window.scrollTo(0, 0);
    });
    await delay(600);

    const sections = await page.evaluate(() => {
      return Array.from(document.querySelectorAll('#work section')).map(sec => {
        const name = sec.querySelector('h3')?.textContent?.trim() || '';
        const cards = Array.from(sec.querySelectorAll('[role="button"]')).map(card => {
          const r = card.getBoundingClientRect();
          const cs = getComputedStyle(card);
          const img = card.querySelector('img');
          return {
            title: card.getAttribute('aria-label')?.replace(/^View /, '') || '',
            w: Math.round(r.width),
            h: Math.round(r.height),
            opacity: cs.opacity,
            vis: cs.visibility,
            imgOk: Boolean(img && img.complete && img.naturalWidth > 0)
          };
        });
        return { name, cards };
      });
    });

    console.log(`\n=== Viewport ${vp.name}px (overflow: ${ov.sw}/${ov.cw}) ===`);
    let total = 0;
    for (const sec of sections) {
      total += sec.cards.length;
      if (sec.cards.length !== expectedCounts[sec.name]) {
        throw new Error(`${sec.name}: expected ${expectedCounts[sec.name]}, got ${sec.cards.length}`);
      }
      const bad = sec.cards.filter(c => c.w <= 100 || c.h <= 100 || c.opacity !== '1' || c.vis !== 'visible' || !c.imgOk);
      console.log(`  - ${sec.name}: ${sec.cards.length} cards, invisible/broken: ${bad.length}`);
      if (bad.length > 0) throw new Error(`Invisible/broken card in ${sec.name}`);
      if (sec.name === 'Gaming Content & Highlights') {
        const expectedGaming = Array.from({ length: 9 }, (_, i) => `Gaming Short ${i + 1}`);
        if (JSON.stringify(sec.cards.map(c => c.title)) !== JSON.stringify(expectedGaming)) {
          throw new Error('Gaming titles changed!');
        }
      }
      if (sec.name === 'Talking Head & Founder Reels' && vp.name === '1440') {
        console.log('  Talking Head titles in DOM order:', sec.cards.map(c => c.title));
      }
    }
    if (total !== 43) throw new Error(`Expected 43 total cards, got ${total}`);

    // Talking Head screenshots (scroll to show end cards on 375/768/1440)
    await page.evaluate(() => {
      const sec = document.querySelectorAll('#work section')[2];
      sec.scrollIntoView({ behavior: 'instant', block: 'center' });
      const car = sec.querySelector('.overflow-x-auto');
      if (car) {
        const target = Array.from(sec.querySelectorAll('[role="button"]')).find(c => c.getAttribute('aria-label')?.includes('Play To Your Strengths'));
        if (target) car.scrollLeft = Math.max(0, target.offsetLeft - 24);
      }
    });
    await delay(500);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, `talking-head-${vp.name}.png`) });

    if (vp.name === '1440') {
      await page.evaluate(() => {
        const sec = document.querySelectorAll('#work section')[2];
        const car = sec.querySelector('.overflow-x-auto');
        if (car) car.scrollLeft = car.scrollWidth;
      });
      await delay(500);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'talking-head-end-1440.png') });

      // Hover & Lightbox timing for Play To Your Strengths (7) & Career Sparks - Online Degrees (8)
      for (const idx of [7, 8]) {
        const pos = await page.evaluate((i) => {
          const sec = document.querySelectorAll('#work section')[2];
          const car = sec.querySelector('.overflow-x-auto');
          const card = sec.querySelectorAll('[role="button"]')[i];
          if (car && card) car.scrollLeft = Math.max(0, card.offsetLeft - 40);
          const r = card.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        }, idx);
        await delay(200);
        const t0 = Date.now();
        await page.mouse.move(pos.x, pos.y);
        await page.waitForFunction((i) => {
          const v = document.querySelectorAll('#work section')[2].querySelectorAll('[role="button"]')[i].querySelector('video');
          return v && v.readyState >= 2 && !v.paused;
        }, { timeout: 3000 }, idx);
        const hoverMs = Date.now() - t0;
        const prevSrc = await page.evaluate((i) => document.querySelectorAll('#work section')[2].querySelectorAll('[role="button"]')[i].querySelector('video')?.getAttribute('src'), idx);

        const l0 = Date.now();
        await page.mouse.click(pos.x, pos.y);
        await page.waitForFunction(() => {
          const v = document.querySelector('[role="dialog"] video');
          return v && v.readyState >= 2 && !v.paused;
        }, { timeout: 5000 });
        const lbMs = Date.now() - l0;
        const lbSrc = await page.evaluate(() => document.querySelector('[role="dialog"] video')?.getAttribute('src'));

        await page.keyboard.press('ArrowLeft');
        await delay(300);
        const prevTitle = await page.evaluate(() => document.querySelector('[role="dialog"] h3, [role="dialog"] h2')?.textContent?.trim());
        await page.keyboard.press('ArrowRight');
        await delay(300);
        await page.keyboard.press('Escape');
        await delay(300);

        const title = await page.evaluate((i) => document.querySelectorAll('#work section')[2].querySelectorAll('[role="button"]')[i].getAttribute('aria-label')?.replace(/^View /, ''), idx);
        console.log(`[${title}] hoverStart=${hoverMs}ms (${prevSrc}) | lightboxStart=${lbMs}ms (${lbSrc}) | prev="${prevTitle}"`);
      }
    }

    await page.close();
  }

  await browser.close();
  console.log('\n*-hd.mp4 requests:', hdReqs.length);
  if (hdReqs.length !== 0) throw new Error('Expected 0 -hd.mp4 requests');
  console.log('=== ALL 43 CARDS & TALKING HEAD TESTS PASSED ===');
}

run().catch(e => { console.error(e); process.exit(1); });

import puppeteer from 'puppeteer-core';
import fs from 'fs';
import path from 'path';

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const SCREENSHOT_DIR = path.join(process.cwd(), 'tools', 'screenshots');
if (!fs.existsSync(SCREENSHOT_DIR)) fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

function delay(ms) { return new Promise(r => setTimeout(r, ms)); }

async function run() {
  const browser = await puppeteer.launch({ executablePath: CHROME_PATH, headless: true });

  // 1. Check initial page load (0 video requests, <=2 video[src], global UI)
  const initPage = await browser.newPage();
  await initPage.setViewport({ width: 1440, height: 900 });
  const initMp4s = [];
  initPage.on('request', req => {
    const u = req.url();
    if (u.endsWith('.mp4') && !u.includes('/brand/avatar')) initMp4s.push(u);
  });
  await initPage.goto('http://localhost:3000', { waitUntil: 'networkidle2', timeout: 30000 });
  const initVideoWithSrc = await initPage.evaluate(() => Array.from(document.querySelectorAll('video')).filter(v => v.getAttribute('src')).length);
  const globalUi = await initPage.evaluate(() => {
    const txt = document.body.innerText;
    return {
      marquee: txt.includes('Trusted by') || Boolean(document.querySelector('[class*="marquee"], [class*="animate-"]')),
      form: Boolean(document.querySelector('form')),
      discord: Boolean(document.querySelector('a[href*="discord"], button[aria-label*="Discord" i], a[aria-label*="Discord" i]'))
    };
  });
  console.log('[Initial Load] portfolio .mp4 requests:', initMp4s.length, '| video[src] count:', initVideoWithSrc, '| globalUI:', globalUi);
  if (initMp4s.length !== 0) throw new Error('Expected 0 portfolio .mp4 requests on initial load');
  if (initVideoWithSrc > 2) throw new Error(`Too many video[src]: ${initVideoWithSrc}`);
  if (!globalUi.form || !globalUi.discord) throw new Error('Missing form or discord');
  await initPage.close();

  // 2. Inspect all 7 sections & 39 cards at 1440px, 768px, 375px
  const expectedCounts = {
    'Commercial Brand Campaigns': 2,
    'On-Location & Event Shoots': 9,
    'Talking Head & Founder Reels': 7,
    'Motion Graphics & App Demos': 3,
    'Gaming Content & Highlights': 7,
    'Podcasts & Long-Form Videos': 3,
    'AI UGC & E-Commerce Reels': 8,
  };

  for (const vp of [
    { name: '1440', w: 1440, h: 900 },
    { name: '768', w: 768, h: 1024 },
    { name: '375', w: 375, h: 812 },
  ]) {
    const page = await browser.newPage();
    await page.setViewport({ width: vp.w, height: vp.h });
    await page.goto('http://localhost:3000', { waitUntil: 'networkidle2', timeout: 30000 });
    await delay(400);

    const overflow = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth
    }));
    if (overflow.sw > overflow.cw) throw new Error(`Horizontal overflow at ${vp.name}px: ${overflow.sw} > ${overflow.cw}`);

    // Scroll vertically & horizontally so all lazy posters load
    await page.evaluate(async () => {
      const secs = Array.from(document.querySelectorAll('#work section'));
      for (const sec of secs) {
        sec.scrollIntoView({ behavior: 'instant', block: 'center' });
        await new Promise(r => setTimeout(r, 120));
        const car = sec.querySelector('.overflow-x-auto');
        if (car) {
          for (let x = 0; x <= car.scrollWidth; x += 250) {
            car.scrollLeft = x;
            await new Promise(r => setTimeout(r, 80));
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

    console.log(`\n=== Viewport ${vp.name}px (overflow: ${overflow.sw}/${overflow.cw}) ===`);
    let total = 0;
    for (const sec of sections) {
      total += sec.cards.length;
      const expected = expectedCounts[sec.name];
      if (sec.cards.length !== expected) {
        throw new Error(`${sec.name}: expected ${expected} cards, got ${sec.cards.length}`);
      }
      const bad = sec.cards.filter(c => c.w <= 100 || c.h <= 100 || c.opacity !== '1' || c.vis !== 'visible' || !c.imgOk);
      console.log(`  - ${sec.name}: ${sec.cards.length} cards, invisible/broken: ${bad.length}`);
      if (bad.length > 0) {
        console.log('    Bad cards:', bad);
        throw new Error(`Invisible/broken card in ${sec.name} at ${vp.name}px`);
      }
    }
    if (total !== 39) throw new Error(`Expected 39 total cards, got ${total}`);

    // Talking Head screenshots: scrolled to show Binance P2P & Renting Bank Accounts + scrolled to end
    await page.evaluate(() => {
      const sec = document.querySelectorAll('#work section')[2];
      sec.scrollIntoView({ behavior: 'instant', block: 'center' });
      const car = sec.querySelector('.overflow-x-auto');
      if (car) {
        const target = Array.from(sec.querySelectorAll('[role="button"]')).find(c => c.getAttribute('aria-label')?.includes('Binance P2P'));
        if (target) car.scrollLeft = Math.max(0, target.offsetLeft - 24);
      }
    });
    await delay(500);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, `cards-th-${vp.name}.png`) });

    if (vp.name === '1440') {
      await page.evaluate(() => {
        const sec = document.querySelectorAll('#work section')[2];
        const car = sec.querySelector('.overflow-x-auto');
        if (car) car.scrollLeft = car.scrollWidth;
      });
      await delay(500);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'cards-th-end-1440.png') });

      // Hover preview + Lightbox SD + Next/Prev/Esc on Binance P2P & Renting Bank Accounts
      for (const title of ['Binance P2P', 'The Hidden Danger of Renting Bank Accounts']) {
        const cardPos = await page.evaluate((t) => {
          const sec = document.querySelectorAll('#work section')[2];
          const car = sec.querySelector('.overflow-x-auto');
          const card = Array.from(sec.querySelectorAll('[role="button"]')).find(c => c.getAttribute('aria-label')?.includes(t));
          if (car && card) car.scrollLeft = Math.max(0, card.offsetLeft - 40);
          const r = card.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        }, title);
        await delay(200);
        await page.mouse.move(cardPos.x, cardPos.y);
        await delay(600);
        const hoverPrev = await page.evaluate((t) => {
          const sec = document.querySelectorAll('#work section')[2];
          const card = Array.from(sec.querySelectorAll('[role="button"]')).find(c => c.getAttribute('aria-label')?.includes(t));
          return card.querySelector('video')?.getAttribute('src') || null;
        }, title);

        await page.mouse.click(cardPos.x, cardPos.y);
        await delay(1000);
        const lbSrc = await page.evaluate(() => document.querySelector('[role="dialog"] video')?.getAttribute('src') || null);
        await page.keyboard.press('ArrowRight');
        await delay(400);
        const nextTitle = await page.evaluate(() => document.querySelector('[role="dialog"] h3, [role="dialog"] h2')?.textContent?.trim() || '');
        await page.keyboard.press('ArrowLeft');
        await delay(400);
        await page.keyboard.press('Escape');
        await delay(300);
        console.log(`[Interactive] ${title}: hoverPrev=${hoverPrev}, lbSrc=${lbSrc}, nextTitle=${nextTitle}`);
        if (!hoverPrev?.endsWith('-prev.mp4') || !lbSrc?.endsWith('-sd.mp4')) {
          throw new Error(`Preview or Lightbox SD failed for ${title}`);
        }
      }
    }

    await page.close();
  }

  await browser.close();
  console.log('\n=== ALL 39 CARDS & INTERACTIONS VERIFIED ===');
}

run().catch(e => { console.error(e); process.exit(1); });

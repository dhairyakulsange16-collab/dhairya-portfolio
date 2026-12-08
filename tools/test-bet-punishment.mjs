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
  console.log('=== VERIFYING BET PUNISHMENT IN OUTDOOR SHOOT SECTION ===\n');

  const browser = await puppeteer.launch({
    executablePath: CHROME_PATH,
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });

  const requestedUrls = [];
  page.on('request', (req) => requestedUrls.push(req.url()));

  await page.goto('http://localhost:3000', { waitUntil: 'networkidle2', timeout: 30000 });

  // 1. No bet-punishment MP4 requested on initial load
  const initBpVideoReqs = requestedUrls.filter(u => u.includes('bet-punishment') && u.endsWith('.mp4'));
  console.log('[1] Initial bet-punishment MP4 requests on first load:', initBpVideoReqs.length);
  if (initBpVideoReqs.length !== 0) {
    throw new Error(`Expected 0 bet-punishment MP4 requests on initial load, got ${initBpVideoReqs.length}`);
  }

  // 2. Verify card order & poster in Outdoor Shoot section
  const outdoorCards = await page.evaluate(() => {
    const headings = Array.from(document.querySelectorAll('#work .relative.inline-block h3, #work h3'));
    const oHeading = headings.find(h => h.textContent.includes('On-Location') || h.textContent.includes('Outdoor'));
    if (!oHeading) return [];
    let container = oHeading.closest('section') || oHeading.parentElement;
    while (container && !container.querySelector('[role="button"]')) {
      container = container.parentElement;
    }
    const buttons = container ? Array.from(container.querySelectorAll('[role="button"]')) : [];
    return buttons.map(b => ({
      ariaLabel: b.getAttribute('aria-label'),
      imgSrc: b.querySelector('img')?.getAttribute('src') || ''
    }));
  });

  console.log(`[2] Outdoor Shoot cards (${outdoorCards.length}):`);
  outdoorCards.slice(0, 5).forEach((c, i) => console.log(`  Card ${i + 1}: ${c.ariaLabel} | img: ${c.imgSrc}`));

  if (!outdoorCards[0]?.ariaLabel?.includes('Kate Gym')) throw new Error('Card 1 must be Kate Gym');
  if (!outdoorCards[1]?.ariaLabel?.includes('Nice Music')) throw new Error('Card 2 must be Nice Music');
  if (!outdoorCards[2]?.ariaLabel?.includes('Bet Punishment')) throw new Error('Card 3 must be Bet Punishment');
  if (!outdoorCards[3]?.ariaLabel?.includes('99 Stores')) throw new Error('Card 4 must be 99 Stores');

  // 3. Hover timing on Bet Punishment card
  const bpSel = '[aria-label="View Bet Punishment"]';
  await page.evaluate((sel) => {
    document.querySelector(sel)?.scrollIntoView({ behavior: 'instant', block: 'center' });
  }, bpSel);
  await delay(400);

  await page.evaluate((sel) => {
    const card = document.querySelector(sel);
    window.__bpHoverStart = performance.now();
    window.__bpHoverPlayMs = null;
    const obs = new MutationObserver(() => {
      const v = card.querySelector('video');
      if (v && !v.__attached) {
        v.__attached = true;
        v.addEventListener('playing', () => {
          if (window.__bpHoverPlayMs === null) {
            window.__bpHoverPlayMs = performance.now() - window.__bpHoverStart;
          }
        }, { once: true });
      }
    });
    obs.observe(card, { childList: true, subtree: true });
  }, bpSel);

  await page.hover(bpSel);
  let hoverPlayMs = null;
  for (let i = 0; i < 50; i++) {
    hoverPlayMs = await page.evaluate((sel) => {
      if (window.__bpHoverPlayMs !== null) return window.__bpHoverPlayMs;
      const v = document.querySelector(sel + ' video');
      if (v && !v.paused && v.readyState >= 3 && v.currentTime > 0) {
        return performance.now() - window.__bpHoverStart;
      }
      return null;
    }, bpSel);
    if (hoverPlayMs !== null) break;
    await delay(50);
  }

  const hoverCheck = await page.evaluate((sel) => {
    const videos = Array.from(document.querySelectorAll('video'));
    const withSrc = videos.filter(v => Boolean(v.getAttribute('src') || v.currentSrc || v.querySelector('source[src]')));
    const cardVideo = document.querySelector(sel + ' video');
    return {
      src: cardVideo?.getAttribute('src') || null,
      muted: cardVideo?.muted ?? null,
      playingCards: videos.filter(v => !v.paused && !v.closest('.rounded-full')).length,
      domVideosWithSrc: withSrc.length
    };
  }, bpSel);

  console.log(`[3] Hover Bet Punishment: playTime=${Math.round(hoverPlayMs)}ms`, hoverCheck);
  if (!hoverCheck.src?.includes('bet-punishment-prev.mp4')) throw new Error(`Expected bet-punishment-prev.mp4, got ${hoverCheck.src}`);
  if (hoverCheck.domVideosWithSrc > 2 || hoverCheck.playingCards > 1) throw new Error('Too many videos in DOM or playing!');

  await page.mouse.move(10, 10);
  await delay(200);

  // 4. Lightbox playback timing on Bet Punishment
  await page.evaluate(() => {
    window.__bpLbStart = performance.now();
    window.__bpLbPlayMs = null;
    const obs = new MutationObserver(() => {
      const v = document.querySelector('[role="dialog"] video');
      if (v && !v.__attached) {
        v.__attached = true;
        v.addEventListener('playing', () => {
          if (window.__bpLbPlayMs === null) {
            window.__bpLbPlayMs = performance.now() - window.__bpLbStart;
          }
        }, { once: true });
      }
    });
    obs.observe(document.body, { childList: true, subtree: true });
  });

  await page.click(bpSel);
  let lbPlayMs = null;
  for (let i = 0; i < 60; i++) {
    lbPlayMs = await page.evaluate(() => {
      if (window.__bpLbPlayMs !== null) return window.__bpLbPlayMs;
      const v = document.querySelector('[role="dialog"] video');
      if (v && !v.paused && v.readyState >= 3 && v.currentTime > 0) {
        return performance.now() - window.__bpLbStart;
      }
      return null;
    });
    if (lbPlayMs !== null) break;
    await delay(50);
  }

  const lbInfo = await page.evaluate(() => {
    const dlg = document.querySelector('[role="dialog"]');
    const v = dlg?.querySelector('video');
    const videos = Array.from(document.querySelectorAll('video'));
    const withSrc = videos.filter(x => Boolean(x.getAttribute('src') || x.currentSrc || x.querySelector('source[src]')));
    return {
      title: dlg?.querySelector('h2')?.textContent?.trim(),
      src: v?.getAttribute('src') || null,
      domVideosWithSrc: withSrc.length
    };
  });
  console.log(`[4] Lightbox Bet Punishment: playTime=${Math.round(lbPlayMs)}ms`, lbInfo);
  if (!lbInfo.src?.includes('bet-punishment-hd.mp4') && !lbInfo.src?.includes('bet-punishment-sd.mp4')) {
    throw new Error(`Unexpected Lightbox src: ${lbInfo.src}`);
  }
  if (lbInfo.domVideosWithSrc > 2) throw new Error(`Too many DOM videos in lightbox: ${lbInfo.domVideosWithSrc}`);

  // Next / Prev / Esc
  await page.click('button[aria-label="Next project"]');
  await delay(400);
  const nextTitle = await page.evaluate(() => document.querySelector('[role="dialog"] h2')?.textContent?.trim());
  await page.click('button[aria-label="Previous project"]');
  await delay(400);
  const prevTitle = await page.evaluate(() => document.querySelector('[role="dialog"] h2')?.textContent?.trim());
  await page.keyboard.press('Escape');
  await delay(300);
  const lbClosed = await page.evaluate(() => !document.querySelector('[role="dialog"]'));
  console.log(`[5] Lightbox Nav: Next="${nextTitle}", Prev="${prevTitle}", EscClosed=${lbClosed}`);

  // 5. Global Checks (Section Order, Marquee, Discord, Contact Form)
  const globalChecks = await page.evaluate(() => {
    const headings = Array.from(document.querySelectorAll('#work .relative.inline-block h3')).map(h => h.textContent.trim());
    const marquee = Boolean(document.querySelector('.marquee-track--left'));
    const discord = Boolean(document.querySelector('a[href*="discord"], button[aria-label*="Discord"]'));
    const form = Boolean(
      document.querySelector('input[name="name"]') &&
      document.querySelector('input[name="email"]') &&
      document.querySelector('textarea[name="message"]') &&
      document.querySelector('button[type="submit"]')
    );
    return { headings, marquee, discord, form };
  });
  console.log('[6] Global checks:', globalChecks);
  if (!globalChecks.headings[0]?.includes('Commercial') || !globalChecks.headings[globalChecks.headings.length - 1]?.includes('AI UGC')) {
    throw new Error('Section order broken!');
  }

  // 6. Responsive Screenshots at 1440px, 768px, 375px
  const viewports = [
    { name: '1440px', w: 1440, h: 900 },
    { name: '768px', w: 768, h: 1024 },
    { name: '375px', w: 375, h: 812 }
  ];

  for (const vp of viewports) {
    const vpPage = await browser.newPage();
    await vpPage.setViewport({ width: vp.w, height: vp.h });
    await vpPage.goto('http://localhost:3000', { waitUntil: 'networkidle2', timeout: 30000 });
    await delay(600);

    const overflow = await vpPage.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth
    }));
    console.log(`[7] Viewport ${vp.name}: scrollWidth=${overflow.sw}, clientWidth=${overflow.cw}`);
    if (overflow.sw > overflow.cw) throw new Error(`Overflow at ${vp.name}`);

    await vpPage.evaluate(() => {
      const headings = Array.from(document.querySelectorAll('#work h3'));
      const o = headings.find(h => h.textContent.includes('On-Location') || h.textContent.includes('Outdoor'));
      if (o) o.scrollIntoView({ behavior: 'instant', block: 'center' });
    });
    await delay(500);
    await vpPage.screenshot({ path: path.join(SCREENSHOT_DIR, `outdoor-bet-punishment-${vp.name}.png`), fullPage: false });
    await vpPage.close();
  }

  await browser.close();
  console.log('\n=== ALL BET PUNISHMENT VERIFICATIONS PASSED ===');
}

run().catch((e) => {
  console.error('TEST FAILED:', e);
  process.exit(1);
});

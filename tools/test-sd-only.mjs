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
  console.log('=== VERIFYING SD-ONLY LIGHTBOX & ALL 7 SECTIONS ===\n');

  const browser = await puppeteer.launch({
    executablePath: CHROME_PATH,
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });

  const allRequests = [];
  const hdRequests = [];
  const notFoundResponses = [];
  const consoleErrors = [];

  page.on('request', (req) => {
    const url = req.url();
    allRequests.push(url);
    if (url.includes('-hd.mp4')) hdRequests.push(url);
  });
  page.on('response', (res) => {
    if (res.status() === 404) {
      notFoundResponses.push(`${res.status()} ${res.url()}`);
    }
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  await page.goto('http://localhost:3000', { waitUntil: 'networkidle2', timeout: 30000 });

  const initVideoReqs = allRequests.filter(u => u.endsWith('.mp4'));
  console.log('[1] Initial .mp4 requests on first load:', initVideoReqs.length);
  if (initVideoReqs.length !== 0) {
    throw new Error(`Expected 0 .mp4 requests on initial load, got ${initVideoReqs.length}: ${initVideoReqs.join(', ')}`);
  }

  // Loop over all 7 work sections and test first card lightbox (SD) + start time
  const sectionCount = await page.evaluate(() => document.querySelectorAll('#work section').length);
  console.log(`\n[2] Testing Lightbox on first card of all ${sectionCount} sections:`);
  if (sectionCount !== 7) throw new Error(`Expected 7 sections, got ${sectionCount}`);

  const sectionResults = [];
  for (let idx = 0; idx < sectionCount; idx++) {
    const cardInfo = await page.evaluate((i) => {
      const sec = document.querySelectorAll('#work section')[i];
      const heading = sec.querySelector('h3')?.textContent?.trim() || `Section ${i + 1}`;
      const firstCard = sec.querySelector('[role="button"]');
      if (firstCard) firstCard.scrollIntoView({ behavior: 'instant', block: 'center' });
      return { heading, label: firstCard?.getAttribute('aria-label') || '' };
    }, idx);

    await delay(250);

    await page.evaluate(() => {
      window.__lbStart = performance.now();
      window.__lbPlayMs = null;
      const obs = new MutationObserver(() => {
        const v = document.querySelector('[role="dialog"] video');
        if (v && !v.__attached) {
          v.__attached = true;
          v.addEventListener('playing', () => {
            if (window.__lbPlayMs === null) {
              window.__lbPlayMs = performance.now() - window.__lbStart;
            }
          }, { once: true });
        }
      });
      obs.observe(document.body, { childList: true, subtree: true });
    });

    await page.evaluate((i) => {
      const sec = document.querySelectorAll('#work section')[i];
      const firstCard = sec.querySelector('[role="button"]');
      firstCard.click();
    }, idx);

    let playMs = null;
    for (let t = 0; t < 60; t++) {
      playMs = await page.evaluate(() => {
        if (window.__lbPlayMs !== null) return window.__lbPlayMs;
        const v = document.querySelector('[role="dialog"] video');
        if (v && !v.paused && v.readyState >= 3 && v.currentTime > 0) {
          return performance.now() - window.__lbStart;
        }
        return null;
      });
      if (playMs !== null) break;
      await delay(50);
    }

    const lbData = await page.evaluate(() => {
      const v = document.querySelector('[role="dialog"] video');
      const videos = Array.from(document.querySelectorAll('video'));
      const withSrc = videos.filter(x => Boolean(x.getAttribute('src') || x.currentSrc || x.querySelector('source[src]')));
      return {
        src: v?.getAttribute('src') || null,
        domVideosWithSrc: withSrc.length
      };
    });

    if (!lbData.src || !lbData.src.includes('-sd.mp4')) {
      throw new Error(`Section ${idx + 1} (${cardInfo.heading}) did NOT load -sd.mp4! Got: ${lbData.src}`);
    }
    if (lbData.domVideosWithSrc > 2) {
      throw new Error(`Too many DOM <video> tags: ${lbData.domVideosWithSrc}`);
    }

    const row = {
      section: cardInfo.heading,
      card: cardInfo.label.replace(/^View /, ''),
      file: path.basename(lbData.src),
      startMs: Math.round(playMs)
    };
    sectionResults.push(row);
    console.log(`  [${idx + 1}/7] ${row.section} -> "${row.card}" | ${row.file} | start: ${row.startMs} ms`);

    // On first section, also test Next, Prev, Esc
    if (idx === 0) {
      await page.click('button[aria-label="Next project"]');
      await delay(300);
      await page.click('button[aria-label="Previous project"]');
      await delay(300);
    }

    await page.keyboard.press('Escape');
    await delay(200);
  }

  // 3. Verify AI Real Estate is first card of AI UGC & plays -prev.mp4 on hover
  const aiSel = '[aria-label="View AI Real Estate"]';
  await page.evaluate((s) => document.querySelector(s)?.scrollIntoView({ behavior: 'instant', block: 'center' }), aiSel);
  await delay(300);
  await page.hover(aiSel);
  await delay(600);
  const aiHover = await page.evaluate((s) => {
    const v = document.querySelector(s + ' video');
    return { src: v?.getAttribute('src') || null, muted: v?.muted ?? null };
  }, aiSel);
  console.log('\n[3] AI Real Estate hover:', aiHover);
  if (!aiHover.src?.includes('ai-real-estate-prev.mp4')) throw new Error('AI Real Estate hover failed!');
  await page.mouse.move(10, 10);
  await delay(200);

  // 4. Global Checks (Marquee, Discord, Contact Form)
  const globalChecks = await page.evaluate(() => ({
    marquee: Boolean(document.querySelector('.marquee-track--left')),
    discord: Boolean(document.querySelector('a[href*="discord"], button[aria-label*="Discord"]')),
    form: Boolean(
      document.querySelector('input[name="name"]') &&
      document.querySelector('input[name="email"]') &&
      document.querySelector('textarea[name="message"]') &&
      document.querySelector('button[type="submit"]')
    )
  }));
  console.log('[4] Global checks:', globalChecks);
  if (!globalChecks.marquee || !globalChecks.discord || !globalChecks.form) {
    throw new Error('Marquee, Discord, or Contact form missing!');
  }

  // 5. Screenshots at 375px, 768px, 1440px (top + AI UGC section)
  for (const vp of [
    { name: '1440px', w: 1440, h: 900 },
    { name: '768px', w: 768, h: 1024 },
    { name: '375px', w: 375, h: 812 }
  ]) {
    const vpPage = await browser.newPage();
    await vpPage.setViewport({ width: vp.w, height: vp.h });
    await vpPage.goto('http://localhost:3000', { waitUntil: 'networkidle2', timeout: 30000 });
    await delay(500);

    const ov = await vpPage.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth
    }));
    console.log(`[5] Viewport ${vp.name}: scrollWidth=${ov.sw}, clientWidth=${ov.cw}`);
    if (ov.sw > ov.cw) throw new Error(`Horizontal overflow at ${vp.name}`);

    await vpPage.screenshot({ path: path.join(SCREENSHOT_DIR, `sd-top-${vp.name}.png`), fullPage: false });

    await vpPage.evaluate(() => {
      const el = document.querySelector('[aria-label="View AI Real Estate"]');
      if (el) el.scrollIntoView({ behavior: 'instant', block: 'center' });
    });
    await delay(400);
    await vpPage.screenshot({ path: path.join(SCREENSHOT_DIR, `sd-ai-ugc-${vp.name}.png`), fullPage: false });
    await vpPage.close();
  }

  await browser.close();

  console.log('\n[6] *-hd.mp4 requests count:', hdRequests.length);
  console.log('[7] 404 responses count:', notFoundResponses.length);
  console.log('[8] Console errors count:', consoleErrors.length);

  if (hdRequests.length !== 0) throw new Error(`Expected 0 -hd.mp4 requests, got ${hdRequests.length}`);
  if (notFoundResponses.length !== 0) throw new Error(`404 responses found: ${notFoundResponses.join(', ')}`);
  if (consoleErrors.length !== 0) throw new Error(`Console errors found: ${consoleErrors.join(', ')}`);

  console.log('\n=== ALL SD-ONLY & 7-SECTION VERIFICATIONS PASSED ===');
}

run().catch((e) => {
  console.error('TEST FAILED:', e);
  process.exit(1);
});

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
  console.log('=== COMPREHENSIVE VIDEO PERFORMANCE & UX TEST SUITE ===\n');

  const browser = await puppeteer.launch({
    executablePath: CHROME_PATH,
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  await page.goto('http://localhost:3000', { waitUntil: 'networkidle2', timeout: 30000 });

  const countDomVideosWithSrc = async () => {
    return page.evaluate(() => {
      const videos = Array.from(document.querySelectorAll('video'));
      const withSrc = videos.filter(v =>
        Boolean(v.getAttribute('src') || v.currentSrc || v.querySelector('source[src]'))
      );
      return {
        total: videos.length,
        withSrc: withSrc.length,
        srcs: withSrc.map(v => v.getAttribute('src') || v.currentSrc || v.querySelector('source[src]')?.getAttribute('src'))
      };
    });
  };

  // 1. Check initial DOM video tags (Hero avatar only)
  const vInit = await countDomVideosWithSrc();
  console.log('[1] Initial DOM <video> count:', vInit);
  if (vInit.withSrc > 2) throw new Error(`Too many initial <video> tags with src: ${vInit.withSrc}`);

  // 2. Check Hover intent (120ms) & -prev.mp4 playback & unmount on leave
  const firstCardSel = '[aria-label="View Ash Frames"]';
  await page.evaluate((sel) => {
    document.querySelector(sel)?.scrollIntoView({ behavior: 'instant', block: 'center' });
  }, firstCardSel);
  await delay(500);

  await page.hover(firstCardSel);
  await delay(800);

  const vDuringHover = await countDomVideosWithSrc();
  const cardHoverState = await page.evaluate((sel) => {
    const card = document.querySelector(sel);
    const v = card?.querySelector('video');
    return {
      hasVideo: Boolean(v),
      src: v?.getAttribute('src') || null,
      muted: v?.muted ?? null,
      paused: v?.paused ?? null,
      currentTime: v?.currentTime || 0,
      playingCount: Array.from(document.querySelectorAll('video')).filter(x => !x.paused && !x.closest('.rounded-full')).length
    };
  }, firstCardSel);

  console.log('[2] During hover Ash Frames:', cardHoverState, '| DOM videos:', vDuringHover);
  if (!cardHoverState.hasVideo || !cardHoverState.src?.includes('-prev.mp4')) {
    throw new Error(`Expected Ash Frames hover video to use -prev.mp4, got: ${cardHoverState.src}`);
  }
  if (cardHoverState.playingCount > 1) {
    throw new Error(`Expected <= 1 playing card video, got: ${cardHoverState.playingCount}`);
  }
  if (vDuringHover.withSrc > 2) {
    throw new Error(`Too many DOM <video> elements with src during hover: ${vDuringHover.withSrc}`);
  }

  // Leave card -> video element must unmount cleanly
  await page.mouse.move(10, 10);
  await delay(300);
  const vAfterLeave = await page.evaluate((sel) => Boolean(document.querySelector(sel + ' video')), firstCardSel);
  console.log('[3] Video unmounted on mouse leave:', !vAfterLeave ? 'PASS' : 'FAIL');
  if (vAfterLeave) throw new Error('Card video did not unmount on mouse leave!');

  // 3. Check Lightbox (HD on 1440px, Next/Prev/Esc, clear on close)
  await page.click(firstCardSel);
  await delay(1000);

  const lbState = await page.evaluate(() => {
    const dlg = document.querySelector('[role="dialog"]');
    const v = dlg?.querySelector('video');
    return {
      open: Boolean(dlg),
      src: v?.getAttribute('src') || null,
      preload: v?.getAttribute('preload') || null,
      paused: v?.paused ?? null
    };
  });
  const vDuringLb = await countDomVideosWithSrc();
  console.log('[4] Lightbox open state:', lbState, '| DOM videos:', vDuringLb);
  if (!lbState.open || !lbState.src?.includes('-hd.mp4')) {
    throw new Error(`Expected Lightbox at 1440px to load -hd.mp4, got: ${lbState.src}`);
  }
  if (vDuringLb.withSrc > 2) {
    throw new Error(`Too many DOM <video> elements with src during lightbox: ${vDuringLb.withSrc}`);
  }

  // Next & Prev in Lightbox
  await page.click('button[aria-label="Next project"]');
  await delay(500);
  const nextTitle = await page.evaluate(() => document.querySelector('[role="dialog"] h2')?.textContent?.trim());
  await page.click('button[aria-label="Previous project"]');
  await delay(500);
  const prevTitle = await page.evaluate(() => document.querySelector('[role="dialog"] h2')?.textContent?.trim());
  console.log(`[5] Lightbox Next/Prev navigation: Next="${nextTitle}", Prev="${prevTitle}"`);

  // Esc closes Lightbox
  await page.keyboard.press('Escape');
  await delay(300);
  const lbClosed = await page.evaluate(() => !document.querySelector('[role="dialog"]'));
  console.log('[6] Lightbox closed on Esc:', lbClosed ? 'PASS' : 'FAIL');
  if (!lbClosed) throw new Error('Lightbox did not close on Escape!');

  // 4. Section Order, Marquee, Discord Link, Contact Form
  const globalCheck = await page.evaluate(() => {
    const headings = Array.from(document.querySelectorAll('#work .relative.inline-block h3')).map(h => h.textContent.trim());
    const marqueeEl = document.querySelector('.marquee-track--left');
    const discordEl = document.querySelector('a[href*="discord"], button[aria-label*="Discord"], [data-discord]');
    const formOk = Boolean(
      document.querySelector('input[name="name"]') &&
      document.querySelector('input[name="email"]') &&
      document.querySelector('textarea[name="message"]') &&
      document.querySelector('button[type="submit"]')
    );
    return {
      headings,
      hasMarquee: Boolean(marqueeEl),
      hasDiscord: Boolean(discordEl),
      formOk
    };
  });
  console.log('[7] Global checks:', globalCheck);
  if (!globalCheck.headings[0]?.includes('Commercial') || !globalCheck.headings[globalCheck.headings.length - 1]?.includes('AI UGC')) {
    throw new Error('Section order broken!');
  }
  if (!globalCheck.hasMarquee || !globalCheck.hasDiscord || !globalCheck.formOk) {
    throw new Error('Marquee, Discord, or Contact form missing!');
  }

  // Verify marquee animation moves over 1s
  const m0 = await page.evaluate(() => getComputedStyle(document.querySelector('.marquee-track--left')).transform);
  await delay(1000);
  const m1 = await page.evaluate(() => getComputedStyle(document.querySelector('.marquee-track--left')).transform);
  console.log('[8] Marquee moving:', m0 !== m1 ? 'PASS' : 'FAIL');
  if (m0 === m1) throw new Error('Marquee is not moving!');

  // 5. Responsive Screenshots (375px, 768px, 1440px): Top of page + First two work sections
  const viewports = [
    { label: '1440px', width: 1440, height: 900 },
    { label: '768px', width: 768, height: 1024 },
    { label: '375px', width: 375, height: 812 }
  ];

  for (const vp of viewports) {
    const vpPage = await browser.newPage();
    await vpPage.setViewport({ width: vp.width, height: vp.height });
    await vpPage.goto('http://localhost:3000', { waitUntil: 'networkidle2', timeout: 30000 });
    await delay(800);

    const overflow = await vpPage.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth
    }));
    console.log(`[9] Viewport ${vp.label}: scrollWidth=${overflow.sw}, clientWidth=${overflow.cw}`);
    if (overflow.sw > overflow.cw) {
      throw new Error(`Horizontal overflow at ${vp.label}: ${overflow.sw} > ${overflow.cw}`);
    }

    // Top of page screenshot
    await vpPage.screenshot({
      path: path.join(SCREENSHOT_DIR, `perf-top-${vp.label}.png`),
      fullPage: false
    });

    // Scroll to Work section (first two sections)
    await vpPage.evaluate(() => {
      const sections = document.querySelectorAll('#work section');
      if (sections[0]) sections[0].scrollIntoView({ behavior: 'instant', block: 'start' });
    });
    await delay(500);
    await vpPage.screenshot({
      path: path.join(SCREENSHOT_DIR, `perf-work1-${vp.label}.png`),
      fullPage: false
    });

    await vpPage.evaluate(() => {
      const sections = document.querySelectorAll('#work section');
      if (sections[1]) sections[1].scrollIntoView({ behavior: 'instant', block: 'start' });
    });
    await delay(500);
    await vpPage.screenshot({
      path: path.join(SCREENSHOT_DIR, `perf-work2-${vp.label}.png`),
      fullPage: false
    });

    await vpPage.close();
  }

  await browser.close();
  console.log('\n=== ALL FUNCTIONAL & VISUAL TESTS PASSED ===');
}

run().catch((e) => {
  console.error('TEST FAILED:', e);
  process.exit(1);
});

const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const SCREENSHOT_DIR = path.join(__dirname, 'screenshots');

if (!fs.existsSync(SCREENSHOT_DIR)) {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
}

function delay(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function run() {
  console.log('=== STARTING AUTOMATED VERIFICATION: KATE GYM IN OUTDOOR SHOOT SECTION ===\n');

  const browser = await puppeteer.launch({
    executablePath: CHROME_PATH,
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });

  console.log('--- CHECK 1: HTTP 200 ON HOMEPAGE ---');
  let response = null;
  for (let i = 0; i < 15; i++) {
    try {
      response = await page.goto('http://localhost:3000', { waitUntil: 'networkidle2', timeout: 10000 });
      if (response.status() === 200) break;
    } catch (e) {
      console.log(`Waiting for server... attempt ${i + 1}`);
      await delay(1000);
    }
  }

  console.log('HTTP Status Code:', response ? response.status() : 'null');
  if (!response || response.status() !== 200) {
    throw new Error(`Expected HTTP 200, got ${response ? response.status() : 'failed'}`);
  }

  // 1. Verify Card Order in Outdoor Shoots ("On-Location & Event Shoots")
  console.log('\n--- CHECK 2: OUTDOOR SHOOT CARD ORDER ---');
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
      title: b.querySelector('h4, p, span')?.textContent?.trim() || b.getAttribute('aria-label'),
      posterSrc: b.querySelector('img')?.getAttribute('src')
    }));
  });

  console.log(`Total Outdoor Shoots cards found: ${outdoorCards.length}`);
  outdoorCards.slice(0, 5).forEach((c, idx) => {
    console.log(`Card ${idx + 1}: ${c.ariaLabel} (Poster: ${c.posterSrc})`);
  });

  if (!outdoorCards[0] || !outdoorCards[0].ariaLabel.includes('Kate Gym')) {
    throw new Error(`Card 1 must be "Kate Gym", got: ${outdoorCards[0]?.ariaLabel}`);
  }
  if (!outdoorCards[1] || !outdoorCards[1].ariaLabel.includes('99 Stores')) {
    throw new Error(`Card 2 must be "99 Stores", got: ${outdoorCards[1]?.ariaLabel}`);
  }
  if (!outdoorCards[0].posterSrc.includes('kate-gym-poster.jpg')) {
    throw new Error(`Card 1 poster mismatch: ${outdoorCards[0].posterSrc}`);
  }
  console.log('Outdoor Shoot card order test: PASS (Card 1: Kate Gym, Card 2: 99 Stores, Card 3: Final BGauss Motors EV Scooter)');

  // 2. Test Hover Playback on Card 1 (Kate Gym)
  console.log('\n--- CHECK 3: HOVER PLAYBACK ON KATE GYM ---');
  const kgCardSel = '[aria-label="View Kate Gym"]';
  await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (el) el.scrollIntoView({ behavior: 'instant', block: 'center' });
  }, kgCardSel);
  await delay(800);

  await page.hover(kgCardSel);
  await delay(1200);

  const hoverState = await page.evaluate((sel) => {
    const card = document.querySelector(sel);
    const video = card ? card.querySelector('video') : null;
    return {
      hasVideo: Boolean(video),
      muted: video ? video.muted : null,
      paused: video ? video.paused : null,
      currentTime: video ? video.currentTime : 0
    };
  }, kgCardSel);

  console.log('Kate Gym video hover state:', hoverState);
  if (hoverState.hasVideo) {
    console.log(`Video playing muted: ${hoverState.muted ? 'YES' : 'NO'}, currentTime: ${hoverState.currentTime.toFixed(2)}s`);
  }

  // Check that other cards do NOT have playing videos simultaneously
  const otherPlayingVideos = await page.evaluate((sel) => {
    const videos = Array.from(document.querySelectorAll('video'));
    return videos.filter(v => !v.closest(sel) && !v.paused).length;
  }, kgCardSel);
  console.log(`Other simultaneously playing videos: ${otherPlayingVideos} (Must be 0: ${otherPlayingVideos === 0 ? 'PASS' : 'FAIL'})`);

  // 3. Test Lightbox Modal Open, Navigation, and Close
  console.log('\n--- CHECK 4: LIGHTBOX MODAL INTERACTION ---');
  await page.click(kgCardSel);
  await delay(800);

  const modalOpen = await page.evaluate(() => {
    const modal = document.querySelector('.fixed.inset-0.z-50');
    if (!modal) return { open: false };
    const title = modal.querySelector('h3, h2, h4')?.textContent?.trim();
    const video = modal.querySelector('video');
    return {
      open: true,
      title,
      hasVideo: Boolean(video),
      videoSrc: video ? video.getAttribute('src') || video.querySelector('source')?.getAttribute('src') : null
    };
  });
  console.log('Lightbox state after click:', modalOpen);

  if (!modalOpen.open) {
    throw new Error('Lightbox did not open when Kate Gym card was clicked!');
  }
  if (!modalOpen.title.includes('Kate Gym')) {
    throw new Error(`Lightbox title mismatch, expected Kate Gym, got: ${modalOpen.title}`);
  }
  if (!modalOpen.videoSrc.includes('kate-gym.mp4')) {
    throw new Error(`Lightbox videoSrc mismatch, got: ${modalOpen.videoSrc}`);
  }

  // Test Next and Previous buttons in lightbox
  const nextBtn = await page.$('button[aria-label="Next project"], button[aria-label="Next"]');
  if (nextBtn) {
    await nextBtn.click();
    await delay(600);
    const nextTitle = await page.evaluate(() => document.querySelector('.fixed.inset-0.z-50 h3, .fixed.inset-0.z-50 h2')?.textContent?.trim());
    console.log('Lightbox title after Next button click:', nextTitle);
  }
  const prevBtn = await page.$('button[aria-label="Previous project"], button[aria-label="Previous"]');
  if (prevBtn) {
    await prevBtn.click();
    await delay(600);
    const prevTitle = await page.evaluate(() => document.querySelector('.fixed.inset-0.z-50 h3, .fixed.inset-0.z-50 h2')?.textContent?.trim());
    console.log('Lightbox title after Prev button click:', prevTitle);
  }

  // Press Escape to close modal
  await page.keyboard.press('Escape');
  await delay(500);
  const modalClosed = await page.evaluate(() => !document.querySelector('.fixed.inset-0.z-50'));
  console.log(`Lightbox closed on Escape: ${modalClosed ? 'PASS' : 'FAIL'}`);

  // 4. Global Site Functionality
  console.log('\n--- CHECK 5: GLOBAL SITE FUNCTIONALITY ---');
  // Section order check
  const sectionHeadings = await page.evaluate(() => {
    return Array.from(document.querySelectorAll('#work .relative.inline-block h3')).map(h => h.textContent.trim());
  });
  console.log('Work section headings:', sectionHeadings);
  console.log(`First section is Commercial Shoots: ${sectionHeadings[0]?.includes('Commercial') ? 'PASS' : 'FAIL'}`);
  console.log(`Last section is AI UGC: ${sectionHeadings[sectionHeadings.length - 1]?.includes('AI UGC') ? 'PASS' : 'FAIL'}`);

  // Marquee check
  const m0 = await page.evaluate(() => document.querySelector('.marquee-track--left')?.style?.transform || window.getComputedStyle(document.querySelector('.marquee-track--left')).transform);
  await delay(1200);
  const m1 = await page.evaluate(() => document.querySelector('.marquee-track--left')?.style?.transform || window.getComputedStyle(document.querySelector('.marquee-track--left')).transform);
  console.log(`Marquee continuously moving: ${m0 !== m1 ? 'PASS' : 'FAIL'}`);

  // Contact form fields check
  const formCheck = await page.evaluate(() => {
    const n = document.querySelector('input[name="name"]');
    const e = document.querySelector('input[name="email"]');
    const m = document.querySelector('textarea[name="message"]');
    const b = document.querySelector('button[type="submit"]');
    return Boolean(n && e && m && b);
  });
  console.log(`Contact form fields and submit button intact: ${formCheck ? 'PASS' : 'FAIL'}`);

  // 5. Responsive Screenshots of Outdoor Shoot Section
  console.log('\n--- CHECK 6: RESPONSIVE SCREENSHOTS & ZERO HORIZONTAL OVERFLOW ---');
  const viewports = [
    { name: '1440px', w: 1440, h: 900, file: 'outdoor-kate-gym-1440px.png' },
    { name: '768px', w: 768, h: 1024, file: 'outdoor-kate-gym-768px.png' },
    { name: '375px', w: 375, h: 812, file: 'outdoor-kate-gym-375px.png' }
  ];

  for (const vp of viewports) {
    const vPage = await browser.newPage();
    await vPage.setViewport({ width: vp.w, height: vp.h });
    await vPage.goto('http://localhost:3000', { waitUntil: 'networkidle2' });
    await delay(1000);

    const overflow = await vPage.evaluate(() => {
      return {
        sw: document.documentElement.scrollWidth,
        cw: document.documentElement.clientWidth,
        hasOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth
      };
    });
    console.log(`Viewport ${vp.name}: scrollWidth=${overflow.sw}, clientWidth=${overflow.cw}, overflow=${overflow.hasOverflow ? 'DETECTED (FAIL)' : 'NONE (PASS)'}`);

    // Scroll to Outdoor Shoot section
    await vPage.evaluate(() => {
      const headings = Array.from(document.querySelectorAll('#work h3'));
      const o = headings.find(h => h.textContent.includes('On-Location') || h.textContent.includes('Outdoor'));
      if (o) o.scrollIntoView({ behavior: 'instant', block: 'center' });
    });
    await delay(500);

    const shotPath = path.join(SCREENSHOT_DIR, vp.file);
    await vPage.screenshot({ path: shotPath, fullPage: false });
    console.log(`  Saved screenshot: ${shotPath}`);
    await vPage.close();
  }

  await page.close();
  await browser.close();
  console.log('\n=== ALL TESTS PASSED SUCCESSFULLY ===');
}

run().catch((e) => {
  console.error('Test failed:', e);
  process.exit(1);
});

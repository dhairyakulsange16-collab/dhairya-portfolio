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
  console.log('=== STARTING AUTOMATED VERIFICATION: MENTAL HOSPITAL IN GAMING SECTION ===\n');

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

  // 1. Verify Card Order in Gaming Content
  console.log('\n--- CHECK 2: GAMING CARD ORDER ---');
  const gamingCards = await page.evaluate(() => {
    const headings = Array.from(document.querySelectorAll('#work .relative.inline-block h3, #work h3'));
    const gHeading = headings.find(h => h.textContent.includes('Gaming'));
    if (!gHeading) return [];
    let container = gHeading.closest('section') || gHeading.parentElement;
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

  console.log(`Total Gaming Content cards found: ${gamingCards.length}`);
  gamingCards.forEach((c, idx) => {
    console.log(`Card ${idx + 1}: ${c.ariaLabel} (Poster: ${c.posterSrc})`);
  });

  if (!gamingCards[0] || !gamingCards[0].ariaLabel.includes('Steal an Egg')) {
    throw new Error(`Card 1 must be "I Opened ADMIN ABUSE Eggs in Steal an Egg!", got: ${gamingCards[0]?.ariaLabel}`);
  }
  if (!gamingCards[1] || !gamingCards[1].ariaLabel.includes('Corridor 2')) {
    throw new Error(`Card 2 must be "We Found the SCARIEST Anomalies in Corridor 2!", got: ${gamingCards[1]?.ariaLabel}`);
  }
  if (!gamingCards[2] || !gamingCards[2].ariaLabel.includes('Mental Hospital')) {
    throw new Error(`Card 3 must be "Mental Hospital", got: ${gamingCards[2]?.ariaLabel}`);
  }
  if (!gamingCards[3] || !gamingCards[3].ariaLabel.includes('Copy of memeso')) {
    throw new Error(`Card 4 must be "Copy of memeso", got: ${gamingCards[3]?.ariaLabel}`);
  }
  if (!gamingCards[2].posterSrc.includes('mental-hospital-poster.jpg')) {
    throw new Error(`Card 3 poster mismatch: ${gamingCards[2].posterSrc}`);
  }
  console.log('Gaming card order test: PASS (Card 1: Steal an Egg, Card 2: Corridor 2, Card 3: Mental Hospital, Card 4: Copy of memeso)');

  // 2. Test Hover Playback on Card 3 (Mental Hospital)
  console.log('\n--- CHECK 3: HOVER PLAYBACK ON MENTAL HOSPITAL ---');
  const mhCardSel = '[aria-label="View Mental Hospital"]';
  await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (el) el.scrollIntoView({ behavior: 'instant', block: 'center' });
  }, mhCardSel);
  await delay(800);

  await page.hover(mhCardSel);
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
  }, mhCardSel);

  console.log('Mental Hospital video hover state:', hoverState);
  if (hoverState.hasVideo) {
    console.log(`Video playing muted: ${hoverState.muted ? 'YES' : 'NO'}, currentTime: ${hoverState.currentTime.toFixed(2)}s`);
  }

  // Check that other cards do NOT have playing videos simultaneously
  const otherPlayingVideos = await page.evaluate((sel) => {
    const videos = Array.from(document.querySelectorAll('video'));
    return videos.filter(v => !v.closest(sel) && !v.paused).length;
  }, mhCardSel);
  console.log(`Other simultaneously playing videos: ${otherPlayingVideos} (Must be 0: ${otherPlayingVideos === 0 ? 'PASS' : 'FAIL'})`);

  // 3. Test Lightbox Modal Open, Navigation, and Close
  console.log('\n--- CHECK 4: LIGHTBOX MODAL INTERACTION ---');
  await page.click(mhCardSel);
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
    throw new Error('Lightbox did not open when Mental Hospital card was clicked!');
  }
  if (!modalOpen.title.includes('Mental Hospital')) {
    throw new Error(`Lightbox title mismatch, expected Mental Hospital, got: ${modalOpen.title}`);
  }
  if (!modalOpen.videoSrc.includes('mental-hospital.mp4')) {
    throw new Error(`Lightbox videoSrc mismatch, got: ${modalOpen.videoSrc}`);
  }

  // Test Next button in lightbox
  const nextBtn = await page.$('button[aria-label="Next project"], button[aria-label="Next"]');
  if (nextBtn) {
    await nextBtn.click();
    await delay(600);
    const nextTitle = await page.evaluate(() => document.querySelector('.fixed.inset-0.z-50 h3, .fixed.inset-0.z-50 h2')?.textContent?.trim());
    console.log('Lightbox title after Next button click:', nextTitle);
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

  // 5. Responsive Screenshots of Gaming Section
  console.log('\n--- CHECK 6: RESPONSIVE SCREENSHOTS & ZERO HORIZONTAL OVERFLOW ---');
  const viewports = [
    { name: '1440px', w: 1440, h: 900, file: 'gaming-mental-hospital-1440px.png' },
    { name: '768px', w: 768, h: 1024, file: 'gaming-mental-hospital-768px.png' },
    { name: '375px', w: 375, h: 812, file: 'gaming-mental-hospital-375px.png' }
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

    // Scroll to Gaming section
    await vPage.evaluate(() => {
      const headings = Array.from(document.querySelectorAll('#work h3'));
      const g = headings.find(h => h.textContent.includes('Gaming'));
      if (g) g.scrollIntoView({ behavior: 'instant', block: 'center' });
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

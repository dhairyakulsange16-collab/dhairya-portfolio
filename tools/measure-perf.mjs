import puppeteer from 'puppeteer-core';
import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const mode = process.argv.includes('--after') ? 'AFTER' : 'BEFORE';
const takeShots = process.argv.includes('--screenshots');

const SCREENSHOT_DIR = path.join(process.cwd(), 'tools', 'screenshots');
if (!fs.existsSync(SCREENSHOT_DIR)) fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

function delay(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function run() {
  console.log(`\n=== PERFORMANCE MEASUREMENT (${mode}) ===`);
  const browser = await puppeteer.launch({
    executablePath: CHROME_PATH,
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  // 1. Throttled Page Load + Scroll + Hover + Lightbox measurement
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });

  const client = await page.target().createCDPSession();
  await client.send('Network.enable');
  await client.send('Network.setCacheDisabled', { cacheDisabled: true });
  // Fast 3G / Slow 4G: 1.6 Mbps down = 200 * 1024 bytes/s, 750 kbps up = 96 * 1024 bytes/s, 150ms latency
  await client.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 150,
    downloadThroughput: 200 * 1024,
    uploadThroughput: 96 * 1024
  });

  const requests = new Map();
  let totalEncodedBytes = 0;
  let totalRequests = 0;
  let videoRequests = 0;
  let videoBytes = 0;

  client.on('Network.requestWillBeSent', (params) => {
    requests.set(params.requestId, {
      url: params.request.url,
      type: params.type,
      bytes: 0
    });
  });

  client.on('Network.dataReceived', (params) => {
    const req = requests.get(params.requestId);
    const chunk = params.encodedDataLength || params.dataLength || 0;
    if (req) {
      req.bytes += chunk;
    }
  });

  client.on('Network.loadingFinished', (params) => {
    const req = requests.get(params.requestId);
    if (req) {
      const b = Math.max(req.bytes, params.encodedDataLength || 0);
      totalEncodedBytes += b;
      totalRequests++;
      if (req.url.includes('.mp4') || req.url.includes('.webm') || req.type === 'Media') {
        videoRequests++;
        videoBytes += b;
      }
    }
  });

  const navStart = Date.now();
  await page.goto('http://localhost:3000', { waitUntil: 'load', timeout: 180000 });
  const loadElapsed = Date.now() - navStart;
  await delay(1000);

  const initialMetrics = await page.evaluate(() => {
    const videos = Array.from(document.querySelectorAll('video'));
    const videosWithSrc = videos.filter(v => v.getAttribute('src') || v.querySelector('source[src]'));
    return {
      totalVideoTags: videos.length,
      videoTagsWithSrc: videosWithSrc.length
    };
  });

  const firstLoadBytes = totalEncodedBytes;
  const firstLoadReqs = totalRequests;
  const firstLoadVideoReqs = videoRequests;
  const firstLoadVideoBytes = videoBytes;

  console.log(`\n[1. First Load (No Scroll, Throttled 1.6Mbps / 150ms)]`);
  console.log(`  Load Time (networkidle2): ${(loadElapsed / 1000).toFixed(2)}s`);
  console.log(`  Total Requests: ${firstLoadReqs}`);
  console.log(`  Total Bytes: ${(firstLoadBytes / (1024 * 1024)).toFixed(2)} MB (${(firstLoadBytes / 1024).toFixed(0)} KB)`);
  console.log(`  Video/Media Requests: ${firstLoadVideoReqs} (${(firstLoadVideoBytes / 1024).toFixed(0)} KB)`);
  console.log(`  DOM <video> tags: ${initialMetrics.totalVideoTags} total, ${initialMetrics.videoTagsWithSrc} with src`);

  // 2. Scroll through entire page
  console.log(`\n[2. Scrolling Whole Page...]`);
  await page.evaluate(async () => {
    const step = 600;
    for (let y = 0; y <= document.body.scrollHeight; y += step) {
      window.scrollTo(0, y);
      await new Promise(r => setTimeout(r, 120));
    }
    window.scrollTo(0, 0);
  });
  await delay(2500);

  const afterScrollMetrics = await page.evaluate(() => {
    const videos = Array.from(document.querySelectorAll('video'));
    const videosWithSrc = videos.filter(v => v.getAttribute('src') || v.querySelector('source[src]'));
    return {
      totalVideoTags: videos.length,
      videoTagsWithSrc: videosWithSrc.length
    };
  });

  console.log(`  Total Requests after scroll: ${totalRequests}`);
  console.log(`  Total Bytes after scroll: ${(totalEncodedBytes / (1024 * 1024)).toFixed(2)} MB (${(totalEncodedBytes / 1024).toFixed(0)} KB)`);
  console.log(`  Video/Media Requests after scroll: ${videoRequests} (${(videoBytes / (1024 * 1024)).toFixed(2)} MB)`);
  console.log(`  DOM <video> tags after scroll: ${afterScrollMetrics.totalVideoTags} total, ${afterScrollMetrics.videoTagsWithSrc} with src`);

  // 3. Hover first card and measure time until first video frame plays
  console.log(`\n[3. Hover First Card Timing (Throttled)]`);
  const firstCardSelector = '#work [role="button"]';
  await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (el) el.scrollIntoView({ behavior: 'instant', block: 'center' });
  }, firstCardSelector);
  await delay(400);

  // Attach playing listener inside page before hover
  await page.evaluate((sel) => {
    const card = document.querySelector(sel);
    window.__hoverPlayStart = performance.now();
    window.__hoverPlayingMs = null;
    const obs = new MutationObserver(() => {
      const v = card.querySelector('video');
      if (v && !v.__listenerAttached) {
        v.__listenerAttached = true;
        const mark = () => {
          if (window.__hoverPlayingMs === null && v.currentTime >= 0) {
            window.__hoverPlayingMs = performance.now() - window.__hoverPlayStart;
          }
        };
        v.addEventListener('playing', mark, { once: true });
        if (!v.paused && v.readyState >= 2) mark();
      }
    });
    obs.observe(card, { childList: true, subtree: true, attributes: true });
    const existingV = card.querySelector('video');
    if (existingV) {
      existingV.__listenerAttached = true;
      existingV.addEventListener('playing', () => {
        if (window.__hoverPlayingMs === null) {
          window.__hoverPlayingMs = performance.now() - window.__hoverPlayStart;
        }
      }, { once: true });
    }
    window.__hoverObs = obs;
  }, firstCardSelector);

  const hoverT0 = Date.now();
  await page.hover(firstCardSelector);

  let hoverTimeMs = null;
  for (let i = 0; i < 150; i++) {
    hoverTimeMs = await page.evaluate((sel) => {
      if (window.__hoverPlayingMs !== null) return window.__hoverPlayingMs;
      const v = document.querySelector(sel + ' video');
      if (v && !v.paused && v.readyState >= 3 && v.currentTime > 0) {
        return performance.now() - window.__hoverPlayStart;
      }
      return null;
    }, firstCardSelector);
    if (hoverTimeMs !== null) break;
    await delay(100);
  }
  const hoverResult = hoverTimeMs !== null ? `${Math.round(hoverTimeMs)} ms` : `TIMEOUT (>15000 ms, elapsed ${Date.now() - hoverT0}ms)`;
  console.log(`  Time from hover until first frame plays: ${hoverResult}`);

  // Move mouse away before opening lightbox
  await page.mouse.move(10, 10);
  await delay(300);

  // 4. Open Lightbox on first card and measure time until playback starts
  console.log(`\n[4. Open Lightbox Playback Timing (Throttled)]`);
  await page.evaluate(() => {
    window.__lbStart = performance.now();
    window.__lbPlayingMs = null;
    const obs = new MutationObserver(() => {
      const v = document.querySelector('[role="dialog"] video');
      if (v && !v.__lbAttached) {
        v.__lbAttached = true;
        v.addEventListener('playing', () => {
          if (window.__lbPlayingMs === null) {
            window.__lbPlayingMs = performance.now() - window.__lbStart;
          }
        }, { once: true });
      }
    });
    obs.observe(document.body, { childList: true, subtree: true });
    window.__lbObs = obs;
  });

  await page.click(firstCardSelector);
  let lbTimeMs = null;
  for (let i = 0; i < 200; i++) {
    lbTimeMs = await page.evaluate(() => {
      if (window.__lbPlayingMs !== null) return window.__lbPlayingMs;
      const v = document.querySelector('[role="dialog"] video');
      if (v && !v.paused && v.readyState >= 3 && v.currentTime > 0) {
        return performance.now() - window.__lbStart;
      }
      return null;
    });
    if (lbTimeMs !== null) break;
    await delay(100);
  }
  const lbResult = lbTimeMs !== null ? `${Math.round(lbTimeMs)} ms` : `TIMEOUT (>20000 ms)`;
  console.log(`  Time from opening lightbox until playback starts: ${lbResult}`);

  await page.keyboard.press('Escape');
  await delay(400);

  await browser.close();

  // 5. Lighthouse Performance Score
  console.log(`\n[5. Running Lighthouse Performance Audit...]`);
  let lhScore = 'N/A';
  let lhFcp = 'N/A';
  let lhLcp = 'N/A';
  try {
    const outPath = path.join(process.cwd(), 'tools', `lh-${mode.toLowerCase()}.json`);
    execSync(
      `npx --yes lighthouse http://localhost:3000 --only-categories=performance --chrome-flags="--headless=new --no-sandbox" --output=json --output-path="${outPath}" --quiet`,
      { stdio: 'pipe', timeout: 180000 }
    );
    const lh = JSON.parse(fs.readFileSync(outPath, 'utf8'));
    lhScore = Math.round((lh.categories?.performance?.score || 0) * 100);
    lhFcp = lh.audits?.['first-contentful-paint']?.displayValue || 'N/A';
    lhLcp = lh.audits?.['largest-contentful-paint']?.displayValue || 'N/A';
    const lhBytes = lh.audits?.['total-byte-weight']?.numericValue || 0;
    console.log(`  Lighthouse Performance Score (Mobile Throttled): ${lhScore} / 100 (FCP: ${lhFcp}, LCP: ${lhLcp}, Total Bytes: ${(lhBytes / (1024*1024)).toFixed(2)} MB)`);
  } catch (e) {
    console.log('  Lighthouse error:', e.message);
  }

  // Save summary JSON
  const summary = {
    mode,
    firstLoadBytes,
    firstLoadReqs,
    firstLoadVideoReqs,
    afterScrollBytes: totalEncodedBytes,
    afterScrollReqs: totalRequests,
    afterScrollVideoReqs: videoRequests,
    domVideoTagsInitial: initialMetrics,
    domVideoTagsAfterScroll: afterScrollMetrics,
    hoverPlayMs: hoverTimeMs !== null ? Math.round(hoverTimeMs) : null,
    lightboxPlayMs: lbTimeMs !== null ? Math.round(lbTimeMs) : null,
    lighthouseScore: lhScore,
    lighthouseFcp: lhFcp,
    lighthouseLcp: lhLcp
  };
  fs.writeFileSync(path.join(process.cwd(), 'tools', `perf-${mode.toLowerCase()}.json`), JSON.stringify(summary, null, 2));
  console.log('\nSaved summary:', `tools/perf-${mode.toLowerCase()}.json`);
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});

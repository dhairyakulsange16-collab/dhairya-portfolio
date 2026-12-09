import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import sharp from 'sharp';

const ROOT = process.cwd();
const PROJECTS_PATH = path.join(ROOT, 'src', 'data', 'projects.ts');
const MANIFEST_PATH = path.join(ROOT, 'tools', 'encoded-manifest.json');

function getArg(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return null;
}

function probeVideo(filePath) {
  const out = execFileSync('ffprobe', [
    '-v', 'error',
    '-show_entries', 'format=duration:stream=codec_type,width,height,r_frame_rate',
    '-print_format', 'json',
    filePath
  ], { encoding: 'utf8' });
  const data = JSON.parse(out);
  const v = data.streams.find(s => s.codec_type === 'video');
  const a = data.streams.find(s => s.codec_type === 'audio');
  const duration = parseFloat(data.format?.duration || 0);
  let fps = 30;
  if (v && v.r_frame_rate && v.r_frame_rate.includes('/')) {
    const [n, d] = v.r_frame_rate.split('/').map(Number);
    if (d > 0) fps = n / d;
  }
  return {
    width: v?.width || 540,
    height: v?.height || 960,
    duration,
    fps: Math.max(15, Math.min(60, Math.round(fps))),
    hasAudio: Boolean(a)
  };
}

function runFfmpeg(args) {
  execFileSync('ffmpeg', ['-y', '-v', 'error', ...args], { stdio: 'inherit' });
}

function formatMB(bytes) {
  return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
}

function formatKB(bytes) {
  return (bytes / 1024).toFixed(0) + ' KB';
}

async function encodeSingleAsset({
  id,
  metaSource,
  dirAbs,
  hdDirAbs,
  webDir,
  rawBase,
  posterSourcePath,
  origSize
}) {
  if (!fs.existsSync(dirAbs)) {
    fs.mkdirSync(dirAbs, { recursive: true });
  }
  if (!fs.existsSync(hdDirAbs)) {
    fs.mkdirSync(hdDirAbs, { recursive: true });
  }

  const prevName = `${rawBase}-prev.mp4`;
  const sdName = `${rawBase}-sd.mp4`;
  const hdName = `${rawBase}-hd.mp4`;
  const posterSmName = `${rawBase}-poster-sm.webp`;
  const posterLgName = `${rawBase}-poster-lg.webp`;

  const prevAbs = path.join(dirAbs, prevName);
  const sdAbs = path.join(dirAbs, sdName);
  const hdAbs = path.join(hdDirAbs, hdName);
  const posterSmAbs = path.join(dirAbs, posterSmName);
  const posterLgAbs = path.join(dirAbs, posterLgName);

  const info = probeVideo(metaSource);
  const shortSide = Math.min(info.width, info.height);
  const isPortrait = info.height > info.width;
  const gop = Math.max(24, Math.round(info.fps * 2));

  // 1. Preview clip (<slug>-prev.mp4): ~5.5s at ~18% duration, short side 480px, no audio, crf 30 slow, faststart, < 1MB
  if (!fs.existsSync(prevAbs) || fs.statSync(prevAbs).size < 5000) {
    const startSec = Math.max(0, Math.min(info.duration * 0.18, Math.max(0, info.duration - 5.5)));
    const prevDur = Math.min(5.5, Math.max(2, info.duration - startSec));
    const scaleArgs = shortSide > 480 ? ['-vf', isPortrait ? 'scale=480:-2' : 'scale=-2:480'] : [];

    let crf = 30;
    const tmpPrev = prevAbs + '.tmp.mp4';
    while (true) {
      const extraArgs = crf > 34 ? ['-maxrate', '900k', '-bufsize', '1800k'] : [];
      runFfmpeg([
        '-ss', startSec.toFixed(2),
        '-i', metaSource,
        '-t', prevDur.toFixed(2),
        ...scaleArgs,
        '-an',
        '-c:v', 'libx264',
        '-preset', 'slow',
        '-crf', String(crf),
        '-pix_fmt', 'yuv420p',
        ...extraArgs,
        '-movflags', '+faststart',
        tmpPrev
      ]);
      const sz = fs.statSync(tmpPrev).size;
      if (sz < 1024 * 1024 || crf >= 38) {
        fs.renameSync(tmpPrev, prevAbs);
        break;
      }
      crf += 4;
    }
  }

  // 2. SD version (<slug>-sd.mp4): short side 720px (no upscale), High profile, crf 26, maxrate 2000k, AAC 96k, 2s GOP
  if (!fs.existsSync(sdAbs) || fs.statSync(sdAbs).size < 10000) {
    const scaleArgs = shortSide > 720 ? ['-vf', isPortrait ? 'scale=720:-2' : 'scale=-2:720'] : [];
    const audioArgs = info.hasAudio ? ['-c:a', 'aac', '-b:a', '96k'] : ['-an'];
    const tmpSd = sdAbs + '.tmp.mp4';
    runFfmpeg([
      '-i', metaSource,
      ...scaleArgs,
      '-c:v', 'libx264',
      '-profile:v', 'high',
      '-preset', 'medium',
      '-crf', '26',
      '-maxrate', '2000k',
      '-bufsize', '4000k',
      '-pix_fmt', 'yuv420p',
      '-g', String(gop),
      '-keyint_min', String(gop),
      '-sc_threshold', '0',
      ...audioArgs,
      '-movflags', '+faststart',
      tmpSd
    ]);
    fs.renameSync(tmpSd, sdAbs);
  }

  // 3. HD version (<slug>-hd.mp4): cap short side at 1080px (never upscale), High profile, crf 24, maxrate 5000k, AAC 128k, 2s GOP, <= 40MB
  if (!fs.existsSync(hdAbs) || fs.statSync(hdAbs).size < 10000) {
    const scaleArgs = shortSide > 1080 ? ['-vf', isPortrait ? 'scale=1080:-2' : 'scale=-2:1080'] : [];
    const audioArgs = info.hasAudio ? ['-c:a', 'aac', '-b:a', '128k'] : ['-an'];
    let crf = 24;
    const tmpHd = hdAbs + '.tmp.mp4';
    while (true) {
      runFfmpeg([
        '-i', metaSource,
        ...scaleArgs,
        '-c:v', 'libx264',
        '-profile:v', 'high',
        '-preset', 'medium',
        '-crf', String(crf),
        '-maxrate', '5000k',
        '-bufsize', '10000k',
        '-pix_fmt', 'yuv420p',
        '-g', String(gop),
        '-keyint_min', String(gop),
        '-sc_threshold', '0',
        ...audioArgs,
        '-movflags', '+faststart',
        tmpHd
      ]);
      const sz = fs.statSync(tmpHd).size;
      if (sz <= 40 * 1024 * 1024 || crf >= 30) {
        fs.renameSync(tmpHd, hdAbs);
        break;
      }
      crf += 2;
    }
  }

  // 4. Posters: if no posterSourcePath provided, extract real frames around 20-30% and pick richest frame
  let tempCandidateDir = null;
  let posterInput = posterSourcePath && fs.existsSync(posterSourcePath) ? posterSourcePath : null;
  if (!posterInput) {
    if (fs.existsSync(posterLgAbs) && fs.statSync(posterLgAbs).size >= 500) {
      posterInput = posterLgAbs;
    } else {
      tempCandidateDir = path.join(ROOT, 'tools', `tmp_posters_${rawBase}`);
      fs.mkdirSync(tempCandidateDir, { recursive: true });
      const fractions = [0.20, 0.23, 0.26, 0.29];
      let bestPath = null;
      let maxBytes = 0;
      for (const f of fractions) {
        const ts = Math.max(0.5, info.duration * f).toFixed(2);
        const outImg = path.join(tempCandidateDir, `frame_${ts}.png`);
        runFfmpeg(['-ss', ts, '-i', hdAbs, '-frames:v', '1', outImg]);
        if (fs.existsSync(outImg)) {
          const sz = fs.statSync(outImg).size;
          if (sz > maxBytes) {
            maxBytes = sz;
            bestPath = outImg;
          }
        }
      }
      posterInput = bestPath;
    }
  }

  if (!fs.existsSync(posterSmAbs) || fs.statSync(posterSmAbs).size < 500) {
    const tmpSm = posterSmAbs + '.tmp.webp';
    await sharp(posterInput)
      .resize({ width: 640, withoutEnlargement: true })
      .webp({ quality: 75 })
      .toFile(tmpSm);
    fs.renameSync(tmpSm, posterSmAbs);
  }
  if (!fs.existsSync(posterLgAbs) || fs.statSync(posterLgAbs).size < 500) {
    const tmpLg = posterLgAbs + '.tmp.webp';
    await sharp(posterInput)
      .resize({ width: 1280, withoutEnlargement: true })
      .webp({ quality: 75 })
      .toFile(tmpLg);
    fs.renameSync(tmpLg, posterLgAbs);
  }

  const blurBuf = await sharp(posterInput)
    .resize({ width: 16 })
    .webp({ quality: 50 })
    .toBuffer();
  const blurDataURL = `data:image/webp;base64,${blurBuf.toString('base64')}`;

  if (tempCandidateDir && fs.existsSync(tempCandidateDir)) {
    fs.rmSync(tempCandidateDir, { recursive: true, force: true });
  }

  return {
    id,
    rawBase,
    info,
    aspect: isPortrait ? '9:16' : (info.width === info.height ? '9:16' : '16:9'),
    orientation: isPortrait ? '9:16 Vertical' : (info.width === info.height ? '1:1 Square' : '16:9 Horizontal'),
    previewSrc: `${webDir}/${prevName}`,
    sdSrc: `${webDir}/${sdName}`,
    posterSm: `${webDir}/${posterSmName}`,
    posterLg: `${webDir}/${posterLgName}`,
    blurDataURL,
    origSize,
    prevSize: fs.statSync(prevAbs).size,
    sdSize: fs.statSync(sdAbs).size,
    hdSize: fs.statSync(hdAbs).size,
    smSize: fs.statSync(posterSmAbs).size,
    lgSize: fs.statSync(posterLgAbs).size
  };
}

const singleSrc = getArg('--src');
const singleSlug = getArg('--slug');
const singleCat = getArg('--category');

if (singleSrc) {
  if (!singleSlug || !singleCat) {
    throw new Error('When using --src, both --slug and --category are required.');
  }
  if (!fs.existsSync(singleSrc)) {
    throw new Error(`Source file not found: ${singleSrc}`);
  }
  const dirAbs = path.join(ROOT, 'public', 'assets', singleCat);
  const hdDirAbs = path.join(ROOT, 'raw', 'hd-archive', singleCat);
  const webDir = `/assets/${singleCat}`;
  const origSize = fs.statSync(singleSrc).size;
  const posterArg = getArg('--poster');

  const res = await encodeSingleAsset({
    id: `${singleCat}-${singleSlug}`,
    metaSource: singleSrc,
    dirAbs,
    hdDirAbs,
    webDir,
    rawBase: singleSlug,
    posterSourcePath: posterArg,
    origSize
  });

  const hdSav = (((res.origSize - res.hdSize) / res.origSize) * 100).toFixed(1) + '%';
  const sdSav = (((res.origSize - res.sdSize) / res.origSize) * 100).toFixed(1) + '%';
  console.log('\n=== SINGLE ASSET ENCODING SUMMARY ===');
  console.log('| Slug | Orientation | Resolution | Duration | Original | Preview | SD | HD | Poster SM | Poster LG | HD Saving | SD Saving |');
  console.log('|------|-------------|------------|----------|----------|---------|----|----|-----------|-----------|-----------|-----------|');
  console.log(`| ${res.rawBase} | ${res.orientation} | ${res.info.width}x${res.info.height} | ${res.info.duration.toFixed(2)}s | ${formatMB(res.origSize)} | ${formatKB(res.prevSize)} | ${formatMB(res.sdSize)} | ${formatMB(res.hdSize)} | ${formatKB(res.smSize)} | ${formatKB(res.lgSize)} | ${hdSav} | ${sdSav} |`);

  fs.writeFileSync(path.join(ROOT, 'tools', `encoded-${singleSlug}.json`), JSON.stringify(res, null, 2));
  console.log(`\nSaved metadata: tools/encoded-${singleSlug}.json`);
} else {
  const projectsContent = fs.readFileSync(PROJECTS_PATH, 'utf8');
  const projectsMatch = projectsContent.match(/export const PROJECTS: Project\[\] = (\[[\s\S]*?\]);/);
  if (!projectsMatch) {
    throw new Error('Could not parse PROJECTS from src/data/projects.ts');
  }
  const projects = JSON.parse(projectsMatch[1]);

  const manifest = [];
  let idx = 0;

  for (const project of projects) {
    idx++;
    const relVideo = project.videoPath || project.hdSrc;
    const relPoster = project.posterPath || project.posterLg;
    if (!relVideo || !relPoster) {
      throw new Error(`Missing videoPath or posterPath for ${project.id}`);
    }

    const absSourceVideo = path.join(ROOT, 'public', relVideo.replace(/^\//, ''));
    const absSourcePoster = path.join(ROOT, 'public', relPoster.replace(/^\//, ''));

    const dirAbs = path.dirname(absSourceVideo);
    const hdDirAbs = path.join(ROOT, 'raw', 'hd-archive', project.folderSlug);
    const webDir = path.dirname(relVideo).replace(/\\/g, '/');
    const rawBase = path.basename(relVideo, path.extname(relVideo)).replace(/-(prev|sd|hd)$/, '');

    const origSize = fs.existsSync(absSourceVideo) ? fs.statSync(absSourceVideo).size : 0;
    const metaSource = fs.existsSync(absSourceVideo) ? absSourceVideo : path.join(hdDirAbs, `${rawBase}-hd.mp4`);

    const res = await encodeSingleAsset({
      id: project.id,
      metaSource,
      dirAbs,
      hdDirAbs,
      webDir,
      rawBase,
      posterSourcePath: absSourcePoster,
      origSize
    });

    const pctSaved = origSize > 0 ? (((origSize - res.sdSize) / origSize) * 100).toFixed(1) : '0.0';
    console.log(`[${String(idx).padStart(2, '0')}/${projects.length}] ${rawBase} | orig: ${formatMB(origSize)} -> prev: ${formatKB(res.prevSize)} | sd: ${formatMB(res.sdSize)} (${pctSaved}% saved vs orig) | hd: ${formatMB(res.hdSize)} | posters: ${formatKB(res.smSize)}/${formatKB(res.lgSize)}`);

    manifest.push(res);
  }

  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2));

  console.log('\n=== ENCODING SUMMARY TABLE ===');
  console.log('| # | Slug | Old Size | Preview | SD | HD | HD Saving vs Old | SD Saving vs Old |');
  console.log('|---|------|----------|---------|----|----|------------------|------------------|');
  manifest.forEach((m, i) => {
    const hdSav = m.origSize > 0 ? (((m.origSize - m.hdSize) / m.origSize) * 100).toFixed(1) + '%' : 'N/A';
    const sdSav = m.origSize > 0 ? (((m.origSize - m.sdSize) / m.origSize) * 100).toFixed(1) + '%' : 'N/A';
    console.log(`| ${i + 1} | ${m.rawBase} | ${formatMB(m.origSize)} | ${formatKB(m.prevSize)} | ${formatMB(m.sdSize)} | ${formatMB(m.hdSize)} | ${hdSav} | ${sdSav} |`);
  });

  const sum = (k) => manifest.reduce((a, b) => a + b[k], 0);
  console.log(`\nTOTALS (${manifest.length} videos):`);
  console.log(`  Old Videos: ${formatMB(sum('origSize'))}`);
  console.log(`  Previews:   ${formatMB(sum('prevSize'))}`);
  console.log(`  SD Set:     ${formatMB(sum('sdSize'))}`);
  console.log(`  HD Set:     ${formatMB(sum('hdSize'))}`);
  console.log(`  New Total (Prev + SD + HD + WebP Posters): ${formatMB(sum('prevSize') + sum('sdSize') + sum('hdSize') + sum('smSize') + sum('lgSize'))}`);
  const maxHd = manifest.reduce((a, b) => (b.hdSize > a.hdSize ? b : a), manifest[0]);
  console.log(`  Largest HD file: ${maxHd.rawBase}-hd.mp4 (${formatMB(maxHd.hdSize)})`);
  const maxPrev = manifest.reduce((a, b) => (b.prevSize > a.prevSize ? b : a), manifest[0]);
  console.log(`  Largest Preview file: ${maxPrev.rawBase}-prev.mp4 (${formatKB(maxPrev.prevSize)})`);
}

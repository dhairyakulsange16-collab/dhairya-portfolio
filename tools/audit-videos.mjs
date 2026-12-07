import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';

const assetsDir = path.join(process.cwd(), 'public', 'assets');

function findMp4s(dir) {
  let results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results = results.concat(findMp4s(full));
    } else if (entry.name.toLowerCase().endsWith('.mp4')) {
      results.push(full);
    }
  }
  return results;
}

function checkFaststart(filePath) {
  // Parse top-level MP4 boxes until 'moov' or 'mdat' is seen
  const fd = fs.openSync(filePath, 'r');
  try {
    const fileSize = fs.fstatSync(fd).size;
    let offset = 0;
    const buf = Buffer.alloc(16);
    while (offset + 8 <= fileSize) {
      fs.readSync(fd, buf, 0, 16, offset);
      let boxSize = buf.readUInt32BE(0);
      const boxType = buf.toString('ascii', 4, 8);
      if (boxSize === 1) {
        boxSize = Number(buf.readBigUInt64BE(8));
      } else if (boxSize === 0) {
        boxSize = fileSize - offset;
      }
      if (boxType === 'moov') return 'YES';
      if (boxType === 'mdat') return 'NO (mdat first)';
      if (boxSize <= 0) break;
      offset += boxSize;
    }
    return 'UNKNOWN';
  } finally {
    fs.closeSync(fd);
  }
}

function getGopInfo(filePath, fpsNum) {
  // Check packet pts_time of keyframes in first 20 seconds to estimate GOP interval
  try {
    const out = execFileSync('ffprobe', [
      '-v', 'error',
      '-select_streams', 'v:0',
      '-skip_frame', 'nokey',
      '-show_entries', 'frame=pts_time',
      '-read_intervals', '%+20',
      '-print_format', 'json',
      filePath
    ], { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
    const parsed = JSON.parse(out);
    const frames = (parsed.frames || []).map(f => parseFloat(f.pts_time)).filter(n => !isNaN(n));
    if (frames.length >= 2) {
      const diffs = [];
      for (let i = 1; i < frames.length; i++) {
        diffs.push(frames[i] - frames[i - 1]);
      }
      const avgSec = diffs.reduce((a, b) => a + b, 0) / diffs.length;
      const maxSec = Math.max(...diffs);
      return `${avgSec.toFixed(1)}s avg / ${maxSec.toFixed(1)}s max (~${Math.round(avgSec * fpsNum)}f)`;
    } else if (frames.length === 1) {
      return `>20s (1 keyframe in 20s)`;
    }
    return 'N/A';
  } catch (e) {
    return 'ERR';
  }
}

const files = findMp4s(assetsDir);
const rows = [];

for (const filePath of files) {
  const stat = fs.statSync(filePath);
  const rel = path.relative(assetsDir, filePath);
  const parts = rel.split(path.sep);
  const category = parts.length > 1 ? parts[0] : 'root';
  const fileName = parts[parts.length - 1];

  const probeJson = execFileSync('ffprobe', [
    '-v', 'error',
    '-show_entries', 'format=duration,bit_rate:stream=codec_type,codec_name,width,height,bit_rate,r_frame_rate',
    '-print_format', 'json',
    filePath
  ], { encoding: 'utf8' });

  const data = JSON.parse(probeJson);
  const v = data.streams.find(s => s.codec_type === 'video');
  const a = data.streams.find(s => s.codec_type === 'audio');
  const duration = parseFloat(data.format?.duration || 0);

  let fps = 30;
  if (v && v.r_frame_rate && v.r_frame_rate.includes('/')) {
    const [n, d] = v.r_frame_rate.split('/').map(Number);
    if (d > 0) fps = n / d;
  }

  const vBitrate = v?.bit_rate ? Math.round(parseInt(v.bit_rate) / 1000) + 'k' : 'N/A';
  const aBitrate = a ? (a.bit_rate ? Math.round(parseInt(a.bit_rate) / 1000) + 'k' : 'present') : 'none';
  const faststart = checkFaststart(filePath);
  const gop = getGopInfo(filePath, fps);

  rows.push({
    fileName,
    category,
    resolution: v ? `${v.width}x${v.height}` : 'N/A',
    duration: duration.toFixed(1) + 's',
    vBitrate,
    aBitrate,
    codec: v ? `${v.codec_name}/${a ? a.codec_name : 'none'}` : 'N/A',
    sizeBytes: stat.size,
    sizeMB: (stat.size / (1024 * 1024)).toFixed(2),
    gop,
    faststart,
    fps: Math.round(fps)
  });
}

rows.sort((a, b) => b.sizeBytes - a.sizeBytes);

console.log('| # | File Name | Category | Res | Dur | V-Rate | A-Rate | Codec | Size (MB) | GOP | Faststart |');
console.log('|---|-----------|----------|-----|-----|--------|--------|-------|-----------|-----|-----------|');
rows.forEach((r, idx) => {
  console.log(`| ${idx + 1} | ${r.fileName} | ${r.category} | ${r.resolution} | ${r.duration} | ${r.vBitrate} | ${r.aBitrate} | ${r.codec} | ${r.sizeMB} | ${r.gop} | ${r.faststart} |`);
});

const totalBytes = rows.reduce((acc, r) => acc + r.sizeBytes, 0);
const totalMB = totalBytes / (1024 * 1024);
const avgMB = totalMB / rows.length;
console.log(`\nTOTAL COUNT: ${rows.length}`);
console.log(`TOTAL VIDEO SIZE: ${totalMB.toFixed(2)} MB`);
console.log(`AVERAGE VIDEO SIZE: ${avgMB.toFixed(2)} MB`);

// Also calculate total size of public/assets
function getTotalSize(dir) {
  let t = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) t += getTotalSize(p);
    else t += fs.statSync(p).size;
  }
  return t;
}
console.log(`TOTAL /public/assets SIZE: ${(getTotalSize(assetsDir) / (1024 * 1024)).toFixed(2)} MB`);

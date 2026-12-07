import fs from 'fs';
import path from 'path';

const ROOT = process.cwd();
const PROJECTS_PATH = path.join(ROOT, 'src', 'data', 'projects.ts');
const MANIFEST_PATH = path.join(ROOT, 'tools', 'encoded-manifest.json');
const removeOldVideoField = process.argv.includes('--remove-fallback');

const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
const map = new Map(manifest.map(m => [m.id, m]));

let content = fs.readFileSync(PROJECTS_PATH, 'utf8');

// Ensure interface includes new optional fields and optional videoPath
content = content.replace(
  /export interface Project \{[\s\S]*?\}/,
  `export interface Project {
  id: string;
  title: string;
  category: string;
  folder: string;
  folderSlug: string;
  aspect: "9:16" | "16:9";
  orientation: string;
  videoPath?: string;
  posterPath: string;
  previewSrc?: string;
  sdSrc?: string;
  hdSrc?: string;
  posterSm?: string;
  posterLg?: string;
  blurDataURL?: string;
  duration: string;
  durationSec: number;
  resolution: string;
  sizeFormatted: string;
  driveFileId: string;
  driveFileName: string;
  tags: string[];
  source?: "manual-local" | "drive";
  dateAdded?: string;
}`
);

const match = content.match(/export const PROJECTS: Project\[\] = (\[[\s\S]*?\]);/);
if (!match) throw new Error('Could not find PROJECTS array');
const projects = JSON.parse(match[1]);

const updated = projects.map((p) => {
  const m = map.get(p.id);
  if (!m) throw new Error(`No encoded manifest entry for ${p.id}`);
  const copy = {
    ...p,
    posterPath: m.posterLg,
    previewSrc: m.previewSrc,
    sdSrc: m.sdSrc,
    hdSrc: m.hdSrc,
    posterSm: m.posterSm,
    posterLg: m.posterLg,
    blurDataURL: m.blurDataURL,
  };
  if (removeOldVideoField) {
    delete copy.videoPath;
  }
  return copy;
});

const newContent = content.replace(
  /export const PROJECTS: Project\[\] = \[[\s\S]*?\];/,
  `export const PROJECTS: Project[] = ${JSON.stringify(updated, null, 2)};`
);

fs.writeFileSync(PROJECTS_PATH, newContent, 'utf8');
console.log(`Updated ${updated.length} projects in src/data/projects.ts (removeOldVideoField=${removeOldVideoField})`);

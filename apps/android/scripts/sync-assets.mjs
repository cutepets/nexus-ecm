import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const androidAppRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(androidAppRoot, '../..');
const webModelsDir = path.join(repoRoot, 'apps', 'web', 'public', 'models', 'v1');
const targetModelsDir = path.join(
  androidAppRoot,
  'android',
  'app',
  'src',
  'main',
  'assets',
  'models',
  'v1',
);
const targetAssetsDir = path.join(androidAppRoot, 'android', 'app', 'src', 'main', 'assets');

// Only bundle the lightweight client-side framing & liveness models (~900 KB total).
// 512-d ArcFace recognition runs on the API server, so face_recognition_model.bin (6.4 MB) is omitted.
const CLIENT_MODEL_FILES = [
  'tiny_face_detector_model-weights_manifest.json',
  'tiny_face_detector_model.bin',
  'face_landmark_68_model-weights_manifest.json',
  'face_landmark_68_model.bin',
  'face_expression_model-weights_manifest.json',
  'face_expression_model.bin',
];

mkdirSync(targetModelsDir, { recursive: true });
mkdirSync(targetAssetsDir, { recursive: true });

let totalBytes = 0;
for (const fileName of CLIENT_MODEL_FILES) {
  const src = path.join(webModelsDir, fileName);
  if (!existsSync(src)) {
    throw new Error(`Missing required face model file: ${src}`);
  }
  const dest = path.join(targetModelsDir, fileName);
  copyFileSync(src, dest);
  totalBytes += statSync(dest).size;
}

const offlineSrc = path.join(androidAppRoot, 'www-fallback', 'offline.html');
const offlineDest = path.join(targetAssetsDir, 'offline.html');
if (existsSync(offlineSrc)) {
  copyFileSync(offlineSrc, offlineDest);
}

console.log(
  `Synced ${CLIENT_MODEL_FILES.length} face model files (${Math.round(totalBytes / 1024)} KB) + offline.html into Android assets.`,
);

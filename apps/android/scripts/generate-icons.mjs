import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const sharp = require('sharp');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const androidRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(androidRoot, '..', '..');
const resDir = path.join(androidRoot, 'android', 'app', 'src', 'main', 'res');
const assetsDir = path.join(androidRoot, 'assets');
const webIconsDir = path.join(repoRoot, 'apps', 'web', 'public', 'icons');

/**
 * Brand artwork matching Cutepets HR / Nexus ECM (#1D1D1F dark charcoal,
 * crisp white geometric N, and signature #A78BFA violet dot).
 */
function buildFullBleedIconSvg(size = 512) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="10%" y1="5%" x2="92%" y2="96%">
      <stop offset="0%" stop-color="#28282D"/>
      <stop offset="52%" stop-color="#1D1D1F"/>
      <stop offset="100%" stop-color="#121215"/>
    </linearGradient>
    <radialGradient id="glow" cx="76%" cy="22%" r="54%">
      <stop offset="0%" stop-color="#A78BFA" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#A78BFA" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="512" height="512" fill="url(#bg)"/>
  <rect width="512" height="512" fill="url(#glow)"/>
  <rect x="64" y="64" width="384" height="384" rx="88" fill="#FFFFFF" fill-opacity="0.075" stroke="#FFFFFF" stroke-opacity="0.12" stroke-width="4"/>
  <path fill="#FFFFFF" d="M150 364V152h49l105 137V152h49v212h-49L199 227v137h-49z"/>
  <circle cx="358" cy="148" r="28" fill="#A78BFA"/>
</svg>`;
}

function buildRoundedSquareIconSvg(size = 512) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="10%" y1="5%" x2="92%" y2="96%">
      <stop offset="0%" stop-color="#28282D"/>
      <stop offset="52%" stop-color="#1D1D1F"/>
      <stop offset="100%" stop-color="#121215"/>
    </linearGradient>
    <radialGradient id="glow" cx="76%" cy="22%" r="54%">
      <stop offset="0%" stop-color="#A78BFA" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#A78BFA" stop-opacity="0"/>
    </radialGradient>
    <clipPath id="squircle">
      <rect x="20" y="20" width="472" height="472" rx="108"/>
    </clipPath>
  </defs>
  <g clip-path="url(#squircle)">
    <rect x="20" y="20" width="472" height="472" fill="url(#bg)"/>
    <rect x="20" y="20" width="472" height="472" fill="url(#glow)"/>
    <rect x="76" y="76" width="360" height="360" rx="82" fill="#FFFFFF" fill-opacity="0.075" stroke="#FFFFFF" stroke-opacity="0.12" stroke-width="4"/>
    <path fill="#FFFFFF" d="M156 358V158h47l99 130V158h47v200h-47L203 228v130h-47z"/>
    <circle cx="354" cy="154" r="26" fill="#A78BFA"/>
  </g>
</svg>`;
}

function buildRoundIconSvg(size = 512) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="10%" y1="5%" x2="92%" y2="96%">
      <stop offset="0%" stop-color="#28282D"/>
      <stop offset="52%" stop-color="#1D1D1F"/>
      <stop offset="100%" stop-color="#121215"/>
    </linearGradient>
    <radialGradient id="glow" cx="76%" cy="22%" r="54%">
      <stop offset="0%" stop-color="#A78BFA" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#A78BFA" stop-opacity="0"/>
    </radialGradient>
    <clipPath id="circle">
      <circle cx="256" cy="256" r="236"/>
    </clipPath>
  </defs>
  <g clip-path="url(#circle)">
    <rect x="20" y="20" width="472" height="472" fill="url(#bg)"/>
    <rect x="20" y="20" width="472" height="472" fill="url(#glow)"/>
    <circle cx="256" cy="256" r="190" fill="#FFFFFF" fill-opacity="0.065" stroke="#FFFFFF" stroke-opacity="0.11" stroke-width="4"/>
    <path fill="#FFFFFF" d="M162 352V164h44l94 122V164h44v188h-44L206 230v122h-44z"/>
    <circle cx="348" cy="160" r="24" fill="#A78BFA"/>
  </g>
</svg>`;
}

function buildAdaptiveForegroundSvg(size = 432) {
  // 108dp viewport scaled to `size`; artwork stays comfortably within 66dp safe circle.
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 108 108">
  <rect x="24" y="24" width="60" height="60" rx="14" fill="#FFFFFF" fill-opacity="0.08"/>
  <path fill="#FFFFFF" d="M35.5 72.5V37.5h8.5l18 23.3V37.5h8.5v35H62L44 49.2v23.3h-8.5z"/>
  <circle cx="71.5" cy="37" r="4.8" fill="#A78BFA"/>
</svg>`;
}

function buildSplashSvg(width, height) {
  const minDim = Math.min(width, height);
  const badgeSize = Math.round(minDim * 0.28);
  const bx = Math.round((width - badgeSize) / 2);
  const by = Math.round((height - badgeSize) / 2);
  const scale = badgeSize / 512;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="sbg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#222226"/>
      <stop offset="55%" stop-color="#1D1D1F"/>
      <stop offset="100%" stop-color="#111113"/>
    </linearGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#sbg)"/>
  <g transform="translate(${bx}, ${by}) scale(${scale})">
    <rect x="20" y="20" width="472" height="472" rx="112" fill="#FFFFFF" fill-opacity="0.08" stroke="#FFFFFF" stroke-opacity="0.14" stroke-width="6"/>
    <path fill="#FFFFFF" d="M150 364V152h49l105 137V152h49v212h-49L199 227v137h-49z"/>
    <circle cx="358" cy="148" r="28" fill="#A78BFA"/>
  </g>
</svg>`;
}

const MIPMAP_DENSITIES = [
  { folder: 'mipmap-mdpi', launcher: 48, foreground: 108 },
  { folder: 'mipmap-hdpi', launcher: 72, foreground: 162 },
  { folder: 'mipmap-xhdpi', launcher: 96, foreground: 216 },
  { folder: 'mipmap-xxhdpi', launcher: 144, foreground: 324 },
  { folder: 'mipmap-xxxhdpi', launcher: 192, foreground: 432 },
];

const SPLASH_SPECS = [
  { folder: 'drawable', width: 480, height: 320 },
  { folder: 'drawable-port-mdpi', width: 320, height: 480 },
  { folder: 'drawable-port-hdpi', width: 480, height: 800 },
  { folder: 'drawable-port-xhdpi', width: 720, height: 1280 },
  { folder: 'drawable-port-xxhdpi', width: 960, height: 1600 },
  { folder: 'drawable-port-xxxhdpi', width: 1280, height: 1920 },
  { folder: 'drawable-land-mdpi', width: 480, height: 320 },
  { folder: 'drawable-land-hdpi', width: 800, height: 480 },
  { folder: 'drawable-land-xhdpi', width: 1280, height: 720 },
  { folder: 'drawable-land-xxhdpi', width: 1600, height: 960 },
  { folder: 'drawable-land-xxxhdpi', width: 1920, height: 1280 },
];

async function renderSvgToPng(svg, width, height, destPath, { flatten = false } = {}) {
  mkdirSync(path.dirname(destPath), { recursive: true });
  let pipeline = sharp(Buffer.from(svg), { density: 384 }).resize(width, height);
  if (flatten) {
    pipeline = pipeline.flatten({ background: '#1D1D1F' });
  }
  await pipeline.png({ compressionLevel: 9 }).toFile(destPath);
}

async function main() {
  const fullBleedSvg = buildFullBleedIconSvg(512);
  const roundedSvg = buildRoundedSquareIconSvg(512);
  const roundSvg = buildRoundIconSvg(512);
  const foregroundSvg = buildAdaptiveForegroundSvg(432);

  for (const spec of MIPMAP_DENSITIES) {
    const dir = path.join(resDir, spec.folder);
    await renderSvgToPng(
      roundedSvg,
      spec.launcher,
      spec.launcher,
      path.join(dir, 'ic_launcher.png'),
    );
    await renderSvgToPng(
      roundSvg,
      spec.launcher,
      spec.launcher,
      path.join(dir, 'ic_launcher_round.png'),
    );
    await renderSvgToPng(
      foregroundSvg,
      spec.foreground,
      spec.foreground,
      path.join(dir, 'ic_launcher_foreground.png'),
    );
  }

  // Play Store 512x512 icon (opaque PNG, no alpha channel as required by Google Play Console)
  await renderSvgToPng(fullBleedSvg, 512, 512, path.join(assetsDir, 'play-store-icon-512.png'), {
    flatten: true,
  });

  // Web /tai-ung-dung Android app icon preview (512x512)
  await renderSvgToPng(fullBleedSvg, 512, 512, path.join(webIconsDir, 'android-app-icon-512.png'), {
    flatten: true,
  });

  // Branded splash screens replacing default Capacitor blue icon
  for (const splash of SPLASH_SPECS) {
    const svg = buildSplashSvg(splash.width, splash.height);
    await renderSvgToPng(
      svg,
      splash.width,
      splash.height,
      path.join(resDir, splash.folder, 'splash.png'),
      {
        flatten: true,
      },
    );
  }

  console.log(
    'Generated Android mipmap icons, Play Store 512px icon, web icon, and splash assets.',
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

import sharp from 'sharp';
import {
  extractStorageKey,
  isBrandImageKey,
  optimizeBrandImage,
} from './brand-image-optimizer.util';

async function createNoisyPng(width: number, height: number, channels: 3 | 4 = 4): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * channels);
  for (let i = 0; i < raw.length; i += 1) {
    raw[i] = (i * 37 + (i >> 3) * 17) & 0xff;
  }
  return sharp(raw, { raw: { width, height, channels } }).png({ compressionLevel: 0 }).toBuffer();
}

async function createNoisyJpeg(width: number, height: number): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 3);
  for (let i = 0; i < raw.length; i += 1) {
    raw[i] = (i * 29 + (i >> 4) * 53) & 0xff;
  }
  return sharp(raw, { raw: { width, height, channels: 3 } })
    .jpeg({ quality: 95 })
    .toBuffer();
}

describe('brand-image-optimizer.util', () => {
  it('identifies company/brand/* and avatars/* keys only', () => {
    expect(isBrandImageKey('company/brand/logo.png')).toBe(true);
    expect(isBrandImageKey('avatars/u1/photo.jpg')).toBe(true);
    expect(isBrandImageKey('company/share/og.jpg')).toBe(false);
    expect(isBrandImageKey('attendance/e1/in/a.jpg')).toBe(false);
    expect(isBrandImageKey('documents/contract.pdf')).toBe(false);
  });

  it('extracts storage keys from raw keys, leading slashes, and signed download URLs', () => {
    expect(extractStorageKey('company/brand/logo.png')).toBe('company/brand/logo.png');
    expect(extractStorageKey('/avatars/u1/a.jpg')).toBe('avatars/u1/a.jpg');
    expect(
      extractStorageKey(
        'https://hr.petshophanoi.com/api/v1/storage/download?key=avatars%2Fu1%2Fa.jpg&expires=123&signature=abc',
      ),
    ).toBe('avatars/u1/a.jpg');
    expect(extractStorageKey('/api/v1/storage/download?key=company/brand/logo.jpg')).toBe(
      'company/brand/logo.jpg',
    );
    expect(extractStorageKey('https://cdn.external.test/logo.png')).toBeNull();
    expect(extractStorageKey('data:image/png;base64,abc')).toBeNull();
    expect(extractStorageKey(null)).toBeNull();
  });

  it('resizes company/brand PNG with transparency to <= 512x512 WebP preserving alpha', async () => {
    const png = await createNoisyPng(800, 600, 4);
    const result = await optimizeBrandImage('company/brand/logo.png', png, 'image/png');

    expect(result.optimized).toBe(true);
    expect(result.contentType).toBe('image/webp');
    expect(result.optimizedBytes).toBeLessThan(result.originalBytes);

    const meta = await sharp(result.buffer).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.width).toBeLessThanOrEqual(512);
    expect(meta.height).toBeLessThanOrEqual(512);
    expect(meta.hasAlpha).toBe(true);
  });

  it('resizes avatars/* to <= 320x320 WebP and respects withoutEnlargement', async () => {
    const largeJpeg = await createNoisyJpeg(900, 1200);
    const largeResult = await optimizeBrandImage('avatars/u1/avatar.jpg', largeJpeg, 'image/jpeg');

    expect(largeResult.optimized).toBe(true);
    expect(largeResult.contentType).toBe('image/webp');
    const largeMeta = await sharp(largeResult.buffer).metadata();
    expect(largeMeta.format).toBe('webp');
    expect(largeMeta.width).toBeLessThanOrEqual(320);
    expect(largeMeta.height).toBeLessThanOrEqual(320);

    const smallPng = await createNoisyPng(120, 100, 3);
    const smallResult = await optimizeBrandImage('avatars/u1/small.png', smallPng, 'image/png');
    expect(smallResult.optimized).toBe(true);
    const smallMeta = await sharp(smallResult.buffer).metadata();
    expect(smallMeta.width).toBe(120);
    expect(smallMeta.height).toBe(100);
  });

  it('preserves higher resolution (<= 1024x1024) for portrait avatar keys', async () => {
    const portraitJpeg = await createNoisyJpeg(1400, 1800);
    const result = await optimizeBrandImage(
      'avatars/u1/portrait-original.jpg',
      portraitJpeg,
      'image/jpeg',
    );

    expect(result.optimized).toBe(true);
    expect(result.contentType).toBe('image/webp');
    const meta = await sharp(result.buffer).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.height).toBe(1024);
    expect(meta.width).toBeGreaterThan(320);
    expect(meta.width).toBeLessThanOrEqual(1024);
  });

  it('skips SVG by contentType or XML/SVG payload', async () => {
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><circle cx="50" cy="50" r="40"/></svg>',
      'utf8',
    );
    const byType = await optimizeBrandImage('company/brand/logo.svg', svg, 'image/svg+xml');
    expect(byType.optimized).toBe(false);
    expect(byType.reason).toBe('svg');
    expect(byType.buffer).toBe(svg);

    const byContent = await optimizeBrandImage('company/brand/logo.jpg', svg, 'image/jpeg');
    expect(byContent.optimized).toBe(false);
    expect(byContent.reason).toBe('svg');
    expect(byContent.buffer).toBe(svg);
    expect(byContent.contentType).toBe('image/jpeg');
  });

  it('skips animated GIFs (pages > 1)', async () => {
    const frame1 = await sharp({
      create: { width: 16, height: 16, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } },
    })
      .raw()
      .toBuffer();
    const frame2 = await sharp({
      create: { width: 16, height: 16, channels: 4, background: { r: 0, g: 0, b: 255, alpha: 1 } },
    })
      .raw()
      .toBuffer();
    const animatedGif = await sharp(Buffer.concat([frame1, frame2]), {
      raw: { width: 16, height: 32, channels: 4, pageHeight: 16 },
    })
      .gif({ delay: [100, 100] })
      .toBuffer();
    const meta = await sharp(animatedGif).metadata();
    expect(meta.pages).toBe(2);

    const result = await optimizeBrandImage('avatars/u1/anim.gif', animatedGif, 'image/gif');
    expect(result.optimized).toBe(false);
    expect(result.reason).toBe('animated');
    expect(result.buffer).toBe(animatedGif);
    expect(result.contentType).toBe('image/gif');
  });

  it('skips non-image payloads and non-brand keys safely', async () => {
    const text = Buffer.from('plain text payload that is not an image', 'utf8');
    const nonImage = await optimizeBrandImage('avatars/u1/file.bin', text, 'text/plain');
    expect(nonImage.optimized).toBe(false);
    expect(nonImage.reason).toBe('non-image');
    expect(nonImage.buffer).toBe(text);

    const jpeg = await createNoisyJpeg(500, 500);
    const nonBrand = await optimizeBrandImage('attendance/e1/in/photo.jpg', jpeg, 'image/jpeg');
    expect(nonBrand.optimized).toBe(false);
    expect(nonBrand.reason).toBe('not-brand-key');
    expect(nonBrand.buffer).toBe(jpeg);
  });

  it('keeps original buffer and contentType when WebP is not smaller or sharp fails', async () => {
    // Tiny already-compressed WebP re-encoded at higher quality won't shrink.
    const tinyWebp = await sharp({
      create: { width: 8, height: 8, channels: 3, background: { r: 10, g: 20, b: 30 } },
    })
      .webp({ quality: 20 })
      .toBuffer();

    const notSmaller = await optimizeBrandImage('company/brand/tiny.webp', tinyWebp, 'image/webp');
    expect(notSmaller.optimized).toBe(false);
    expect(notSmaller.reason).toBe('not-smaller');
    expect(notSmaller.buffer).toBe(tinyWebp);
    expect(notSmaller.contentType).toBe('image/webp');

    // Corrupt PNG header triggers sharp error -> safe fallback without throwing.
    const corruptPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    const errored = await optimizeBrandImage('company/brand/corrupt.png', corruptPng, 'image/png');
    expect(errored.optimized).toBe(false);
    expect(['sharp-error', 'non-image']).toContain(errored.reason);
    expect(errored.buffer).toBe(corruptPng);
    expect(errored.contentType).toBe('image/png');
  });
});

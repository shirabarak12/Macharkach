// Generates PWA icons and an optimized logo from the approved logo asset.
// Usage: node scripts/make-icons.mjs <path-to-original-logo.png>
// The icons use only the coloured shapes from the logo (architecture.md §21).
import sharp from 'sharp';

const src = process.argv[2];
if (!src) {
  console.error('Usage: node scripts/make-icons.mjs <original-logo.png>');
  process.exit(1);
}
const CREAM = { r: 250, g: 247, b: 239, alpha: 1 };
// Square region of the 1254px original that holds the shapes only.
const shapes = { left: 405, top: 205, width: 450, height: 420 };

const shapesBuf = await sharp(src).extract(shapes).png().toBuffer();

async function icon(size, padRatio, out) {
  const inner = Math.round(size * (1 - padRatio * 2));
  const img = await sharp(shapesBuf)
    .resize(inner, inner, { fit: 'contain', background: CREAM })
    .png()
    .toBuffer();
  await sharp({ create: { width: size, height: size, channels: 4, background: CREAM } })
    .composite([{ input: img, gravity: 'center' }])
    .png({ compressionLevel: 9 })
    .toFile(out);
}

await icon(192, 0.08, 'public/icons/icon-192.png');
await icon(512, 0.08, 'public/icons/icon-512.png');
await icon(512, 0.2, 'public/icons/icon-maskable-512.png');
await icon(180, 0.1, 'public/icons/apple-touch-icon.png');
await icon(48, 0.04, 'public/favicon.png');
// Full logo, resized for the web (shown at up to 220px wide, 3x density).
await sharp(src).resize(660, 660).png({ compressionLevel: 9, palette: true, quality: 90 }).toFile('public/logo.png');
console.log('icons generated');

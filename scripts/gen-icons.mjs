// ================================================================
//  توليد أيقونات إشعارات البيجر (شاشة القفل):
//   - icon-192.png  : الشعار الملوّن على خلفية داكنة (Android/iOS)
//   - badge-96.png  : شعار أبيض صِرف على شفاف (شريط حالة Android)
//  الشكل مأخوذ من sana-logo.svg الحالي (ثلاثة أعمدة = حرف W مدمج).
//  التشغيل: node scripts/gen-icons.mjs
// ================================================================
import zlib from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'public', 'assets', 'notify');
mkdirSync(outDir, { recursive: true });

// --- رسم الشعار (SDF) على شبكة 402×300 كما في sana-logo.svg ---
function insideLogo(x, y) {
  // الإطار الخارجي مع زوايا دائرية r=20
  const inRounded = (x, y, x0, y0, x1, y1, r) => {
    if (x < x0 || x > x1 || y < y0 || y > y1) return false;
    const cx = Math.max(x0 + r, Math.min(x, x1 - r));
    const cy = Math.max(y0 + r, Math.min(y, y1 - r));
    if (x >= x0 + r && x <= x1 - r) return true;
    if (y >= y0 + r && y <= y1 - r) return true;
    const dx = x - cx, dy = y - cy;
    return dx * dx + dy * dy <= r * r;
  };
  if (!inRounded(x, y, 27, 28, 374, 273, 20)) return false;
  // فتحات بين الأعمدة الثلاثة (مستطيلات) — مرجعية sana-logo.svg
  const gaps = [
    [115, 47, 157, 189],
    [244, 47, 286, 189],
  ];
  for (const [gx0, gy0, gx1, gy1] of gaps) {
    // أسفل الفتحة نصف دائري r=21 مركزُه (منتصف الفتحة, 168)
    const midX = (gx0 + gx1) / 2;
    if (x >= gx0 && x <= gx1 && y >= gy0 && y <= 168) return false;
    if (y > 168 && y <= 189) {
      const dx = x - midX, dy = y - 168;
      if (dx * dx + dy * dy <= 21 * 21) return false;
    }
  }
  return true;
}

function renderPng(size, bg, fg, draw) {
  const W = size, H = size;
  const raw = Buffer.alloc(H * (1 + W * 4));
  for (let y = 0; y < H; y++) {
    const row = y * (1 + W * 4);
    raw[row] = 0;
    for (let x = 0; x < W; x++) {
      const lx = (x / W) * 402, ly = (y / H) * 300;
      const filled = insideLogo(lx, ly);
      const idx = row + 1 + x * 4;
      if (filled) {
        raw[idx] = fg[0]; raw[idx + 1] = fg[1]; raw[idx + 2] = fg[2]; raw[idx + 3] = 255;
      } else if (bg) {
        raw[idx] = bg[0]; raw[idx + 1] = bg[1]; raw[idx + 2] = bg[2]; raw[idx + 3] = 255;
      } else {
        raw[idx] = 0; raw[idx + 1] = 0; raw[idx + 2] = 0; raw[idx + 3] = 0;
      }
    }
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crcData = Buffer.concat([typeBuf, data]);
    let crc = 0xffffffff;
    for (const byte of crcData) {
      crc ^= byte;
      for (let k = 0; k < 8; k++) crc = (crc & 1) ? (0xedb88320 ^ (crc >>> 1)) : (crc >>> 1);
    }
    crc = (crc ^ 0xffffffff) >>> 0;
    const crcBuf = Buffer.alloc(4); crcBuf.writeUInt32BE(crc, 0);
    return Buffer.concat([len, crcData, crcBuf]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; ihdr[9] = 6; // RGBA 8-bit
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ألوان: خلفية داكنة #2f1b14 (نفس sana-logo.svg) وشعار سماوي #6aafcf
const DARK = [0x2f, 0x1b, 0x14];
const SKY = [0x6a, 0xaf, 0xcf];
const WHITE = [255, 255, 255];

const icon192 = renderPng(192, DARK, SKY);
const badge96 = renderPng(96, null, WHITE);

writeFileSync(join(outDir, 'icon-192.png'), icon192);
writeFileSync(join(outDir, 'badge-96.png'), badge96);
console.log('icon-192.png', icon192.length, 'bytes');
console.log('badge-96.png', badge96.length, 'bytes');

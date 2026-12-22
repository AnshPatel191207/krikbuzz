// Generates the PWA icons with zero dependencies (raw PNG via zlib).
// Run from frontend/: node scripts/gen-icons.mjs
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');
fs.mkdirSync(OUT, { recursive: true });

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (width * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

const BG_EDGE = [7, 17, 13];
const BG_CENTER = [24, 56, 44];
const MARIGOLD = [255, 182, 39];
const CREAM = [245, 239, 220];
const BALL_DARK = [126, 16, 32];
const BALL_LIGHT = [236, 66, 86];

/** Color at normalized point (x, y) in [0,1]. */
function shade(x, y, ballRadius) {
  // Background: deep pitch green with a floodlight glow.
  const dist = Math.hypot(x - 0.5, y - 0.54);
  let col = mix(BG_CENTER, BG_EDGE, clamp(dist * 1.3, 0, 1));

  // Floodlight ring behind the ball.
  const ringD = Math.abs(Math.hypot(x - 0.5, y - 0.5) - 0.37);
  const glow = clamp(1 - ringD / 0.045, 0, 1);
  col = mix(col, MARIGOLD, glow * 0.85);

  // Cricket ball.
  const dx = (x - 0.5) / ballRadius;
  const dy = (y - 0.5) / ballRadius;
  const rr = Math.hypot(dx, dy);
  if (rr <= 1) {
    if (rr > 0.97) {
      // soft edge
      col = mix(col, BALL_LIGHT, (1 - rr) / 0.03);
    } else {
      // shading: light from top-left
      const light = clamp(0.5 - 0.42 * (dx * 0.55 + dy * 0.8), 0, 1);
      let ball = mix(BALL_DARK, BALL_LIGHT, light);
      // highlight
      const hl = clamp(1 - Math.hypot(dx + 0.38, dy + 0.4) / 0.32, 0, 1);
      ball = mix(ball, [255, 176, 150], hl * 0.55);
      // seam: curved great-circle line
      const seamS = Math.sqrt((dx / 0.36) ** 2 + dy ** 2);
      const seamDist = Math.abs(seamS - 1);
      // stitch ticks
      const tick = (((dy + 1) * 7.5) % 1 + 1) % 1;
      if (seamDist < 0.055) ball = CREAM;
      else if (seamDist < 0.17 && tick < 0.38) ball = mix(ball, CREAM, 0.92);
      col = ball;
    }
  }
  return col;
}

function render(size, ballRadius) {
  const SS = 3;
  const rgba = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let sy = 0; sy < SS; sy += 1) {
        for (let sx = 0; sx < SS; sx += 1) {
          const px = (x + (sx + 0.5) / SS) / size;
          const py = (y + (sy + 0.5) / SS) / size;
          const c = shade(px, py, ballRadius);
          r += c[0];
          g += c[1];
          b += c[2];
        }
      }
      const n = SS * SS;
      const i = (y * size + x) * 4;
      rgba[i] = Math.round(r / n);
      rgba[i + 1] = Math.round(g / n);
      rgba[i + 2] = Math.round(b / n);
      rgba[i + 3] = 255;
    }
  }
  return encodePng(size, size, rgba);
}

const targets = [
  ['icon-512.png', 512, 0.27],
  ['icon-192.png', 192, 0.28],
  ['apple-touch-icon.png', 180, 0.28],
  ['favicon-32.png', 32, 0.3],
  ['icon-maskable-512.png', 512, 0.23],
];

for (const [name, size, radius] of targets) {
  const png = render(size, radius);
  fs.writeFileSync(path.join(OUT, name), png);
  console.log(`wrote icons/${name} (${size}x${size}, ${png.length} bytes)`);
}

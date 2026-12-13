import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ROOT = process.cwd();
const ASSETS_DIR = path.join(ROOT, 'assets');
const PUBLIC_DIR = path.join(ROOT, 'public');
const ICO_PATH = path.join(ASSETS_DIR, 'icon.ico');
const PNG_PATH = path.join(ASSETS_DIR, 'icon.png');
const PUBLIC_PNG_PATH = path.join(PUBLIC_DIR, 'icon.png');

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodeRgbaToPng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter none
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', idat),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function drawFallbackIconRgba(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const pad = size * 0.04;
  const radius = size * 0.2;
  const minC = pad;
  const maxC = size - pad;

  const setPixel = (x, y, r, g, b, a = 255) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const idx = (y * size + x) * 4;
    rgba[idx] = r;
    rgba[idx + 1] = g;
    rgba[idx + 2] = b;
    rgba[idx + 3] = a;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Rounded squircle bounds
      const cx = Math.max(minC + radius, Math.min(maxC - radius, x));
      const cy = Math.max(minC + radius, Math.min(maxC - radius, y));
      const dx = x - cx;
      const dy = y - cy;
      const inside =
        x >= minC &&
        x <= maxC &&
        y >= minC &&
        y <= maxC &&
        dx * dx + dy * dy <= radius * radius;

      if (!inside) {
        setPixel(x, y, 0, 0, 0, 0);
        continue;
      }

      // Deep navy-slate background (#0F172A)
      setPixel(x, y, 15, 23, 42, 255);

      const nx = x / size;
      const ny = y / size;

      // Subtle inner grid lines
      const inInnerBox = nx >= 0.24 && nx <= 0.76 && ny >= 0.24 && ny <= 0.76;
      if (inInnerBox) {
        const gx = Math.abs(((nx - 0.24) / 0.52) * 8 - Math.round(((nx - 0.24) / 0.52) * 8));
        const gy = Math.abs(((ny - 0.24) / 0.52) * 8 - Math.round(((ny - 0.24) / 0.52) * 8));
        if (gx < 0.08 || gy < 0.08) {
          setPixel(x, y, 30, 58, 95, 255);
        }
      }

      // Sky-blue frame border (#38BDF8)
      const stroke = 0.032;
      const onFrameX =
        (Math.abs(nx - 0.22) < stroke || Math.abs(nx - 0.78) < stroke) &&
        ny >= 0.20 &&
        ny <= 0.80;
      const onFrameY =
        (Math.abs(ny - 0.22) < stroke || Math.abs(ny - 0.78) < stroke) &&
        nx >= 0.20 &&
        nx <= 0.80;
      if (onFrameX || onFrameY) {
        setPixel(x, y, 56, 189, 248, 255);
      }

      // Crisp white crosshair (#F8FAFC)
      const onCrossV = Math.abs(nx - 0.5) < 0.015 && ny >= 0.16 && ny <= 0.84;
      const onCrossH = Math.abs(ny - 0.5) < 0.015 && nx >= 0.16 && nx <= 0.84;
      if (onCrossV || onCrossH) {
        setPixel(x, y, 248, 250, 252, 255);
      }
    }
  }

  return rgba;
}

function buildIcoFromPngBuffers(entries) {
  // entries: [{ size, pngBuffer }]
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type 1 = ICO
  header.writeUInt16LE(entries.length, 4);

  const dirEntries = [];
  let offset = 6 + entries.length * 16;

  for (const entry of entries) {
    const dir = Buffer.alloc(16);
    dir[0] = entry.size >= 256 ? 0 : entry.size;
    dir[1] = entry.size >= 256 ? 0 : entry.size;
    dir[2] = 0;
    dir[3] = 0;
    dir.writeUInt16LE(1, 4); // planes
    dir.writeUInt16LE(32, 6); // bpp
    dir.writeUInt32LE(entry.pngBuffer.length, 8);
    dir.writeUInt32LE(offset, 12);
    dirEntries.push(dir);
    offset += entry.pngBuffer.length;
  }

  return Buffer.concat([header, ...dirEntries, ...entries.map((e) => e.pngBuffer)]);
}

function ensureIcons() {
  fs.mkdirSync(ASSETS_DIR, { recursive: true });
  fs.mkdirSync(PUBLIC_DIR, { recursive: true });

  if (!fs.existsSync(PNG_PATH)) {
    const rgba256 = drawFallbackIconRgba(256);
    fs.writeFileSync(PNG_PATH, encodeRgbaToPng(256, 256, rgba256));
  }

  if (!fs.existsSync(PUBLIC_PNG_PATH)) {
    const rgba64 = drawFallbackIconRgba(64);
    fs.writeFileSync(PUBLIC_PNG_PATH, encodeRgbaToPng(64, 64, rgba64));
  }

  if (!fs.existsSync(ICO_PATH)) {
    const sizes = [256, 64, 48, 32, 16];
    const icoEntries = sizes.map((sz) => ({
      size: sz,
      pngBuffer: encodeRgbaToPng(sz, sz, drawFallbackIconRgba(sz)),
    }));
    fs.writeFileSync(ICO_PATH, buildIcoFromPngBuffers(icoEntries));
  }
}

ensureIcons();

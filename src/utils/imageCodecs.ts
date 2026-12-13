import JSZip from 'jszip';
import { decode as decodeAvif, encode as encodeAvif } from '@jsquash/avif';
import { decode as decodeWebp, encode as encodeWebp } from '@jsquash/webp';

export type ConverterOutputFormat = 'png' | 'jpeg' | 'webp' | 'avif' | 'bmp';
export type CropResizeOutputFormat = 'png' | 'jpeg' | 'webp';

export interface DecodedImage {
  id: string;
  name: string;
  fileSizeBytes: number;
  sourceFormat: string;
  width: number;
  height: number;
  thumbnailUrl: string;
  canvas: HTMLCanvasElement;
}

export interface EncodeOptions {
  quality: number; // 1 - 100
  lossless: boolean;
  flattenBgColor: string;
}

export function detectImageFormat(file: File): string {
  const name = file.name.toLowerCase();
  const ext = name.includes('.') ? name.split('.').pop() || '' : '';
  const type = file.type.toLowerCase();

  if (type === 'image/avif' || ext === 'avif') return 'AVIF';
  if (type === 'image/webp' || ext === 'webp') return 'WebP';
  if (type === 'image/png' || ext === 'png') return 'PNG';
  if (type === 'image/jpeg' || ext === 'jpg' || ext === 'jpeg') return 'JPEG';
  if (type === 'image/bmp' || type === 'image/x-ms-bmp' || ext === 'bmp') return 'BMP';
  if (type === 'image/gif' || ext === 'gif') return 'GIF';
  if (type === 'image/svg+xml' || ext === 'svg') return 'SVG';
  return ext ? ext.toUpperCase() : 'IMAGE';
}

export function isSupportedImageFile(file: File): boolean {
  if (file.type.startsWith('image/')) return true;
  const ext = file.name.toLowerCase().split('.').pop() || '';
  return ['png', 'jpg', 'jpeg', 'webp', 'avif', 'bmp', 'gif', 'svg'].includes(ext);
}

function createThumbnailUrl(sourceCanvas: HTMLCanvasElement): string {
  const maxThumb = 140;
  const scale = Math.min(1, maxThumb / Math.max(sourceCanvas.width, sourceCanvas.height));
  const w = Math.max(1, Math.round(sourceCanvas.width * scale));
  const h = Math.max(1, Math.round(sourceCanvas.height * scale));
  const thumb = document.createElement('canvas');
  thumb.width = w;
  thumb.height = h;
  const ctx = thumb.getContext('2d');
  if (ctx) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(sourceCanvas, 0, 0, w, h);
  }
  return thumb.toDataURL('image/png');
}

function decodeViaHtmlImage(file: File, isSvg: boolean): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        let w = img.naturalWidth;
        let h = img.naturalHeight;
        if (isSvg && (w < 64 || h < 64)) {
          const ratio = w > 0 && h > 0 ? w / h : 1;
          if (ratio >= 1) {
            w = 1024;
            h = Math.max(1, Math.round(1024 / ratio));
          } else {
            h = 1024;
            w = Math.max(1, Math.round(1024 * ratio));
          }
        }
        if (w <= 0 || h <= 0) {
          URL.revokeObjectURL(url);
          reject(new Error('Invalid image dimensions'));
          return;
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(url);
          reject(new Error('Canvas context unavailable'));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        resolve(canvas);
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`Unable to decode ${file.name} natively`));
    };
    img.src = url;
  });
}

function imageDataToCanvas(imageData: ImageData): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = imageData.width;
  canvas.height = imageData.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas context unavailable');
  ctx.putImageData(imageData, 0, 0);
  return canvas;
}

export async function decodeImageFile(file: File): Promise<DecodedImage> {
  const sourceFormat = detectImageFormat(file);
  const isSvg = sourceFormat === 'SVG';

  let canvas: HTMLCanvasElement;
  try {
    canvas = await decodeViaHtmlImage(file, isSvg);
  } catch (nativeErr) {
    const buffer = await file.arrayBuffer();
    if (sourceFormat === 'AVIF') {
      const imageData = await decodeAvif(buffer);
      if (!imageData) {
        throw new Error('AVIF decoder could not read this file.');
      }
      canvas = imageDataToCanvas(imageData);
    } else if (sourceFormat === 'WebP') {
      const imageData = await decodeWebp(buffer);
      if (!imageData) {
        throw new Error('WebP decoder could not read this file.');
      }
      canvas = imageDataToCanvas(imageData);
    } else {
      throw nativeErr;
    }
  }

  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: file.name,
    fileSizeBytes: file.size,
    sourceFormat,
    width: canvas.width,
    height: canvas.height,
    thumbnailUrl: createThumbnailUrl(canvas),
    canvas,
  };
}

function createFlattenedCanvas(source: HTMLCanvasElement, bgColor: string): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = source.width;
  out.height = source.height;
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('Canvas context unavailable');
  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(source, 0, 0);
  return out;
}

function canvasToNativeBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

function encodeCanvasToBmpBlob(canvas: HTMLCanvasElement, flattenBgColor: string): Blob {
  const flattened = createFlattenedCanvas(canvas, flattenBgColor);
  const ctx = flattened.getContext('2d');
  if (!ctx) throw new Error('Canvas context unavailable');

  const w = flattened.width;
  const h = flattened.height;
  const { data } = ctx.getImageData(0, 0, w, h);

  const rowStride = Math.floor((w * 3 + 3) / 4) * 4;
  const pixelArraySize = rowStride * h;
  const fileSize = 54 + pixelArraySize;

  const buffer = new ArrayBuffer(fileSize);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  // BITMAPFILEHEADER (14 bytes)
  view.setUint8(0, 0x42); // 'B'
  view.setUint8(1, 0x4d); // 'M'
  view.setUint32(2, fileSize, true);
  view.setUint16(6, 0, true);
  view.setUint16(8, 0, true);
  view.setUint32(10, 54, true);

  // BITMAPINFOHEADER (40 bytes)
  view.setUint32(14, 40, true);
  view.setInt32(18, w, true);
  view.setInt32(22, h, true); // positive = bottom-up
  view.setUint16(26, 1, true); // planes
  view.setUint16(28, 24, true); // 24-bit BGR
  view.setUint32(30, 0, true); // BI_RGB
  view.setUint32(34, pixelArraySize, true);
  view.setInt32(38, 2835, true);
  view.setInt32(42, 2835, true);
  view.setUint32(46, 0, true);
  view.setUint32(50, 0, true);

  for (let y = 0; y < h; y++) {
    const srcY = h - 1 - y;
    const rowOffset = 54 + y * rowStride;
    for (let x = 0; x < w; x++) {
      const srcIdx = (srcY * w + x) * 4;
      const dstIdx = rowOffset + x * 3;
      bytes[dstIdx] = data[srcIdx + 2]; // B
      bytes[dstIdx + 1] = data[srcIdx + 1]; // G
      bytes[dstIdx + 2] = data[srcIdx]; // R
    }
  }

  return new Blob([buffer], { type: 'image/bmp' });
}

export async function encodeCanvas(
  canvas: HTMLCanvasElement,
  format: ConverterOutputFormat,
  options: EncodeOptions
): Promise<Blob> {
  const clampedQuality = Math.max(1, Math.min(100, Math.round(options.quality)));

  if (format === 'png') {
    const blob = await canvasToNativeBlob(canvas, 'image/png');
    if (!blob) throw new Error('Failed to encode PNG');
    return blob;
  }

  if (format === 'jpeg') {
    const flattened = createFlattenedCanvas(canvas, options.flattenBgColor);
    const blob = await canvasToNativeBlob(flattened, 'image/jpeg', clampedQuality / 100);
    if (!blob) throw new Error('Failed to encode JPEG');
    return blob;
  }

  if (format === 'bmp') {
    return encodeCanvasToBmpBlob(canvas, options.flattenBgColor);
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas context unavailable');

  if (format === 'webp') {
    if (!options.lossless) {
      const nativeBlob = await canvasToNativeBlob(canvas, 'image/webp', clampedQuality / 100);
      if (nativeBlob && nativeBlob.type === 'image/webp') {
        return nativeBlob;
      }
    }
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const buffer = await encodeWebp(imageData, {
      quality: options.lossless ? 100 : clampedQuality,
      lossless: options.lossless ? 1 : 0,
    });
    return new Blob([buffer], { type: 'image/webp' });
  }

  // AVIF encoding: try native only for lossy when browser genuinely supports image/avif,
  // otherwise use WASM @jsquash/avif for reliable offline encoding.
  if (!options.lossless) {
    const nativeBlob = await canvasToNativeBlob(canvas, 'image/avif', clampedQuality / 100);
    if (nativeBlob && nativeBlob.type === 'image/avif') {
      return nativeBlob;
    }
  }
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const buffer = await encodeAvif(imageData, {
    quality: options.lossless ? 100 : clampedQuality,
    lossless: options.lossless,
    speed: 6,
  });
  return new Blob([buffer], { type: 'image/avif' });
}

export function getExtensionForFormat(format: ConverterOutputFormat): string {
  return format === 'jpeg' ? 'jpg' : format;
}

export function buildRenamedFilename(
  originalName: string,
  format: ConverterOutputFormat,
  prefix = '',
  suffix = ''
): string {
  const lastDot = originalName.lastIndexOf('.');
  const stem = lastDot > 0 ? originalName.slice(0, lastDot) : originalName;
  const ext = getExtensionForFormat(format);
  return `${prefix}${stem}${suffix}.${ext}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function downloadZipArchive(
  entries: { filename: string; blob: Blob }[],
  zipFilename: string
): Promise<void> {
  const zip = new JSZip();
  const usedNames = new Map<string, number>();

  for (const entry of entries) {
    let targetName = entry.filename;
    const count = usedNames.get(targetName) ?? 0;
    if (count > 0) {
      const dot = targetName.lastIndexOf('.');
      const stem = dot > 0 ? targetName.slice(0, dot) : targetName;
      const ext = dot > 0 ? targetName.slice(dot) : '';
      targetName = `${stem}_${count}${ext}`;
    }
    usedNames.set(entry.filename, count + 1);
    zip.file(targetName, entry.blob);
  }

  const archiveBlob = await zip.generateAsync({ type: 'blob' });
  downloadBlob(archiveBlob, zipFilename);
}

export type GridMultiple = 1 | 8 | 16 | 32 | 64 | 128;

export type PresetCategory =
  | 'Flux / SDXL'
  | 'SD 1.5'
  | 'Video Gen'
  | 'Display & Social';

export interface ResolutionPreset {
  id: string;
  label: string;
  category: PresetCategory;
  width: number;
  height: number;
  note: string;
}

export const GRID_MULTIPLES: GridMultiple[] = [1, 8, 16, 32, 64, 128];

export const RESOLUTION_PRESETS: ResolutionPreset[] = [
  // Flux / SDXL (~1.0 MP optimal training buckets)
  { id: 'sdxl-1-1', label: 'Square 1:1', category: 'Flux / SDXL', width: 1024, height: 1024, note: '1.05 MP base' },
  { id: 'sdxl-9-7', label: 'Photo 9:7', category: 'Flux / SDXL', width: 1152, height: 896, note: 'Landscape' },
  { id: 'sdxl-7-9', label: 'Portrait 7:9', category: 'Flux / SDXL', width: 896, height: 1152, note: 'Portrait' },
  { id: 'sdxl-3-2', label: 'Classic 3:2', category: 'Flux / SDXL', width: 1216, height: 832, note: '35mm DSLR' },
  { id: 'sdxl-2-3', label: 'Vertical 2:3', category: 'Flux / SDXL', width: 832, height: 1216, note: 'Poster' },
  { id: 'sdxl-16-9', label: 'Widescreen 16:9', category: 'Flux / SDXL', width: 1344, height: 768, note: 'Cinematic' },
  { id: 'sdxl-9-16', label: 'Vertical 9:16', category: 'Flux / SDXL', width: 768, height: 1344, note: 'Story / Reel' },
  { id: 'sdxl-21-9', label: 'Ultrawide 21:9', category: 'Flux / SDXL', width: 1536, height: 640, note: 'Anamorphic' },

  // SD 1.5 (~0.26 MP)
  { id: 'sd15-1-1', label: 'Square 1:1', category: 'SD 1.5', width: 512, height: 512, note: '0.26 MP base' },
  { id: 'sd15-3-2', label: 'Landscape 3:2', category: 'SD 1.5', width: 768, height: 512, note: 'High-res base' },
  { id: 'sd15-2-3', label: 'Portrait 2:3', category: 'SD 1.5', width: 512, height: 768, note: 'Character' },
  { id: 'sd15-16-9', label: 'Wide 16:9', category: 'SD 1.5', width: 912, height: 512, note: '16:9 aligned' },

  // Video Gen (Wan / Hunyuan / Kling buckets)
  { id: 'vid-480p-land', label: '480p Wide', category: 'Video Gen', width: 832, height: 480, note: '16:9 ÷16' },
  { id: 'vid-480p-port', label: '480p Tall', category: 'Video Gen', width: 480, height: 832, note: '9:16 ÷16' },
  { id: 'vid-720p-land', label: '720p HD', category: 'Video Gen', width: 1280, height: 720, note: '16:9 ÷16' },
  { id: 'vid-720p-port', label: '720p Tall', category: 'Video Gen', width: 720, height: 1280, note: '9:16 ÷16' },

  // Display & Social
  { id: 'disp-fhd', label: 'Full HD 1080p', category: 'Display & Social', width: 1920, height: 1080, note: '16:9 ÷8' },
  { id: 'disp-qhd', label: 'QHD 1440p', category: 'Display & Social', width: 2560, height: 1440, note: '16:9 ÷16' },
  { id: 'disp-4k', label: '4K UHD', category: 'Display & Social', width: 3840, height: 2160, note: '8.29 MP' },
  { id: 'disp-ig', label: 'Social 4:5', category: 'Display & Social', width: 1080, height: 1350, note: 'Feed portrait' },
];

export const COMMON_ASPECT_RATIOS: { label: string; w: number; h: number }[] = [
  { label: '1:1', w: 1, h: 1 },
  { label: '4:3', w: 4, h: 3 },
  { label: '3:2', w: 3, h: 2 },
  { label: '16:10', w: 16, h: 10 },
  { label: '16:9', w: 16, h: 9 },
  { label: '21:9', w: 21, h: 9 },
  { label: '4:5', w: 4, h: 5 },
  { label: '3:4', w: 3, h: 4 },
  { label: '2:3', w: 2, h: 3 },
  { label: '9:16', w: 9, h: 16 },
];

export function gcd(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

export function clampDimension(value: number, min = 64, max = 8192): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.round(value)));
}

export function snapToMultiple(value: number, step: GridMultiple, min = 64, max = 8192): number {
  const clamped = clampDimension(value, min, max);
  if (step <= 1) return clamped;
  const snapped = Math.round(clamped / step) * step;
  return Math.max(step, Math.min(max, snapped));
}

export function getExactRatio(width: number, height: number): { w: number; h: number; decimal: number } {
  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));
  const divisor = gcd(safeW, safeH);
  return {
    w: safeW / divisor,
    h: safeH / divisor,
    decimal: safeW / safeH,
  };
}

export function getNearestStandardRatio(width: number, height: number): { label: string; deltaPct: number } {
  const actual = width / Math.max(1, height);
  let best = COMMON_ASPECT_RATIOS[0];
  let bestDelta = Infinity;

  for (const r of COMMON_ASPECT_RATIOS) {
    const target = r.w / r.h;
    const delta = Math.abs(actual - target) / target;
    if (delta < bestDelta) {
      bestDelta = delta;
      best = r;
    }
  }

  return {
    label: best.label,
    deltaPct: bestDelta * 100,
  };
}

export function getMaxAlignmentMultiple(width: number, height: number): number {
  const multiples = [128, 64, 32, 16, 8, 4, 2, 1];
  for (const m of multiples) {
    if (width % m === 0 && height % m === 0) {
      return m;
    }
  }
  return 1;
}

export function solveDimensionsForMegapixels(
  aspectRatio: number,
  targetMegapixels: number,
  step: GridMultiple,
  min = 64,
  max = 8192
): { width: number; height: number } {
  const safeRatio = Math.max(0.1, Math.min(10, aspectRatio));
  const targetPixels = Math.max(64 * 64, targetMegapixels * 1_000_000);
  const idealH = Math.sqrt(targetPixels / safeRatio);
  const idealW = idealH * safeRatio;

  if (step <= 1) {
    return {
      width: clampDimension(idealW, min, max),
      height: clampDimension(idealH, min, max),
    };
  }

  const baseW = snapToMultiple(idealW, step, min, max);
  const baseH = snapToMultiple(idealH, step, min, max);

  let bestW = baseW;
  let bestH = baseH;
  let bestScore = Infinity;

  for (const dw of [-step, 0, step]) {
    for (const dh of [-step, 0, step]) {
      const candW = Math.max(step, Math.min(max, baseW + dw));
      const candH = Math.max(step, Math.min(max, baseH + dh));
      const candRatio = candW / candH;
      const ratioError = Math.abs(candRatio - safeRatio) / safeRatio;
      const mpError = Math.abs(candW * candH - targetPixels) / targetPixels;
      // Prioritize preserving aspect ratio while staying near target pixel budget
      const score = ratioError * 3.0 + mpError;
      if (score < bestScore) {
        bestScore = score;
        bestW = candW;
        bestH = candH;
      }
    }
  }

  return { width: bestW, height: bestH };
}

export function estimateBufferMb(width: number, height: number): { rgba8Mb: number; fp16LatentMb: number } {
  const pixels = width * height;
  const rgba8Mb = (pixels * 4) / (1024 * 1024);
  // 4-channel or 16-channel FP16 latent tensor + workspace overhead estimate
  const latentTokens = (width / 8) * (height / 8);
  const fp16LatentMb = (latentTokens * 16 * 2) / (1024 * 1024);
  return { rgba8Mb, fp16LatentMb };
}

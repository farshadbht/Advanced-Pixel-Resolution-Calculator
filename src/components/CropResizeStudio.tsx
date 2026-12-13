import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Crop,
  Download,
  ImagePlus,
  Link2,
  Loader2,
  Maximize2,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import {
  GridMultiple,
  getExactRatio,
  solveDimensionsForMegapixels,
} from '../utils/resolutionMath';
import {
  CropResizeOutputFormat,
  DecodedImage,
  buildRenamedFilename,
  decodeImageFile,
  downloadBlob,
  downloadZipArchive,
  encodeCanvas,
  formatBytes,
  isSupportedImageFile,
} from '../utils/imageCodecs';

interface CropResizeStudioProps {
  calculatorWidth: number;
  calculatorHeight: number;
  calculatorStep: GridMultiple;
}

type InputMode = 'single' | 'batch';
type FitMode = 'crop' | 'pad';
type PadFillMode = 'solid' | 'transparent' | 'blur';
type AnchorPosition =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'middle-left'
  | 'center'
  | 'middle-right'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right';

interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

type DragAction =
  | { type: 'move'; startX: number; startY: number; initRect: CropRect }
  | { type: 'resize'; corner: 'nw' | 'ne' | 'sw' | 'se'; startX: number; startY: number; initRect: CropRect };

const ASPECT_PRESETS: { label: string; w: number; h: number }[] = [
  { label: '1:1', w: 1, h: 1 },
  { label: '16:9', w: 16, h: 9 },
  { label: '9:16', w: 9, h: 16 },
  { label: '4:3', w: 4, h: 3 },
  { label: '3:4', w: 3, h: 4 },
  { label: '3:2', w: 3, h: 2 },
  { label: '2:3', w: 2, h: 3 },
  { label: '21:9', w: 21, h: 9 },
];

const ALIGN_STEPS: GridMultiple[] = [8, 16, 32, 64, 128];

const ANCHOR_CELLS: { id: AnchorPosition; label: string; ax: number; ay: number }[] = [
  { id: 'top-left', label: 'TL', ax: 0, ay: 0 },
  { id: 'top-center', label: 'T', ax: 0.5, ay: 0 },
  { id: 'top-right', label: 'TR', ax: 1, ay: 0 },
  { id: 'middle-left', label: 'L', ax: 0, ay: 0.5 },
  { id: 'center', label: 'C', ax: 0.5, ay: 0.5 },
  { id: 'middle-right', label: 'R', ax: 1, ay: 0.5 },
  { id: 'bottom-left', label: 'BL', ax: 0, ay: 1 },
  { id: 'bottom-center', label: 'B', ax: 0.5, ay: 1 },
  { id: 'bottom-right', label: 'BR', ax: 1, ay: 1 },
];

function computeAnchoredCropRect(
  srcW: number,
  srcH: number,
  targetRatio: number,
  anchor: AnchorPosition
): CropRect {
  const srcRatio = srcW / Math.max(1, srcH);
  let cropW: number;
  let cropH: number;

  if (srcRatio > targetRatio) {
    cropH = srcH;
    cropW = cropH * targetRatio;
  } else {
    cropW = srcW;
    cropH = cropW / targetRatio;
  }

  const cell = ANCHOR_CELLS.find((a) => a.id === anchor) ?? ANCHOR_CELLS[4];
  const x = Math.max(0, (srcW - cropW) * cell.ax);
  const y = Math.max(0, (srcH - cropH) * cell.ay);

  return { x, y, w: cropW, h: cropH };
}

function renderCropOrPadCanvas(
  img: DecodedImage,
  targetW: number,
  targetH: number,
  fitMode: FitMode,
  padFill: PadFillMode,
  padColor: string,
  anchor: AnchorPosition,
  customCropRect?: CropRect
): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = targetW;
  out.height = targetH;
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('Canvas context unavailable');

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  if (fitMode === 'crop') {
    const rect =
      customCropRect ??
      computeAnchoredCropRect(img.width, img.height, targetW / targetH, anchor);
    ctx.drawImage(
      img.canvas,
      rect.x,
      rect.y,
      rect.w,
      rect.h,
      0,
      0,
      targetW,
      targetH
    );
    return out;
  }

  // Pad / Letterbox mode: preserve full image inside targetW x targetH
  if (padFill === 'blur') {
    ctx.save();
    const coverScale = Math.max(targetW / img.width, targetH / img.height);
    const bgW = img.width * coverScale;
    const bgH = img.height * coverScale;
    ctx.filter = 'blur(28px) brightness(0.68)';
    ctx.drawImage(img.canvas, (targetW - bgW) / 2, (targetH - bgH) / 2, bgW, bgH);
    ctx.restore();
  } else if (padFill === 'solid') {
    ctx.fillStyle = padColor;
    ctx.fillRect(0, 0, targetW, targetH);
  } else {
    ctx.clearRect(0, 0, targetW, targetH);
  }

  const containScale = Math.min(targetW / img.width, targetH / img.height);
  const drawW = img.width * containScale;
  const drawH = img.height * containScale;
  const dx = (targetW - drawW) / 2;
  const dy = (targetH - drawH) / 2;
  ctx.drawImage(img.canvas, dx, dy, drawW, drawH);

  return out;
}

export const CropResizeStudio: React.FC<CropResizeStudioProps> = ({
  calculatorWidth,
  calculatorHeight,
  calculatorStep,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const padPreviewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cropViewportRef = useRef<HTMLDivElement | null>(null);
  const cropFrameRef = useRef<HTMLDivElement | null>(null);

  const [inputMode, setInputMode] = useState<InputMode>('single');
  const [images, setImages] = useState<DecodedImage[]>([]);
  const [isLoadingFiles, setIsLoadingFiles] = useState(false);
  const [isExportingBatch, setIsExportingBatch] = useState(false);
  const [exportStatusText, setExportStatusText] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);

  // Priority 1: Aspect Ratio & Grid Alignment
  const initialExactRatio = useMemo(
    () => getExactRatio(calculatorWidth, calculatorHeight),
    [calculatorWidth, calculatorHeight]
  );
  const [ratioW, setRatioW] = useState<number>(initialExactRatio.w);
  const [ratioH, setRatioH] = useState<number>(initialExactRatio.h);
  const [gridStep, setGridStep] = useState<GridMultiple>(
    calculatorStep >= 8 ? calculatorStep : 64
  );
  const [targetMp, setTargetMp] = useState<number>(() =>
    Number(((calculatorWidth * calculatorHeight) / 1_000_000).toFixed(2))
  );

  // Fit / Crop / Pad settings
  const [fitMode, setFitMode] = useState<FitMode>('crop');
  const [anchor, setAnchor] = useState<AnchorPosition>('center');
  const [padFill, setPadFill] = useState<PadFillMode>('solid');
  const [padColor, setPadColor] = useState<string>('#000000');

  // Output settings
  const [outputFormat, setOutputFormat] = useState<CropResizeOutputFormat>('png');
  const [quality, setQuality] = useState<number>(92);

  // Interactive crop box (in source image pixel coordinates)
  const activeImage = images[0] ?? null;
  const activePreviewUrl = useMemo(
    () => (activeImage ? activeImage.canvas.toDataURL('image/png') : null),
    [activeImage]
  );
  const [cropRect, setCropRect] = useState<CropRect | null>(null);
  const [dragAction, setDragAction] = useState<DragAction | null>(null);
  const [viewportBox, setViewportBox] = useState<{ width: number; height: number }>({
    width: 600,
    height: 400,
  });

  const targetRatio = useMemo(
    () => Math.max(0.1, Math.min(10, ratioW / Math.max(0.1, ratioH))),
    [ratioW, ratioH]
  );

  const targetDimensions = useMemo(
    () => solveDimensionsForMegapixels(targetRatio, targetMp, gridStep),
    [targetRatio, targetMp, gridStep]
  );

  const targetW = targetDimensions.width;
  const targetH = targetDimensions.height;
  const effectiveRatio = targetW / targetH;

  // Reset anchored crop rect whenever image, target aspect ratio, or anchor changes
  useEffect(() => {
    if (!activeImage) {
      setCropRect(null);
      return;
    }
    setCropRect(computeAnchoredCropRect(activeImage.width, activeImage.height, effectiveRatio, anchor));
  }, [activeImage, effectiveRatio, anchor]);

  // Render Pad / Letterbox preview canvas in Single Mode
  useEffect(() => {
    if (inputMode !== 'single' || fitMode !== 'pad' || !activeImage || !padPreviewCanvasRef.current) {
      return;
    }
    const rendered = renderCropOrPadCanvas(
      activeImage,
      targetW,
      targetH,
      'pad',
      padFill,
      padColor,
      anchor
    );
    const preview = padPreviewCanvasRef.current;
    preview.width = targetW;
    preview.height = targetH;
    const ctx = preview.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, targetW, targetH);
      ctx.drawImage(rendered, 0, 0);
    }
  }, [inputMode, fitMode, activeImage, targetW, targetH, padFill, padColor, anchor]);

  // Compute responsive display size for interactive crop preview
  useEffect(() => {
    const updateSize = () => {
      if (!activeImage || !cropViewportRef.current) return;
      const maxW = Math.max(260, cropViewportRef.current.clientWidth - 28);
      const maxH = 380;
      const scale = Math.min(maxW / activeImage.width, maxH / activeImage.height, 1);
      setViewportBox({
        width: Math.max(120, Math.round(activeImage.width * scale)),
        height: Math.max(100, Math.round(activeImage.height * scale)),
      });
    };
    updateSize();
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, [activeImage]);

  const handleFilesAdded = async (fileList: FileList | File[]) => {
    const candidates = Array.from(fileList).filter(isSupportedImageFile);
    if (candidates.length === 0) {
      setErrorMessage('No supported image files found (PNG, JPEG, WebP, AVIF, BMP, GIF, SVG).');
      return;
    }

    setErrorMessage(null);
    setIsLoadingFiles(true);
    try {
      const decoded: DecodedImage[] = [];
      for (const file of candidates) {
        decoded.push(await decodeImageFile(file));
      }

      if (inputMode === 'single' && decoded.length === 1) {
        setImages([decoded[0]]);
      } else {
        if (decoded.length > 1) {
          setInputMode('batch');
        }
        setImages((prev) => (inputMode === 'single' ? decoded : [...prev, ...decoded]));
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to decode selected image.');
    } finally {
      setIsLoadingFiles(false);
    }
  };

  const handleSyncFromCalculator = () => {
    const exact = getExactRatio(calculatorWidth, calculatorHeight);
    setRatioW(exact.w);
    setRatioH(exact.h);
    if (calculatorStep >= 8) {
      setGridStep(calculatorStep);
    }
    setTargetMp(Number(((calculatorWidth * calculatorHeight) / 1_000_000).toFixed(2)));
  };

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!dragAction || !activeImage) return;
      const frameRect = cropFrameRef.current?.getBoundingClientRect();
      const renderedW = frameRect && frameRect.width > 0 ? frameRect.width : viewportBox.width;
      const renderedH = frameRect && frameRect.height > 0 ? frameRect.height : viewportBox.height;
      const scaleX = activeImage.width / renderedW;
      const scaleY = activeImage.height / renderedH;
      const dx = (e.clientX - dragAction.startX) * scaleX;
      const dy = (e.clientY - dragAction.startY) * scaleY;
      const minSize = 32;

      if (dragAction.type === 'move') {
        const nextX = Math.max(
          0,
          Math.min(activeImage.width - dragAction.initRect.w, dragAction.initRect.x + dx)
        );
        const nextY = Math.max(
          0,
          Math.min(activeImage.height - dragAction.initRect.h, dragAction.initRect.y + dy)
        );
        setCropRect({ ...dragAction.initRect, x: nextX, y: nextY });
        return;
      }

      // Corner resize keeping locked effectiveRatio
      const { corner, initRect } = dragAction;
      const anchorRight = initRect.x + initRect.w;
      const anchorBottom = initRect.y + initRect.h;

      let proposedW = initRect.w;
      if (corner === 'se' || corner === 'ne') {
        proposedW = initRect.w + dx;
      } else {
        proposedW = initRect.w - dx;
      }
      // Also account for vertical drag if larger
      const proposedHFromY =
        corner === 'se' || corner === 'sw' ? initRect.h + dy : initRect.h - dy;
      const proposedWFromY = proposedHFromY * effectiveRatio;
      if (Math.abs(dy) > Math.abs(dx)) {
        proposedW = proposedWFromY;
      }

      // Clamp width to minSize and image boundaries based on anchored corner
      let maxW = activeImage.width;
      let maxH = activeImage.height;
      if (corner === 'se') {
        maxW = activeImage.width - initRect.x;
        maxH = activeImage.height - initRect.y;
      } else if (corner === 'sw') {
        maxW = anchorRight;
        maxH = activeImage.height - initRect.y;
      } else if (corner === 'ne') {
        maxW = activeImage.width - initRect.x;
        maxH = anchorBottom;
      } else if (corner === 'nw') {
        maxW = anchorRight;
        maxH = anchorBottom;
      }

      const maxAllowedW = Math.min(maxW, maxH * effectiveRatio);
      const minAllowedW = Math.max(minSize, minSize * effectiveRatio);
      const clampedW = Math.max(minAllowedW, Math.min(maxAllowedW, proposedW));
      const clampedH = clampedW / effectiveRatio;

      let nextX = initRect.x;
      let nextY = initRect.y;
      if (corner === 'nw') {
        nextX = anchorRight - clampedW;
        nextY = anchorBottom - clampedH;
      } else if (corner === 'ne') {
        nextY = anchorBottom - clampedH;
      } else if (corner === 'sw') {
        nextX = anchorRight - clampedW;
      }

      setCropRect({
        x: Math.max(0, nextX),
        y: Math.max(0, nextY),
        w: clampedW,
        h: clampedH,
      });
    },
    [dragAction, activeImage, viewportBox, effectiveRatio]
  );

  const exportSingleFile = async (img: DecodedImage, customRect?: CropRect) => {
    const rendered = renderCropOrPadCanvas(
      img,
      targetW,
      targetH,
      fitMode,
      padFill,
      padColor,
      anchor,
      fitMode === 'crop' ? customRect : undefined
    );
    const effectiveFormat: CropResizeOutputFormat =
      fitMode === 'pad' && padFill === 'transparent' && outputFormat === 'jpeg'
        ? 'png'
        : outputFormat;
    const blob = await encodeCanvas(rendered, effectiveFormat, {
      quality,
      lossless: effectiveFormat === 'png',
      flattenBgColor: padFill === 'solid' ? padColor : '#000000',
    });
    const filename = buildRenamedFilename(
      img.name,
      effectiveFormat,
      '',
      `_${targetW}x${targetH}`
    );
    downloadBlob(blob, filename);
  };

  const handleBatchZipDownload = async () => {
    if (images.length === 0) return;
    setIsExportingBatch(true);
    setErrorMessage(null);
    try {
      const entries: { filename: string; blob: Blob }[] = [];
      const effectiveFormat: CropResizeOutputFormat =
        fitMode === 'pad' && padFill === 'transparent' && outputFormat === 'jpeg'
          ? 'png'
          : outputFormat;

      for (let i = 0; i < images.length; i++) {
        setExportStatusText(`Processing ${i + 1} / ${images.length}`);
        const img = images[i];
        const rendered = renderCropOrPadCanvas(
          img,
          targetW,
          targetH,
          fitMode,
          padFill,
          padColor,
          anchor
        );
        const blob = await encodeCanvas(rendered, effectiveFormat, {
          quality,
          lossless: effectiveFormat === 'png',
          flattenBgColor: padFill === 'solid' ? padColor : '#000000',
        });
        entries.push({
          filename: buildRenamedFilename(img.name, effectiveFormat, '', `_${targetW}x${targetH}`),
          blob,
        });
      }

      setExportStatusText('Building ZIP...');
      await downloadZipArchive(entries, `graphic_toolbox_crop_resize_${targetW}x${targetH}.zip`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Batch ZIP export failed.');
    } finally {
      setIsExportingBatch(false);
      setExportStatusText(null);
    }
  };

  const isUpscalingActive = useMemo(() => {
    if (!activeImage) return false;
    if (fitMode === 'crop' && cropRect) {
      return cropRect.w < targetW || cropRect.h < targetH;
    }
    return activeImage.width < targetW && activeImage.height < targetH;
  }, [activeImage, fitMode, cropRect, targetW, targetH]);

  const cropBoxStyle = useMemo(() => {
    if (!activeImage || !cropRect) return null;
    const sx = viewportBox.width / activeImage.width;
    const sy = viewportBox.height / activeImage.height;
    return {
      left: cropRect.x * sx,
      top: cropRect.y * sy,
      width: cropRect.w * sx,
      height: cropRect.h * sy,
    };
  }, [activeImage, cropRect, viewportBox]);

  return (
    <div className="grid grid-cols-12 gap-5 items-start">
      {/* Left: Interactive Crop/Pad Canvas or Batch Queue */}
      <div className="col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Crop & Resize Studio
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Target output locked to{' '}
              <span className="font-mono font-medium text-slate-700 dark:text-slate-200">
                {targetW} × {targetH} px
              </span>{' '}
              (÷{gridStep} aligned)
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {(
                [
                  { id: 'single', label: 'Single Mode' },
                  { id: 'batch', label: 'Batch Mode' },
                ] as { id: InputMode; label: string }[]
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setInputMode(m.id);
                    if (m.id === 'single' && images.length > 1) {
                      setImages([images[0]]);
                    }
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    inputMode === m.id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple={inputMode === 'batch'}
              className="hidden"
              onChange={(e) => {
                if (e.target.files) {
                  void handleFilesAdded(e.target.files);
                }
                e.target.value = '';
              }}
            />

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              <ImagePlus className="w-3.5 h-3.5" />
              <span>{inputMode === 'batch' ? 'Add Images' : images.length ? 'Replace' : 'Load Image'}</span>
            </button>

            {images.length > 0 && (
              <button
                type="button"
                onClick={() => setImages([])}
                className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 transition-colors"
                title="Clear all images"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {errorMessage && (
          <div className="mt-4 px-3.5 py-2.5 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300">
            {errorMessage}
          </div>
        )}

        {/* Dropzone when empty */}
        {images.length === 0 ? (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragOver(true);
            }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragOver(false);
              if (e.dataTransfer.files) {
                void handleFilesAdded(e.dataTransfer.files);
              }
            }}
            className={`mt-3 rounded-xl border-2 border-dashed p-10 h-[430px] flex items-center justify-center text-center transition-colors ${
              isDragOver
                ? 'border-sky-500 bg-sky-50/50 dark:bg-sky-950/30'
                : 'border-slate-300 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-950/50'
            }`}
          >
            <div className="max-w-md mx-auto space-y-3">
              <div className="mx-auto w-12 h-12 rounded-xl bg-slate-200/80 dark:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-300">
                {isLoadingFiles ? (
                  <Loader2 className="w-6 h-6 animate-spin" />
                ) : (
                  <Crop className="w-6 h-6" />
                )}
              </div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {inputMode === 'batch'
                  ? 'Drop multiple images for batch aspect-ratio cropping & resizing'
                  : 'Drop an image to crop or pad to exact grid dimensions'}
              </h3>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                All images conform to{' '}
                <span className="font-mono font-medium text-slate-700 dark:text-slate-200">
                  {ratioW}:{ratioH}
                </span>{' '}
                at{' '}
                <span className="font-mono font-medium text-slate-700 dark:text-slate-200">
                  {targetW}×{targetH} px
                </span>{' '}
                offline in your browser.
              </p>
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-4 py-2 text-sm font-medium rounded-lg bg-sky-600 hover:bg-sky-700 text-white transition-colors"
                >
                  {inputMode === 'batch' ? 'Select Multiple Images' : 'Choose Local Image'}
                </button>
              </div>
            </div>
          </div>
        ) : inputMode === 'single' && activeImage ? (
          <div className="mt-3 space-y-2.5">
            {fitMode === 'crop' ? (
              <div
                ref={cropViewportRef}
                onPointerMove={handlePointerMove}
                onPointerUp={() => setDragAction(null)}
                onPointerLeave={() => setDragAction(null)}
                className="checkerboard-bg rounded-xl border border-slate-200 dark:border-slate-800 p-3 flex items-center justify-center h-[410px] select-none"
              >
                <div
                  ref={cropFrameRef}
                  className="relative overflow-hidden shadow-md border border-slate-300 dark:border-slate-700"
                  style={{ width: viewportBox.width, height: viewportBox.height }}
                >
                  <img
                    src={activePreviewUrl ?? ''}
                    alt={activeImage.name}
                    draggable={false}
                    className="w-full h-full object-fill block pointer-events-none"
                  />

                  {/* Dimmed overlay outside crop box */}
                  <div className="absolute inset-0 bg-slate-950/55 pointer-events-none" />

                  {cropBoxStyle && (
                    <div
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        if (!cropRect) return;
                        setDragAction({
                          type: 'move',
                          startX: e.clientX,
                          startY: e.clientY,
                          initRect: cropRect,
                        });
                      }}
                      style={cropBoxStyle}
                      className="absolute border-2 border-sky-400 cursor-move shadow-[0_0_0_9999px_rgba(2,6,23,0.45)]"
                    >
                      {/* Clear window inside crop box via background clip */}
                      <div
                        className="absolute inset-0 pointer-events-none overflow-hidden"
                        aria-hidden="true"
                      >
                        <img
                          src={activePreviewUrl ?? ''}
                          alt=""
                          draggable={false}
                          style={{
                            width: viewportBox.width,
                            height: viewportBox.height,
                            maxWidth: 'none',
                            transform: `translate(${-cropBoxStyle.left}px, ${-cropBoxStyle.top}px)`,
                          }}
                        />
                      </div>

                      {/* Rule of thirds guides */}
                      <div className="absolute inset-y-0 left-1/3 w-px bg-white/45 pointer-events-none" />
                      <div className="absolute inset-y-0 left-2/3 w-px bg-white/45 pointer-events-none" />
                      <div className="absolute inset-x-0 top-1/3 h-px bg-white/45 pointer-events-none" />
                      <div className="absolute inset-x-0 top-2/3 h-px bg-white/45 pointer-events-none" />

                      {/* 4 Corner Resize Handles */}
                      {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => {
                        const posClass =
                          corner === 'nw'
                            ? '-top-1.5 -left-1.5 cursor-nwse-resize'
                            : corner === 'ne'
                            ? '-top-1.5 -right-1.5 cursor-nesw-resize'
                            : corner === 'sw'
                            ? '-bottom-1.5 -left-1.5 cursor-nesw-resize'
                            : '-bottom-1.5 -right-1.5 cursor-nwse-resize';
                        return (
                          <button
                            key={corner}
                            type="button"
                            aria-label={`Resize ${corner} corner`}
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              if (!cropRect) return;
                              setDragAction({
                                type: 'resize',
                                corner,
                                startX: e.clientX,
                                startY: e.clientY,
                                initRect: cropRect,
                              });
                            }}
                            className={`absolute w-3.5 h-3.5 bg-white border-2 border-sky-600 rounded-sm ${posClass}`}
                          />
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="checkerboard-bg rounded-xl border border-slate-200 dark:border-slate-800 p-3 flex items-center justify-center h-[410px]">
                <canvas
                  ref={padPreviewCanvasRef}
                  className="max-w-full max-h-[380px] shadow-md rounded border border-slate-300 dark:border-slate-700"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-slate-700 dark:text-slate-200 truncate max-w-[200px]">
                  {activeImage.name}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  Source {activeImage.width}×{activeImage.height}
                </span>
                {fitMode === 'crop' && cropRect && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      Crop {Math.round(cropRect.w)}×{Math.round(cropRect.h)}
                    </span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-sky-700 dark:text-sky-400">
                  Output {targetW}×{targetH}
                </span>
                {isUpscalingActive && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-medium text-amber-700 dark:text-amber-400">
                      Upscaling to grid target
                    </span>
                  </>
                )}
              </div>

              {fitMode === 'crop' && (
                <button
                  type="button"
                  onClick={() =>
                    setCropRect(
                      computeAnchoredCropRect(
                        activeImage.width,
                        activeImage.height,
                        effectiveRatio,
                        anchor
                      )
                    )
                  }
                  className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 hover:underline"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset Crop Frame</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          /* Batch Mode Queue scoped inside image loading / dropzone box */
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragOver(true);
            }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragOver(false);
              if (e.dataTransfer.files) {
                void handleFilesAdded(e.dataTransfer.files);
              }
            }}
            className={`mt-3 rounded-xl border-2 border-dashed p-3 space-y-2.5 transition-colors ${
              isDragOver
                ? 'border-sky-500 bg-sky-50/40 dark:bg-sky-950/20'
                : 'border-slate-300 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950/40'
            }`}
          >
            <div className="max-h-[21rem] overflow-y-auto overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-slate-900">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 px-3">File</th>
                    <th className="py-2.5 px-3">Source Size</th>
                    <th className="py-2.5 px-3">Target Output</th>
                    <th className="py-2.5 px-3">Scaling</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {images.map((item) => {
                    const needsUpscale = item.width < targetW || item.height < targetH;
                    return (
                      <tr key={item.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-2 px-3">
                          <div className="flex items-center gap-2.5">
                            <img
                              src={item.thumbnailUrl}
                              alt={item.name}
                              className="w-9 h-9 rounded object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="font-medium text-slate-900 dark:text-slate-100 truncate max-w-[200px]">
                                {item.name}
                              </div>
                              <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                {item.sourceFormat} · {formatBytes(item.fileSizeBytes)}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-2 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {item.width} × {item.height}
                        </td>
                        <td className="py-2 px-3 font-mono font-semibold tabular-nums text-sky-700 dark:text-sky-400 whitespace-nowrap">
                          {targetW} × {targetH}
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          <span
                            className={
                              needsUpscale
                                ? 'text-amber-700 dark:text-amber-400 font-medium'
                                : 'text-slate-600 dark:text-slate-400'
                            }
                          >
                            {needsUpscale ? 'Upscale' : 'Downscale'}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void exportSingleFile(item)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                            >
                              <Download className="w-3 h-3" />
                              <span>Save</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setImages((prev) => prev.filter((img) => img.id !== item.id))
                              }
                              aria-label={`Remove ${item.name}`}
                              className="p-1 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 px-1">
              <span>
                Drop more images here · All {images.length} queued images conform to{' '}
                <span className="font-mono font-medium text-slate-700 dark:text-slate-200">
                  {targetW}×{targetH} px
                </span>{' '}
                ({ratioW}:{ratioH})
              </span>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="text-sky-600 dark:text-sky-400 font-medium hover:underline whitespace-nowrap"
              >
                + Add more
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Right: Aspect Ratio Priority, Crop/Pad & Export Controls */}
      <div className="col-span-4 space-y-4">
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Aspect Ratio & Grid Target
              </h3>
              <p className="text-xs font-mono tabular-nums text-sky-700 dark:text-sky-400 mt-0.5">
                {targetW} × {targetH} px · {((targetW * targetH) / 1_000_000).toFixed(2)} MP
              </p>
            </div>
            <button
              type="button"
              onClick={handleSyncFromCalculator}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              title="Pull active aspect ratio and dimensions from Calculator tab"
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>Use Calculator</span>
            </button>
          </div>

          {/* Aspect Presets */}
          <div>
            <span className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Aspect Ratio Presets
            </span>
            <div className="grid grid-cols-4 gap-1">
              {ASPECT_PRESETS.map((preset) => {
                const active =
                  Math.abs(targetRatio - preset.w / preset.h) / (preset.w / preset.h) < 0.01;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      setRatioW(preset.w);
                      setRatioH(preset.h);
                    }}
                    className={`py-1 text-xs font-mono tabular-nums rounded-md border transition-colors ${
                      active
                        ? 'bg-sky-600 border-sky-600 text-white'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100 dark:bg-slate-800/70 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            {/* Custom Ratio W:H */}
            <div className="flex items-center gap-2 mt-2">
              <span className="text-xs text-slate-500 dark:text-slate-400 shrink-0">Custom:</span>
              <input
                type="number"
                aria-label="Custom ratio width"
                min={1}
                max={9999}
                value={ratioW}
                onChange={(e) => setRatioW(Math.max(1, Number(e.target.value) || 1))}
                className="w-full px-2 py-1 text-xs font-mono tabular-nums rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
              <span className="text-xs font-mono text-slate-400">:</span>
              <input
                type="number"
                aria-label="Custom ratio height"
                min={1}
                max={9999}
                value={ratioH}
                onChange={(e) => setRatioH(Math.max(1, Number(e.target.value) || 1))}
                className="w-full px-2 py-1 text-xs font-mono tabular-nums rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          {/* Grid Step & Target Resolution Budget */}
          <div className="space-y-2 pt-2.5 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Grid Alignment Multiple
              </span>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                ÷{gridStep}px
              </span>
            </div>
            <div className="grid grid-cols-5 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {ALIGN_STEPS.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setGridStep(m)}
                  className={`py-1.5 text-xs font-mono tabular-nums rounded-md transition-colors ${
                    gridStep === m
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {m}px
                </button>
              ))}
            </div>

            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <span className="font-medium text-slate-600 dark:text-slate-400">
                  Target Resolution Budget
                </span>
                <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                  {targetMp.toFixed(2)} MP
                </span>
              </div>
              <input
                type="range"
                aria-label="Target Megapixel Budget"
                min={0.25}
                max={4.5}
                step={0.05}
                value={targetMp}
                onChange={(e) => setTargetMp(Number(e.target.value))}
                className="w-full accent-sky-600 cursor-pointer"
              />
              <div className="grid grid-cols-4 gap-1.5 mt-1.5">
                {[0.26, 1.0, 2.0, 4.0].map((mp) => (
                  <button
                    key={mp}
                    type="button"
                    onClick={() => setTargetMp(mp)}
                    className="py-1 text-xs font-mono tabular-nums rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    {mp} MP
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Crop vs Pad Controls */}
          <div className="space-y-2 pt-2.5 border-t border-slate-200 dark:border-slate-800">
            <span className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Fit Behavior
            </span>
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => setFitMode('crop')}
                className={`py-1 text-xs font-medium rounded-md transition-colors flex items-center justify-center gap-1.5 ${
                  fitMode === 'crop'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Crop className="w-3.5 h-3.5" />
                <span>Crop to Fill</span>
              </button>
              <button
                type="button"
                onClick={() => setFitMode('pad')}
                className={`py-1 text-xs font-medium rounded-md transition-colors flex items-center justify-center gap-1.5 ${
                  fitMode === 'pad'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span>Pad / Letterbox</span>
              </button>
            </div>

            {fitMode === 'crop' ? (
              <div className="space-y-1.5">
                <span className="block text-xs text-slate-500 dark:text-slate-400">
                  9-Point Anchor Presets
                </span>
                <div className="grid grid-cols-3 gap-1 max-w-[180px]">
                  {ANCHOR_CELLS.map((cell) => (
                    <button
                      key={cell.id}
                      type="button"
                      onClick={() => {
                        setAnchor(cell.id);
                        if (activeImage) {
                          setCropRect(
                            computeAnchoredCropRect(
                              activeImage.width,
                              activeImage.height,
                              effectiveRatio,
                              cell.id
                            )
                          );
                        }
                      }}
                      className={`py-1 text-xs font-mono rounded border transition-colors ${
                        anchor === cell.id
                          ? 'bg-sky-600 border-sky-600 text-white'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100 dark:bg-slate-800/70 dark:border-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {cell.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <span className="block text-xs text-slate-500 dark:text-slate-400">
                  Padding Margin Fill
                </span>
                <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                  {(
                    [
                      { id: 'solid', label: 'Solid' },
                      { id: 'transparent', label: 'Alpha' },
                      { id: 'blur', label: 'Blur' },
                    ] as { id: PadFillMode; label: string }[]
                  ).map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => setPadFill(mode.id)}
                      className={`py-1.5 text-xs font-medium rounded-md transition-colors ${
                        padFill === mode.id
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>

                {padFill === 'solid' && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setPadColor('#000000')}
                      aria-label="Black fill"
                      className={`w-7 h-7 rounded border bg-black ${
                        padColor.toLowerCase() === '#000000'
                          ? 'ring-2 ring-sky-500 border-white'
                          : 'border-slate-300 dark:border-slate-700'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setPadColor('#ffffff')}
                      aria-label="White fill"
                      className={`w-7 h-7 rounded border bg-white ${
                        padColor.toLowerCase() === '#ffffff'
                          ? 'ring-2 ring-sky-500 border-slate-900'
                          : 'border-slate-300 dark:border-slate-700'
                      }`}
                    />
                    <input
                      type="color"
                      aria-label="Custom pad color"
                      value={padColor}
                      onChange={(e) => setPadColor(e.target.value)}
                      className="w-8 h-7 rounded border border-slate-300 dark:border-slate-700 cursor-pointer"
                    />
                    <span className="text-xs font-mono text-slate-600 dark:text-slate-300">
                      {padColor.toUpperCase()}
                    </span>
                  </div>
                )}

                {padFill === 'transparent' && outputFormat === 'jpeg' && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-400">
                    JPEG does not support transparency; export will automatically use PNG for alpha preservation.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Output Format & Export */}
          <div className="space-y-2 pt-2.5 border-t border-slate-200 dark:border-slate-800">
            <span className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Output Format
            </span>
            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {(['png', 'jpeg', 'webp'] as CropResizeOutputFormat[]).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => setOutputFormat(fmt)}
                  className={`py-1 text-xs font-mono font-medium uppercase rounded-md transition-colors ${
                    outputFormat === fmt
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {fmt}
                </button>
              ))}
            </div>

            {outputFormat !== 'png' && (
              <div>
                <div className="flex items-center justify-between text-xs mb-1">
                  <span className="text-slate-500 dark:text-slate-400">Quality</span>
                  <span className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
                    {quality}%
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="Export quality"
                  min={1}
                  max={100}
                  step={1}
                  value={quality}
                  onChange={(e) => setQuality(Number(e.target.value))}
                  className="w-full accent-sky-600 cursor-pointer"
                />
              </div>
            )}

            {inputMode === 'single' ? (
              <button
                type="button"
                disabled={!activeImage}
                onClick={() => activeImage && void exportSingleFile(activeImage, cropRect ?? undefined)}
                className="w-full inline-flex items-center justify-center gap-2 py-2 px-4 text-xs font-medium rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-40 disabled:pointer-events-none text-white transition-colors"
              >
                <Download className="w-4 h-4" />
                <span>Download Image</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={images.length === 0 || isExportingBatch}
                onClick={() => void handleBatchZipDownload()}
                className="w-full inline-flex items-center justify-center gap-2 py-2 px-4 text-xs font-medium rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-40 disabled:pointer-events-none text-white transition-colors"
              >
                {isExportingBatch ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{exportStatusText ?? 'Exporting ZIP...'}</span>
                  </>
                ) : (
                  <>
                    <Archive className="w-4 h-4" />
                    <span>Download All as ZIP ({images.length})</span>
                  </>
                )}
              </button>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};

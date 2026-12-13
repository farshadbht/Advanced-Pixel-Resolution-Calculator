import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Grid3X3,
  ImagePlus,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import {
  GridMultiple,
  getNearestStandardRatio,
  solveDimensionsForMegapixels,
} from '../utils/resolutionMath';

type FitMode = 'cover' | 'contain' | 'stretch';
type PadBackground = 'black' | 'white' | 'gray' | 'blur' | 'custom';
type ExportFormat = 'image/png' | 'image/jpeg' | 'image/webp';

interface ReferenceImageStudioProps {
  targetWidth: number;
  targetHeight: number;
  step: GridMultiple;
  onApplyDimensions: (width: number, height: number) => void;
}

interface LoadedImageInfo {
  name: string;
  sizeBytes: number;
  naturalWidth: number;
  naturalHeight: number;
}

export const ReferenceImageStudio: React.FC<ReferenceImageStudioProps> = ({
  targetWidth,
  targetHeight,
  step,
  onApplyDimensions,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sourceImageRef = useRef<HTMLImageElement | null>(null);

  const [imageInfo, setImageInfo] = useState<LoadedImageInfo | null>(null);
  const [fitMode, setFitMode] = useState<FitMode>('cover');
  const [padBg, setPadBg] = useState<PadBackground>('blur');
  const [customPadColor, setCustomPadColor] = useState('#1e293b');
  const [zoom, setZoom] = useState(1);
  const [offsetX, setOffsetX] = useState(0); // -1 to 1 normalized pan
  const [offsetY, setOffsetY] = useState(0);
  const [showThirds, setShowThirds] = useState(true);
  const [showSafeMargin, setShowSafeMargin] = useState(false);
  const [exportFormat, setExportFormat] = useState<ExportFormat>('image/png');
  const [jpegQuality, setJpegQuality] = useState(0.92);
  const [isDraggingCanvas, setIsDraggingCanvas] = useState(false);
  const [dragOrigin, setDragOrigin] = useState<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const [copiedImg, setCopiedImg] = useState(false);
  const [isDragOverFile, setIsDragOverFile] = useState(false);

  const loadImageElement = useCallback((src: string, name: string, sizeBytes: number) => {
    const img = new Image();
    img.onload = () => {
      sourceImageRef.current = img;
      setImageInfo({
        name,
        sizeBytes,
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight,
      });
      setZoom(1);
      setOffsetX(0);
      setOffsetY(0);
    };
    img.src = src;
  }, []);

  const handleFileSelected = (file: File | undefined) => {
    if (!file || !file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        loadImageElement(reader.result, file.name, file.size);
      }
    };
    reader.readAsDataURL(file);
  };

  // Generate an offline calibration test image directly via Canvas
  const handleLoadTestChart = () => {
    const offscreen = document.createElement('canvas');
    offscreen.width = 1600;
    offscreen.height = 1000;
    const ctx = offscreen.getContext('2d');
    if (!ctx) return;

    // Clean studio gradient background
    const grad = ctx.createLinearGradient(0, 0, 1600, 1000);
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(0.5, '#1e293b');
    grad.addColorStop(1, '#334155');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1600, 1000);

    // Grid lines every 100px
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.lineWidth = 2;
    for (let x = 0; x <= 1600; x += 100) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 1000);
      ctx.stroke();
    }
    for (let y = 0; y <= 1000; y += 100) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(1600, y);
      ctx.stroke();
    }

    // Center focus circles
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(800, 500, 260, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(800, 500, 140, 0, Math.PI * 2);
    ctx.stroke();

    // Color calibration patches
    const swatches = ['#ef4444', '#f59e0b', '#10b981', '#0ea5e9', '#6366f1', '#ec4899'];
    swatches.forEach((c, idx) => {
      ctx.fillStyle = c;
      ctx.fillRect(560 + idx * 80, 820, 64, 48);
    });

    ctx.fillStyle = '#f8fafc';
    ctx.font = '600 42px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('1600 × 1000 Calibration Frame', 800, 490);
    ctx.font = '400 24px monospace';
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText('16:10 · Offline Reference Target', 800, 535);

    loadImageElement(offscreen.toDataURL('image/png'), 'calibration_target_1600x1000.png', 184320);
  };

  // Render composed image onto preview/export canvas
  const drawTargetCanvas = useCallback(
    (canvas: HTMLCanvasElement, includeGuides: boolean) => {
      const ctx = canvas.getContext('2d');
      const img = sourceImageRef.current;
      if (!ctx || !img) return;

      canvas.width = targetWidth;
      canvas.height = targetHeight;
      ctx.clearRect(0, 0, targetWidth, targetHeight);

      const srcW = img.naturalWidth;
      const srcH = img.naturalHeight;

      if (fitMode === 'stretch') {
        ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
      } else if (fitMode === 'contain') {
        if (padBg === 'blur') {
          ctx.save();
          const coverScale = Math.max(targetWidth / srcW, targetHeight / srcH);
          const bgW = srcW * coverScale;
          const bgH = srcH * coverScale;
          ctx.filter = 'blur(28px) brightness(0.65)';
          ctx.drawImage(img, (targetWidth - bgW) / 2, (targetHeight - bgH) / 2, bgW, bgH);
          ctx.restore();
        } else {
          ctx.fillStyle =
            padBg === 'black'
              ? '#000000'
              : padBg === 'white'
              ? '#ffffff'
              : padBg === 'gray'
              ? '#808080'
              : customPadColor;
          ctx.fillRect(0, 0, targetWidth, targetHeight);
        }

        const containScale = Math.min(targetWidth / srcW, targetHeight / srcH);
        const drawW = srcW * containScale;
        const drawH = srcH * containScale;
        const maxPanX = Math.max(0, (targetWidth - drawW) / 2);
        const maxPanY = Math.max(0, (targetHeight - drawH) / 2);
        const dx = (targetWidth - drawW) / 2 + offsetX * maxPanX;
        const dy = (targetHeight - drawH) / 2 + offsetY * maxPanY;
        ctx.drawImage(img, dx, dy, drawW, drawH);
      } else {
        // Cover / Smart Crop
        const coverScale = Math.max(targetWidth / srcW, targetHeight / srcH) * zoom;
        const drawW = srcW * coverScale;
        const drawH = srcH * coverScale;
        const overflowX = Math.max(0, (drawW - targetWidth) / 2);
        const overflowY = Math.max(0, (drawH - targetHeight) / 2);
        const dx = (targetWidth - drawW) / 2 + offsetX * overflowX;
        const dy = (targetHeight - drawH) / 2 + offsetY * overflowY;
        ctx.drawImage(img, dx, dy, drawW, drawH);
      }

      if (includeGuides) {
        if (showThirds) {
          ctx.save();
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
          ctx.lineWidth = Math.max(1, targetWidth / 700);
          ctx.beginPath();
          ctx.moveTo(targetWidth / 3, 0);
          ctx.lineTo(targetWidth / 3, targetHeight);
          ctx.moveTo((targetWidth * 2) / 3, 0);
          ctx.lineTo((targetWidth * 2) / 3, targetHeight);
          ctx.moveTo(0, targetHeight / 3);
          ctx.lineTo(targetWidth, targetHeight / 3);
          ctx.moveTo(0, (targetHeight * 2) / 3);
          ctx.lineTo(targetWidth, (targetHeight * 2) / 3);
          ctx.stroke();
          ctx.restore();
        }
        if (showSafeMargin) {
          ctx.save();
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.7)';
          ctx.setLineDash([8, 8]);
          ctx.lineWidth = Math.max(1.5, targetWidth / 600);
          ctx.strokeRect(
            targetWidth * 0.08,
            targetHeight * 0.08,
            targetWidth * 0.84,
            targetHeight * 0.84
          );
          ctx.restore();
        }
      }
    },
    [
      targetWidth,
      targetHeight,
      fitMode,
      padBg,
      customPadColor,
      zoom,
      offsetX,
      offsetY,
      showThirds,
      showSafeMargin,
    ]
  );

  useEffect(() => {
    if (canvasRef.current && imageInfo) {
      drawTargetCanvas(canvasRef.current, true);
    }
  }, [imageInfo, drawTargetCanvas]);

  const handleMatchCalculatorToSource = () => {
    if (!imageInfo) return;
    const currentMp = (targetWidth * targetHeight) / 1_000_000;
    const sourceRatio = imageInfo.naturalWidth / imageInfo.naturalHeight;
    const solved = solveDimensionsForMegapixels(sourceRatio, currentMp, step);
    onApplyDimensions(solved.width, solved.height);
  };

  const handleExportDownload = () => {
    if (!imageInfo) return;
    const exportCanvas = document.createElement('canvas');
    drawTargetCanvas(exportCanvas, false);
    const ext = exportFormat === 'image/png' ? 'png' : exportFormat === 'image/jpeg' ? 'jpg' : 'webp';
    const dataUrl = exportCanvas.toDataURL(
      exportFormat,
      exportFormat === 'image/png' ? undefined : jpegQuality
    );
    const link = document.createElement('a');
    link.download = `reference_${targetWidth}x${targetHeight}.${ext}`;
    link.href = dataUrl;
    link.click();
  };

  const handleCopyCanvasImage = async () => {
    if (!imageInfo) return;
    const exportCanvas = document.createElement('canvas');
    drawTargetCanvas(exportCanvas, false);
    exportCanvas.toBlob(async (blob) => {
      if (!blob) return;
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        setCopiedImg(true);
        window.setTimeout(() => setCopiedImg(false), 1600);
      } catch {
        // Ignore if browser restricts binary clipboard
      }
    }, 'image/png');
  };

  const sourceRatioInfo = useMemo(() => {
    if (!imageInfo) return null;
    return getNearestStandardRatio(imageInfo.naturalWidth, imageInfo.naturalHeight);
  }, [imageInfo]);

  return (
    <div className="grid grid-cols-12 gap-5 items-start">
      {/* Left: Canvas Workbench */}
      <div className="col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Reference Image Prep Workbench
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Output canvas locked to {targetWidth} × {targetHeight} px · Client-side processing
            </p>
          </div>

          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => handleFileSelected(e.target.files?.[0])}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              <ImagePlus className="w-3.5 h-3.5" />
              <span>{imageInfo ? 'Replace Image' : 'Load Image'}</span>
            </button>
            <button
              type="button"
              onClick={handleLoadTestChart}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Load Test Chart</span>
            </button>
            {imageInfo && (
              <button
                type="button"
                onClick={() => {
                  sourceImageRef.current = null;
                  setImageInfo(null);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 transition-colors"
                title="Clear image"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Canvas Viewport or Drop Zone */}
        {!imageInfo ? (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragOverFile(true);
            }}
            onDragLeave={() => setIsDragOverFile(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragOverFile(false);
              handleFileSelected(e.dataTransfer.files?.[0]);
            }}
            className={`mt-3 rounded-xl border-2 border-dashed p-10 h-[440px] flex items-center justify-center text-center transition-colors ${
              isDragOverFile
                ? 'border-sky-500 bg-sky-50/50 dark:bg-sky-950/30'
                : 'border-slate-300 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-950/50'
            }`}
          >
            <div className="max-w-md mx-auto space-y-3">
              <div className="mx-auto w-12 h-12 rounded-xl bg-slate-200/80 dark:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-300">
                <ImagePlus className="w-6 h-6" />
              </div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Drop a reference image to frame or pad
              </h3>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Crop, pan, or letterbox any PNG, JPEG, or WebP directly in your browser to match{' '}
                <span className="font-mono font-medium text-slate-700 dark:text-slate-200">
                  {targetWidth}×{targetHeight}
                </span>
                . Files never leave your device.
              </p>
              <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-4 py-2 text-sm font-medium rounded-lg bg-sky-600 hover:bg-sky-700 text-white transition-colors"
                >
                  Choose Local File
                </button>
                <button
                  type="button"
                  onClick={handleLoadTestChart}
                  className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                >
                  Generate Test Chart
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="mt-3 space-y-3">
            <div className="checkerboard-bg rounded-xl border border-slate-200 dark:border-slate-800 p-3 flex items-center justify-center overflow-hidden h-[430px]">
              <canvas
                ref={canvasRef}
                onPointerDown={(e) => {
                  if (fitMode === 'stretch') return;
                  setIsDraggingCanvas(true);
                  setDragOrigin({ x: e.clientX, y: e.clientY, ox: offsetX, oy: offsetY });
                }}
                onPointerMove={(e) => {
                  if (!isDraggingCanvas || !dragOrigin) return;
                  const dx = (e.clientX - dragOrigin.x) / 140;
                  const dy = (e.clientY - dragOrigin.y) / 140;
                  setOffsetX(Math.max(-1, Math.min(1, dragOrigin.ox + dx)));
                  setOffsetY(Math.max(-1, Math.min(1, dragOrigin.oy + dy)));
                }}
                onPointerUp={() => {
                  setIsDraggingCanvas(false);
                  setDragOrigin(null);
                }}
                onPointerLeave={() => {
                  setIsDraggingCanvas(false);
                  setDragOrigin(null);
                }}
                className={`max-w-full max-h-[400px] shadow-md rounded border border-slate-300 dark:border-slate-700 ${
                  fitMode === 'stretch' ? 'cursor-default' : 'cursor-grab active:cursor-grabbing'
                }`}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-slate-700 dark:text-slate-200 truncate max-w-[220px]">
                  {imageInfo.name}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  Source {imageInfo.naturalWidth}×{imageInfo.naturalHeight}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {sourceRatioInfo?.label}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {(imageInfo.sizeBytes / 1024).toFixed(0)} KB
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowThirds((v) => !v)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border transition-colors ${
                    showThirds
                      ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <Grid3X3 className="w-3 h-3" />
                  <span>Thirds</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowSafeMargin((v) => !v)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border transition-colors ${
                    showSafeMargin
                      ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <span>Safe Frame</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Right: Framing Controls & Export */}
      <div className="col-span-4 space-y-4">
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3.5">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Framing & Export Settings
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Target output: {targetWidth} × {targetHeight} px
            </p>
          </div>

          {/* Fit Mode Segmented Control */}
          <div>
            <span className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-2">
              Fit Behavior
            </span>
            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {(
                [
                  { id: 'cover', label: 'Crop (Cover)' },
                  { id: 'contain', label: 'Pad (Contain)' },
                  { id: 'stretch', label: 'Stretch' },
                ] as { id: FitMode; label: string }[]
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setFitMode(m.id);
                    setOffsetX(0);
                    setOffsetY(0);
                  }}
                  className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    fitMode === m.id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {fitMode === 'cover' && (
            <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-600 dark:text-slate-400">Crop Zoom</span>
                <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                  {Math.round(zoom * 100)}%
                </span>
              </div>
              <input
                type="range"
                aria-label="Crop Zoom"
                min={1}
                max={3}
                step={0.05}
                value={zoom}
                onChange={(e) => setZoom(Number(e.target.value))}
                className="w-full accent-sky-600 cursor-pointer"
              />
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>Drag image on canvas to reposition</span>
                <button
                  type="button"
                  onClick={() => {
                    setZoom(1);
                    setOffsetX(0);
                    setOffsetY(0);
                  }}
                  className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 hover:underline"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Center</span>
                </button>
              </div>
            </div>
          )}

          {fitMode === 'contain' && (
            <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
              <span className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                Letterbox / Outpaint Padding Fill
              </span>
              <div className="grid grid-cols-5 gap-1.5">
                {(
                  [
                    { id: 'blur', label: 'Blur' },
                    { id: 'black', label: 'Black' },
                    { id: 'white', label: 'White' },
                    { id: 'gray', label: 'Gray' },
                    { id: 'custom', label: 'Custom' },
                  ] as { id: PadBackground; label: string }[]
                ).map((bg) => (
                  <button
                    key={bg.id}
                    type="button"
                    onClick={() => setPadBg(bg.id)}
                    className={`py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                      padBg === bg.id
                        ? 'border-sky-500 bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:border-sky-700 dark:text-sky-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {bg.label}
                  </button>
                ))}
              </div>
              {padBg === 'custom' && (
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    aria-label="Custom Padding Color"
                    value={customPadColor}
                    onChange={(e) => setCustomPadColor(e.target.value)}
                    className="w-9 h-9 rounded border border-slate-300 dark:border-slate-700 cursor-pointer"
                  />
                  <span className="text-xs font-mono text-slate-600 dark:text-slate-300">
                    {customPadColor.toUpperCase()}
                  </span>
                </div>
              )}
            </div>
          )}

          {imageInfo && (
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={handleMatchCalculatorToSource}
                className="w-full py-2 px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                Snap Target Dimensions to Source Ratio (÷{step}px)
              </button>
            </div>
          )}

          {/* Export Format & Quality */}
          <div className="space-y-3 pt-3 border-t border-slate-200 dark:border-slate-800">
            <span className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Export Format
            </span>
            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {(
                [
                  { id: 'image/png', label: 'PNG' },
                  { id: 'image/jpeg', label: 'JPEG' },
                  { id: 'image/webp', label: 'WebP' },
                ] as { id: ExportFormat; label: string }[]
              ).map((fmt) => (
                <button
                  key={fmt.id}
                  type="button"
                  onClick={() => setExportFormat(fmt.id)}
                  className={`py-1.5 text-xs font-mono font-medium rounded-md transition-colors ${
                    exportFormat === fmt.id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {fmt.label}
                </button>
              ))}
            </div>

            {exportFormat !== 'image/png' && (
              <div>
                <div className="flex items-center justify-between text-xs mb-1">
                  <span className="text-slate-500 dark:text-slate-400">Compression Quality</span>
                  <span className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
                    {Math.round(jpegQuality * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="Compression Quality"
                  min={0.5}
                  max={1}
                  step={0.02}
                  value={jpegQuality}
                  onChange={(e) => setJpegQuality(Number(e.target.value))}
                  className="w-full accent-sky-600 cursor-pointer"
                />
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 pt-2">
              <button
                type="button"
                disabled={!imageInfo}
                onClick={handleExportDownload}
                className="inline-flex items-center justify-center gap-1.5 py-2.5 px-4 text-xs font-medium rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-40 disabled:pointer-events-none text-white transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download Image</span>
              </button>

              <button
                type="button"
                disabled={!imageInfo}
                onClick={handleCopyCanvasImage}
                className="inline-flex items-center justify-center gap-1.5 py-2.5 px-4 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 disabled:pointer-events-none transition-colors whitespace-nowrap"
              >
                {copiedImg ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedImg ? 'Copied PNG' : 'Copy PNG'}</span>
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};

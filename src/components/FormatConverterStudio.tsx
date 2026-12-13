import React, { useMemo, useRef, useState } from 'react';
import {
  Archive,
  Check,
  Download,
  FileOutput,
  ImagePlus,
  Loader2,
  Trash2,
} from 'lucide-react';
import {
  GridMultiple,
  snapToMultiple,
} from '../utils/resolutionMath';
import {
  ConverterOutputFormat,
  DecodedImage,
  buildRenamedFilename,
  decodeImageFile,
  downloadBlob,
  downloadZipArchive,
  encodeCanvas,
  formatBytes,
  isSupportedImageFile,
} from '../utils/imageCodecs';

interface FormatConverterStudioProps {
  defaultGridStep: GridMultiple;
}

type InputMode = 'single' | 'batch';

interface QueueEntry {
  decoded: DecodedImage;
  convertedBlob: Blob | null;
  convertedFilename: string | null;
  convertedDims: { width: number; height: number } | null;
}

const OUTPUT_FORMATS: { id: ConverterOutputFormat; label: string; note: string }[] = [
  { id: 'png', label: 'PNG', note: 'Lossless · Alpha' },
  { id: 'jpeg', label: 'JPEG', note: 'Lossy · Flatten' },
  { id: 'webp', label: 'WebP', note: 'Lossy/Lossless · Alpha' },
  { id: 'avif', label: 'AVIF', note: 'Next-gen · Alpha' },
  { id: 'bmp', label: 'BMP', note: 'Uncompressed · Flatten' },
];

const ALIGN_STEPS: GridMultiple[] = [8, 16, 32, 64, 128];

function computeConvertedDimensions(
  srcW: number,
  srcH: number,
  enableScaling: boolean,
  maxDimension: number,
  gridStep: GridMultiple
): { width: number; height: number } {
  if (!enableScaling) {
    return { width: srcW, height: srcH };
  }
  const ratio = srcW / Math.max(1, srcH);
  let targetW: number;
  let targetH: number;
  if (srcW >= srcH) {
    targetW = maxDimension;
    targetH = maxDimension / ratio;
  } else {
    targetH = maxDimension;
    targetW = maxDimension * ratio;
  }
  return {
    width: snapToMultiple(targetW, gridStep, gridStep, 8192),
    height: snapToMultiple(targetH, gridStep, gridStep, 8192),
  };
}

function renderResampledCanvas(
  source: HTMLCanvasElement,
  targetW: number,
  targetH: number
): HTMLCanvasElement {
  if (source.width === targetW && source.height === targetH) {
    return source;
  }
  const out = document.createElement('canvas');
  out.width = targetW;
  out.height = targetH;
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('Canvas context unavailable');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, targetW, targetH);
  return out;
}

export const FormatConverterStudio: React.FC<FormatConverterStudioProps> = ({
  defaultGridStep,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [inputMode, setInputMode] = useState<InputMode>('single');
  const [entries, setEntries] = useState<QueueEntry[]>([]);
  const [isLoadingFiles, setIsLoadingFiles] = useState(false);
  const [isConverting, setIsConverting] = useState(false);
  const [progressLabel, setProgressLabel] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);

  // Format & quality settings
  const [outputFormat, setOutputFormat] = useState<ConverterOutputFormat>('webp');
  const [quality, setQuality] = useState<number>(88);
  const [lossless, setLossless] = useState<boolean>(false);
  const [flattenBgColor, setFlattenBgColor] = useState<string>('#ffffff');

  // Optional grid-snapped scaling
  const [enableGridScaling, setEnableGridScaling] = useState<boolean>(false);
  const [maxDimension, setMaxDimension] = useState<number>(1024);
  const [gridStep, setGridStep] = useState<GridMultiple>(
    defaultGridStep >= 8 ? defaultGridStep : 64
  );

  // Naming options
  const [filenamePrefix, setFilenamePrefix] = useState<string>('');
  const [filenameSuffix, setFilenameSuffix] = useState<string>('');

  const supportsLossyQuality =
    (outputFormat === 'jpeg' || outputFormat === 'webp' || outputFormat === 'avif') &&
    !(lossless && (outputFormat === 'webp' || outputFormat === 'avif'));
  const supportsLosslessToggle = outputFormat === 'webp' || outputFormat === 'avif';
  const requiresAlphaFlatten = outputFormat === 'jpeg' || outputFormat === 'bmp';

  const invalidateConvertedResults = () => {
    setEntries((prev) =>
      prev.map((item) => ({
        ...item,
        convertedBlob: null,
        convertedFilename: null,
        convertedDims: null,
      }))
    );
  };

  const handleFilesAdded = async (fileList: FileList | File[]) => {
    const candidates = Array.from(fileList).filter(isSupportedImageFile);
    if (candidates.length === 0) {
      setErrorMessage(
        'No supported images selected. Supported inputs: WebP, AVIF, PNG, JPEG, BMP, GIF, SVG.'
      );
      return;
    }

    setErrorMessage(null);
    setIsLoadingFiles(true);
    try {
      const nextEntries: QueueEntry[] = [];
      for (const file of candidates) {
        const decoded = await decodeImageFile(file);
        nextEntries.push({
          decoded,
          convertedBlob: null,
          convertedFilename: null,
          convertedDims: null,
        });
      }

      if (inputMode === 'single' && nextEntries.length === 1) {
        setEntries([nextEntries[0]]);
      } else {
        if (nextEntries.length > 1) {
          setInputMode('batch');
        }
        setEntries((prev) => (inputMode === 'single' ? nextEntries : [...prev, ...nextEntries]));
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to decode selected image.');
    } finally {
      setIsLoadingFiles(false);
    }
  };

  const convertEntry = async (entry: QueueEntry): Promise<QueueEntry> => {
    const dims = computeConvertedDimensions(
      entry.decoded.width,
      entry.decoded.height,
      enableGridScaling,
      maxDimension,
      gridStep
    );
    const workingCanvas = renderResampledCanvas(entry.decoded.canvas, dims.width, dims.height);
    const blob = await encodeCanvas(workingCanvas, outputFormat, {
      quality,
      lossless: outputFormat === 'png' || outputFormat === 'bmp' ? true : lossless,
      flattenBgColor,
    });
    const filename = buildRenamedFilename(
      entry.decoded.name,
      outputFormat,
      filenamePrefix,
      filenameSuffix
    );
    return {
      ...entry,
      convertedBlob: blob,
      convertedFilename: filename,
      convertedDims: dims,
    };
  };

  const handleConvertAndDownloadSingle = async (entryId: string) => {
    const target = entries.find((e) => e.decoded.id === entryId);
    if (!target) return;

    setIsConverting(true);
    setErrorMessage(null);
    setProgressLabel(`Converting ${target.decoded.name}...`);
    try {
      const updated = await convertEntry(target);
      setEntries((prev) => prev.map((item) => (item.decoded.id === entryId ? updated : item)));
      if (updated.convertedBlob && updated.convertedFilename) {
        downloadBlob(updated.convertedBlob, updated.convertedFilename);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Conversion failed.');
    } finally {
      setIsConverting(false);
      setProgressLabel(null);
    }
  };

  const handleConvertAndDownloadZip = async () => {
    if (entries.length === 0) return;

    setIsConverting(true);
    setErrorMessage(null);
    try {
      const convertedEntries: QueueEntry[] = [];
      for (let i = 0; i < entries.length; i++) {
        setProgressLabel(`Converting ${i + 1} / ${entries.length} (${outputFormat.toUpperCase()})`);
        const updated = await convertEntry(entries[i]);
        convertedEntries.push(updated);
      }
      setEntries(convertedEntries);

      setProgressLabel('Creating ZIP archive...');
      const archiveItems = convertedEntries
        .filter((e) => e.convertedBlob && e.convertedFilename)
        .map((e) => ({
          filename: e.convertedFilename!,
          blob: e.convertedBlob!,
        }));
      await downloadZipArchive(archiveItems, `graphic_toolbox_converted_${outputFormat}.zip`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Batch conversion failed.');
    } finally {
      setIsConverting(false);
      setProgressLabel(null);
    }
  };

  const activeSingleEntry = entries[0] ?? null;
  const activeSinglePreviewUrl = useMemo(
    () => (activeSingleEntry ? activeSingleEntry.decoded.canvas.toDataURL('image/png') : null),
    [activeSingleEntry]
  );
  const activePreviewOutputDims = useMemo(() => {
    if (!activeSingleEntry) return null;
    return computeConvertedDimensions(
      activeSingleEntry.decoded.width,
      activeSingleEntry.decoded.height,
      enableGridScaling,
      maxDimension,
      gridStep
    );
  }, [activeSingleEntry, enableGridScaling, maxDimension, gridStep]);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Left: File Preview / Batch Queue */}
      <div className="xl:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              Offline Image Format Converter
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Decode WebP, AVIF, PNG, JPEG, BMP, GIF, SVG · Export PNG, JPEG, WebP, AVIF, BMP locally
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
                    if (m.id === 'single' && entries.length > 1) {
                      setEntries([entries[0]]);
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
              accept="image/*,.avif,.webp,.bmp,.svg"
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
              <span>{inputMode === 'batch' ? 'Add Files' : entries.length ? 'Replace' : 'Load File'}</span>
            </button>

            {entries.length > 0 && (
              <button
                type="button"
                onClick={() => setEntries([])}
                className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 transition-colors"
                title="Clear queue"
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

        {entries.length === 0 ? (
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
            className={`mt-5 rounded-xl border-2 border-dashed p-12 text-center transition-colors ${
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
                  <FileOutput className="w-6 h-6" />
                )}
              </div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {inputMode === 'batch'
                  ? 'Drop WebP, AVIF, PNG, JPEG, BMP, GIF, or SVG files to batch convert'
                  : 'Drop an image to convert offline'}
              </h3>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Preserves original dimensions and filenames cleanly. All decoding and WASM AVIF/WebP encoding happen strictly on your device.
              </p>
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-4 py-2 text-sm font-medium rounded-lg bg-sky-600 hover:bg-sky-700 text-white transition-colors"
                >
                  {inputMode === 'batch' ? 'Select Multiple Files' : 'Choose Local File'}
                </button>
              </div>
            </div>
          </div>
        ) : inputMode === 'single' && activeSingleEntry ? (
          <div className="mt-5 space-y-4">
            <div className="checkerboard-bg rounded-xl border border-slate-200 dark:border-slate-800 p-4 flex items-center justify-center min-h-[360px]">
              <img
                src={activeSinglePreviewUrl ?? ''}
                alt={activeSingleEntry.decoded.name}
                className="max-w-full max-h-[440px] rounded border border-slate-300 dark:border-slate-700 shadow-md object-contain"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-slate-700 dark:text-slate-200 truncate max-w-[200px]">
                  {activeSingleEntry.decoded.name}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono">{activeSingleEntry.decoded.sourceFormat}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {activeSingleEntry.decoded.width}×{activeSingleEntry.decoded.height}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {formatBytes(activeSingleEntry.decoded.fileSizeBytes)}
                </span>
              </div>

              <div className="flex items-center gap-2 font-mono tabular-nums">
                <span className="text-sky-700 dark:text-sky-400">
                  → {buildRenamedFilename(activeSingleEntry.decoded.name, outputFormat, filenamePrefix, filenameSuffix)}
                </span>
                {activePreviewOutputDims && (
                  <span>
                    ({activePreviewOutputDims.width}×{activePreviewOutputDims.height})
                  </span>
                )}
                {activeSingleEntry.convertedBlob && (
                  <span className="text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
                    <Check className="w-3.5 h-3.5" />
                    {formatBytes(activeSingleEntry.convertedBlob.size)}
                  </span>
                )}
              </div>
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
            className={`mt-5 rounded-xl border-2 border-dashed p-3.5 space-y-3 transition-colors ${
              isDragOver
                ? 'border-sky-500 bg-sky-50/40 dark:bg-sky-950/20'
                : 'border-slate-300 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950/40'
            }`}
          >
            <div className="max-h-[21rem] overflow-y-auto overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-slate-900">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 px-3">Source File</th>
                    <th className="py-2.5 px-3">Dimensions</th>
                    <th className="py-2.5 px-3">Output Filename</th>
                    <th className="py-2.5 px-3 text-right">Size</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {entries.map((entry) => {
                    const targetDims = computeConvertedDimensions(
                      entry.decoded.width,
                      entry.decoded.height,
                      enableGridScaling,
                      maxDimension,
                      gridStep
                    );
                    const targetName =
                      entry.convertedFilename ??
                      buildRenamedFilename(
                        entry.decoded.name,
                        outputFormat,
                        filenamePrefix,
                        filenameSuffix
                      );
                    return (
                      <tr
                        key={entry.decoded.id}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                      >
                        <td className="py-2 px-3">
                          <div className="flex items-center gap-2.5">
                            <img
                              src={entry.decoded.thumbnailUrl}
                              alt={entry.decoded.name}
                              className="w-9 h-9 rounded object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="font-medium text-slate-900 dark:text-slate-100 truncate max-w-[170px]">
                                {entry.decoded.name}
                              </div>
                              <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                {entry.decoded.sourceFormat} · {formatBytes(entry.decoded.fileSizeBytes)}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-2 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {targetDims.width} × {targetDims.height}
                        </td>
                        <td className="py-2 px-3 font-mono text-sky-700 dark:text-sky-400 truncate max-w-[190px]">
                          {targetName}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          {entry.convertedBlob ? (
                            <span className="text-emerald-700 dark:text-emerald-400">
                              {formatBytes(entry.convertedBlob.size)}
                            </span>
                          ) : (
                            <span className="text-slate-400">Pending</span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isConverting}
                              onClick={() => void handleConvertAndDownloadSingle(entry.decoded.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors"
                            >
                              <Download className="w-3 h-3" />
                              <span>Save</span>
                            </button>
                            <button
                              type="button"
                              disabled={isConverting}
                              onClick={() =>
                                setEntries((prev) =>
                                  prev.filter((item) => item.decoded.id !== entry.decoded.id)
                                )
                              }
                              aria-label={`Remove ${entry.decoded.name}`}
                              className="p-1 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 disabled:opacity-40"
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
                Drop more images here · {entries.length} queued for{' '}
                <span className="font-mono font-medium text-slate-700 dark:text-slate-200">
                  {outputFormat.toUpperCase()}
                </span>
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

      {/* Right: Format, Quality, Alpha Flatten & Scaling Controls */}
      <div className="xl:col-span-4 space-y-5">
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Conversion Settings
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Select target format, compression, alpha handling, and naming.
            </p>
          </div>

          {/* Target Format Grid */}
          <div>
            <span className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-2">
              Target Format
            </span>
            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-2 gap-2">
              {OUTPUT_FORMATS.map((fmt) => {
                const active = outputFormat === fmt.id;
                return (
                  <button
                    key={fmt.id}
                    type="button"
                    onClick={() => {
                      setOutputFormat(fmt.id);
                      invalidateConvertedResults();
                    }}
                    className={`text-left p-2.5 rounded-lg border transition-colors ${
                      active
                        ? 'border-sky-500 bg-sky-50/70 dark:bg-sky-950/40 dark:border-sky-700'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="text-xs font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {fmt.label}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {fmt.note}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Lossless / Quality */}
          {(supportsLosslessToggle || supportsLossyQuality) && (
            <div className="space-y-3 pt-3 border-t border-slate-200 dark:border-slate-800">
              {supportsLosslessToggle && (
                <label className="flex items-center justify-between text-xs cursor-pointer">
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    Lossless {outputFormat.toUpperCase()} Encoding
                  </span>
                  <input
                    type="checkbox"
                    checked={lossless}
                    onChange={(e) => {
                      setLossless(e.target.checked);
                      invalidateConvertedResults();
                    }}
                    className="w-4 h-4 accent-sky-600 rounded"
                  />
                </label>
              )}

              {supportsLossyQuality && (
                <div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="font-medium text-slate-600 dark:text-slate-400">
                      Compression Quality
                    </span>
                    <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                      {quality}%
                    </span>
                  </div>
                  <input
                    type="range"
                    aria-label="Compression Quality"
                    min={1}
                    max={100}
                    step={1}
                    value={quality}
                    onChange={(e) => {
                      setQuality(Number(e.target.value));
                      invalidateConvertedResults();
                    }}
                    className="w-full accent-sky-600 cursor-pointer"
                  />
                </div>
              )}
            </div>
          )}

          {/* Alpha Flatten Background for JPEG / BMP */}
          {requiresAlphaFlatten && (
            <div className="space-y-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
              <span className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                Alpha Flatten Background ({outputFormat.toUpperCase()})
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setFlattenBgColor('#ffffff');
                    invalidateConvertedResults();
                  }}
                  aria-label="White background"
                  className={`w-7 h-7 rounded border bg-white ${
                    flattenBgColor.toLowerCase() === '#ffffff'
                      ? 'ring-2 ring-sky-500 border-slate-900'
                      : 'border-slate-300 dark:border-slate-700'
                  }`}
                />
                <button
                  type="button"
                  onClick={() => {
                    setFlattenBgColor('#000000');
                    invalidateConvertedResults();
                  }}
                  aria-label="Black background"
                  className={`w-7 h-7 rounded border bg-black ${
                    flattenBgColor.toLowerCase() === '#000000'
                      ? 'ring-2 ring-sky-500 border-white'
                      : 'border-slate-300 dark:border-slate-700'
                  }`}
                />
                <input
                  type="color"
                  aria-label="Custom flatten background"
                  value={flattenBgColor}
                  onChange={(e) => {
                    setFlattenBgColor(e.target.value);
                    invalidateConvertedResults();
                  }}
                  className="w-8 h-7 rounded border border-slate-300 dark:border-slate-700 cursor-pointer"
                />
                <span className="text-xs font-mono text-slate-600 dark:text-slate-300">
                  {flattenBgColor.toUpperCase()}
                </span>
              </div>
            </div>
          )}

          {/* Optional Grid-Snapped Dimension Scaling */}
          <div className="space-y-3 pt-3 border-t border-slate-200 dark:border-slate-800">
            <label className="flex items-center justify-between text-xs cursor-pointer">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Apply Grid-Snapped Max Dimension
              </span>
              <input
                type="checkbox"
                checked={enableGridScaling}
                onChange={(e) => {
                  setEnableGridScaling(e.target.checked);
                  invalidateConvertedResults();
                }}
                className="w-4 h-4 accent-sky-600 rounded"
              />
            </label>

            {enableGridScaling && (
              <div className="space-y-2.5">
                <div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="text-slate-500 dark:text-slate-400">Max Longest Edge</span>
                    <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                      {maxDimension} px
                    </span>
                  </div>
                  <input
                    type="range"
                    aria-label="Max Longest Edge"
                    min={256}
                    max={4096}
                    step={64}
                    value={maxDimension}
                    onChange={(e) => {
                      setMaxDimension(Number(e.target.value));
                      invalidateConvertedResults();
                    }}
                    className="w-full accent-sky-600 cursor-pointer"
                  />
                </div>

                <div className="grid grid-cols-5 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                  {ALIGN_STEPS.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        setGridStep(m);
                        invalidateConvertedResults();
                      }}
                      className={`py-1 text-xs font-mono tabular-nums rounded-md transition-colors ${
                        gridStep === m
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {m}px
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Batch Prefix / Suffix */}
          <div className="space-y-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <span className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Filename Affixes (Optional)
            </span>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={filenamePrefix}
                onChange={(e) => {
                  setFilenamePrefix(e.target.value);
                  invalidateConvertedResults();
                }}
                placeholder="Prefix..."
                className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
              />
              <input
                type="text"
                value={filenameSuffix}
                onChange={(e) => {
                  setFilenameSuffix(e.target.value);
                  invalidateConvertedResults();
                }}
                placeholder="Suffix..."
                className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
              />
            </div>
          </div>

          {/* Export Button */}
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
            {inputMode === 'single' ? (
              <button
                type="button"
                disabled={!activeSingleEntry || isConverting}
                onClick={() =>
                  activeSingleEntry && void handleConvertAndDownloadSingle(activeSingleEntry.decoded.id)
                }
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-medium rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-40 disabled:pointer-events-none text-white transition-colors"
              >
                {isConverting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{progressLabel ?? 'Converting...'}</span>
                  </>
                ) : (
                  <>
                    <Download className="w-4 h-4" />
                    <span>Convert & Download {outputFormat.toUpperCase()}</span>
                  </>
                )}
              </button>
            ) : (
              <button
                type="button"
                disabled={entries.length === 0 || isConverting}
                onClick={() => void handleConvertAndDownloadZip()}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-medium rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-40 disabled:pointer-events-none text-white transition-colors"
              >
                {isConverting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{progressLabel ?? 'Converting ZIP...'}</span>
                  </>
                ) : (
                  <>
                    <Archive className="w-4 h-4" />
                    <span>Download All as ZIP ({entries.length})</span>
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

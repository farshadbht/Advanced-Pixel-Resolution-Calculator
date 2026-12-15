import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  Copy,
  Grid3X3,
  Lock,
  Maximize2,
  Plus,
  RotateCcw,
  Unlock,
} from 'lucide-react';
import {
  COMMON_ASPECT_RATIOS,
  GRID_MULTIPLES,
  GridMultiple,
  PresetCategory,
  RESOLUTION_PRESETS,
  clampDimension,
  estimateBufferMb,
  getExactRatio,
  getMaxAlignmentMultiple,
  getNearestStandardRatio,
  snapToMultiple,
  solveDimensionsForMegapixels,
} from '../utils/resolutionMath';

interface ResolutionCalculatorProps {
  width: number;
  height: number;
  step: GridMultiple;
  lockRatio: boolean;
  onChangeDimensions: (width: number, height: number) => void;
  onChangeStep: (step: GridMultiple) => void;
  onToggleLockRatio: () => void;
  onSavePreset?: (name: string) => void;
  onJumpToPrep: () => void;
}

const CATEGORIES: PresetCategory[] = [
  'Flux / SDXL',
  'SD 1.5',
  'Video Gen',
  'Display & Social',
];

export const ResolutionCalculator: React.FC<ResolutionCalculatorProps> = ({
  width,
  height,
  step,
  lockRatio,
  onChangeDimensions,
  onChangeStep,
  onToggleLockRatio,
  onSavePreset,
  onJumpToPrep,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<PresetCategory>('Flux / SDXL');
  const [showSquareOverlay, setShowSquareOverlay] = useState(true);
  const [showTileGrid, setShowTileGrid] = useState(true);
  const [copiedFlag, setCopiedFlag] = useState<string | null>(null);
  const [presetNameInput, setPresetNameInput] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);

  const [draftWidth, setDraftWidth] = useState<string>(() => String(width));
  const [draftHeight, setDraftHeight] = useState<string>(() => String(height));
  const [lastEditedField, setLastEditedField] = useState<'width' | 'height'>('width');
  const [validationMessage, setValidationMessage] = useState<string | null>(null);
  const widthInputRef = useRef<HTMLInputElement | null>(null);
  const heightInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setDraftWidth(String(width));
    setDraftHeight(String(height));
    setValidationMessage(null);
  }, [width, height, step]);

  const exactRatio = useMemo(() => getExactRatio(width, height), [width, height]);
  const nearestRatio = useMemo(() => getNearestStandardRatio(width, height), [width, height]);
  const maxAlignment = useMemo(() => getMaxAlignmentMultiple(width, height), [width, height]);
  const totalPixels = width * height;
  const megapixels = totalPixels / 1_000_000;
  const memory = useMemo(() => estimateBufferMb(width, height), [width, height]);

  const isAlignedToStep = width % step === 0 && height % step === 0;

  const filteredPresets = useMemo(
    () => RESOLUTION_PRESETS.filter((p) => p.category === selectedCategory),
    [selectedCategory]
  );

  const handleDraftWidthChange = (raw: string) => {
    const cleaned = raw.replace(/[^\d]/g, '');
    setDraftWidth(cleaned);
    setLastEditedField('width');
    setValidationMessage(null);
  };

  const handleDraftHeightChange = (raw: string) => {
    const cleaned = raw.replace(/[^\d]/g, '');
    setDraftHeight(cleaned);
    setLastEditedField('height');
    setValidationMessage(null);
  };

  const handleCalculate = () => {
    const trimmedW = draftWidth.trim();
    const trimmedH = draftHeight.trim();
    const parsedW = Number(trimmedW);
    const parsedH = Number(trimmedH);
    const minAllowed = Math.max(1, step);

    if (
      trimmedW === '' ||
      trimmedH === '' ||
      !Number.isFinite(parsedW) ||
      !Number.isFinite(parsedH) ||
      parsedW < minAllowed ||
      parsedH < minAllowed
    ) {
      setValidationMessage(
        `Enter Width and Height numbers ≥ ${minAllowed} px before calculating.`
      );
      return;
    }

    const snapVal = (val: number) =>
      step <= 1 ? clampDimension(val, 1, 8192) : snapToMultiple(val, step, minAllowed, 8192);

    let nextW = snapVal(parsedW);
    let nextH = snapVal(parsedH);

    if (lockRatio && width > 0 && height > 0) {
      const ratio = width / height;
      if (lastEditedField === 'width') {
        nextW = snapVal(parsedW);
        nextH = snapVal(nextW / ratio);
      } else {
        nextH = snapVal(parsedH);
        nextW = snapVal(nextH * ratio);
      }
    }

    setValidationMessage(null);
    setDraftWidth(String(nextW));
    setDraftHeight(String(nextH));
    onChangeDimensions(nextW, nextH);
  };

  const handleInputKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement>,
    field: 'width' | 'height'
  ) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleCalculate();
      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      const targetRef = field === 'width' ? heightInputRef : widthInputRef;
      targetRef.current?.focus();
      targetRef.current?.select();
    }
  };

  const adjustWidth = (delta: number) => {
    const minAllowed = Math.max(1, step);
    const base = isAlignedToStep ? width : snapToMultiple(width, step, minAllowed, 8192);
    const nextW = clampDimension(base + delta, minAllowed, 8192);
    setValidationMessage(null);
    if (lockRatio && width > 0) {
      const ratio = height / width;
      const nextH = snapToMultiple(nextW * ratio, step, minAllowed, 8192);
      onChangeDimensions(nextW, nextH);
    } else {
      onChangeDimensions(nextW, height);
    }
  };

  const adjustHeight = (delta: number) => {
    const minAllowed = Math.max(1, step);
    const base = isAlignedToStep ? height : snapToMultiple(height, step, minAllowed, 8192);
    const nextH = clampDimension(base + delta, minAllowed, 8192);
    setValidationMessage(null);
    if (lockRatio && height > 0) {
      const ratio = width / height;
      const nextW = snapToMultiple(nextH * ratio, step, minAllowed, 8192);
      onChangeDimensions(nextW, nextH);
    } else {
      onChangeDimensions(width, nextH);
    }
  };

  const handleSwap = () => {
    setValidationMessage(null);
    onChangeDimensions(height, width);
  };

  const handleSnapBoth = () => {
    const minAllowed = Math.max(1, step);
    setValidationMessage(null);
    onChangeDimensions(
      snapToMultiple(width, step, minAllowed, 8192),
      snapToMultiple(height, step, minAllowed, 8192)
    );
  };

  const handleApplyAspect = (arW: number, arH: number) => {
    const solved = solveDimensionsForMegapixels(arW / arH, megapixels, step);
    onChangeDimensions(solved.width, solved.height);
  };

  const handleMegapixelSolve = (targetMp: number) => {
    const solved = solveDimensionsForMegapixels(width / Math.max(1, height), targetMp, step);
    onChangeDimensions(solved.width, solved.height);
  };

  const handleCopyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedFlag(id);
      window.setTimeout(() => setCopiedFlag(null), 1600);
    } catch {
      // Clipboard fallback ignored if blocked
    }
  };

  const handleQuickSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSavePreset) return;
    const fallbackName = `${nearestRatio.label} (${width}×${height})`;
    onSavePreset(presetNameInput.trim() || fallbackName);
    setPresetNameInput('');
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 1800);
  };

  // Proportional blueprint viewport geometry
  const previewGeometry = useMemo(() => {
    const boxSize = 180;
    const maxDim = Math.max(width, height, 1024);
    const scale = boxSize / maxDim;
    const rectW = Math.max(20, width * scale);
    const rectH = Math.max(20, height * scale);
    const ref1024 = 1024 * scale;
    return { boxSize, rectW, rectH, ref1024 };
  }, [width, height]);

  return (
    <div className="grid grid-cols-12 gap-5 items-start">
      {/* Left Column: Dimension Controls, Megapixel Solver, Presets */}
      <div className="col-span-7 space-y-4">
        {/* Primary Dimension Card */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Target Dimensions
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Configure pixel bounds, aspect lock, and latent grid alignment.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onToggleLockRatio}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                  lockRatio
                    ? 'bg-sky-50 border-sky-200 text-sky-700 dark:bg-sky-950/60 dark:border-sky-800 dark:text-sky-300'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                {lockRatio ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                <span>{lockRatio ? 'Ratio Locked' : 'Ratio Free'}</span>
              </button>

              <button
                type="button"
                onClick={handleSwap}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                title="Swap Width and Height"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                <span>Swap W/H</span>
              </button>

              <button
                type="button"
                onClick={() => onChangeDimensions(1024, 1024)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                title="Reset to 1024×1024"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset</span>
              </button>
            </div>
          </div>

          {/* Compact Width, Height & Calculate Row */}
          <div className="pt-3">
            <div className="flex items-end gap-3">
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label
                    htmlFor="calc-width-input"
                    className="text-xs font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap"
                  >
                    Width (px)
                  </label>
                  <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    {width % step === 0 ? `÷${step} aligned` : `offset ${width % step}px`}
                  </span>
                </div>
                <div className="flex items-stretch gap-1">
                  <button
                    type="button"
                    onClick={() => adjustWidth(-step)}
                    className="px-2 py-1.5 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
                  >
                    −{step}
                  </button>
                  <input
                    ref={widthInputRef}
                    id="calc-width-input"
                    type="text"
                    inputMode="numeric"
                    value={draftWidth}
                    onChange={(e) => handleDraftWidthChange(e.target.value)}
                    onKeyDown={(e) => handleInputKeyDown(e, 'width')}
                    className="w-24 flex-1 min-w-0 px-2.5 py-1.5 text-center text-sm font-mono font-semibold tabular-nums rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                  <button
                    type="button"
                    onClick={() => adjustWidth(step)}
                    className="px-2 py-1.5 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
                  >
                    +{step}
                  </button>
                </div>
              </div>

              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label
                    htmlFor="calc-height-input"
                    className="text-xs font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap"
                  >
                    Height (px)
                  </label>
                  <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    {height % step === 0 ? `÷${step} aligned` : `offset ${height % step}px`}
                  </span>
                </div>
                <div className="flex items-stretch gap-1">
                  <button
                    type="button"
                    onClick={() => adjustHeight(-step)}
                    className="px-2 py-1.5 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
                  >
                    −{step}
                  </button>
                  <input
                    ref={heightInputRef}
                    id="calc-height-input"
                    type="text"
                    inputMode="numeric"
                    value={draftHeight}
                    onChange={(e) => handleDraftHeightChange(e.target.value)}
                    onKeyDown={(e) => handleInputKeyDown(e, 'height')}
                    className="w-24 flex-1 min-w-0 px-2.5 py-1.5 text-center text-sm font-mono font-semibold tabular-nums rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                  <button
                    type="button"
                    onClick={() => adjustHeight(step)}
                    className="px-2 py-1.5 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
                  >
                    +{step}
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={handleCalculate}
                className="shrink-0 h-[34px] inline-flex items-center justify-center px-4 text-xs font-semibold rounded-lg bg-sky-600 hover:bg-sky-700 text-white transition-colors whitespace-nowrap"
              >
                Calculate
              </button>
            </div>

            {validationMessage && (
              <p className="mt-2 text-xs font-medium text-amber-700 dark:text-amber-400">
                {validationMessage}
              </p>
            )}
          </div>

          {/* Grid Step Multiple Selector & Aspect Ratio Bar */}
          <div className="grid grid-cols-2 gap-4 pt-3 mt-3 border-t border-slate-200 dark:border-slate-800">
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  Grid Divisibility Step
                </span>
                {!isAlignedToStep && (
                  <button
                    type="button"
                    onClick={handleSnapBoth}
                    className="text-xs font-medium text-amber-700 dark:text-amber-400 hover:underline whitespace-nowrap"
                  >
                    Snap to ÷{step}
                  </button>
                )}
              </div>
              <div className="grid grid-cols-6 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                {GRID_MULTIPLES.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      const minAllowed = Math.max(1, m);
                      setValidationMessage(null);
                      onChangeStep(m);
                      onChangeDimensions(
                        snapToMultiple(width, m, minAllowed, 8192),
                        snapToMultiple(height, m, minAllowed, 8192)
                      );
                    }}
                    className={`py-1.5 text-xs font-mono font-medium tabular-nums rounded-md transition-colors whitespace-nowrap ${
                      step === m
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {m}px
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  Target Megapixel Solver
                </span>
                <span className="text-xs font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {megapixels.toFixed(2)} MP
                </span>
              </div>
              <div className="flex items-center gap-3">
                <input
                  type="range"
                  aria-label="Target Megapixels"
                  min={0.25}
                  max={4.5}
                  step={0.05}
                  value={Math.min(4.5, Math.max(0.25, Number(megapixels.toFixed(2))))}
                  onChange={(e) => handleMegapixelSolve(Number(e.target.value))}
                  className="flex-1 accent-sky-600 cursor-pointer"
                />
                <div className="flex items-center gap-1">
                  {[0.26, 1.0, 2.0, 4.0].map((mp) => (
                    <button
                      key={mp}
                      type="button"
                      onClick={() => handleMegapixelSolve(mp)}
                      className="px-2 py-1 text-xs font-mono tabular-nums rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                    >
                      {mp === 0.26 ? '.26' : `${mp}`}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Quick Aspect Ratios */}
          <div className="pt-3 mt-3 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Reframe at Current Megapixel Budget ({megapixels.toFixed(2)} MP)
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Nearest: {nearestRatio.label} ({nearestRatio.deltaPct.toFixed(2)}% delta)
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {COMMON_ASPECT_RATIOS.map((ar) => {
                const isCurrent =
                  Math.abs(width / height - ar.w / ar.h) / (ar.w / ar.h) < 0.025;
                return (
                  <button
                    key={ar.label}
                    type="button"
                    onClick={() => handleApplyAspect(ar.w, ar.h)}
                    className={`px-2.5 py-1 text-xs font-mono tabular-nums rounded-lg border transition-colors whitespace-nowrap ${
                      isCurrent
                        ? 'bg-sky-600 border-sky-600 text-white'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100 dark:bg-slate-800/70 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    {ar.label}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Workflow Presets */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Workflow Resolution Presets
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Native training buckets and standard output frames.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    selectedCategory === cat
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-4 gap-2.5 pt-3">
            {filteredPresets.map((preset) => {
              const active = width === preset.width && height === preset.height;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onChangeDimensions(preset.width, preset.height)}
                  className={`text-left p-2.5 rounded-lg border transition-colors ${
                    active
                      ? 'border-sky-500 bg-sky-50/70 dark:bg-sky-950/40 dark:border-sky-700'
                      : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-slate-50/50 dark:bg-slate-950/40'
                  }`}
                >
                  <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                    {preset.label}
                  </div>
                  <div className="text-sm font-mono font-semibold tabular-nums text-sky-700 dark:text-sky-400 mt-0.5">
                    {preset.width} × {preset.height}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    {preset.note}
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      </div>

      {/* Right Column: Visual Blueprint, Technical Readout, Save & Actions */}
      <div className="col-span-5 space-y-4">
        {/* Visual Aspect Blueprint */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Frame Blueprint
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Proportional footprint vs. 1024×1024 base square
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowTileGrid((v) => !v)}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                  showTileGrid
                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                    : 'bg-white text-slate-600 border-slate-200 dark:bg-slate-900 dark:text-slate-400 dark:border-slate-700'
                }`}
              >
                <Grid3X3 className="w-3.5 h-3.5" />
                <span>Thirds</span>
              </button>
              <button
                type="button"
                onClick={() => setShowSquareOverlay((v) => !v)}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                  showSquareOverlay
                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                    : 'bg-white text-slate-600 border-slate-200 dark:bg-slate-900 dark:text-slate-400 dark:border-slate-700'
                }`}
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span>1K Ref</span>
              </button>
            </div>
          </div>

          <div className="mt-3 flex flex-col items-center justify-center rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3 h-[212px]">
            <div
              className="relative flex items-center justify-center"
              style={{
                width: `${previewGeometry.boxSize}px`,
                height: `${previewGeometry.boxSize}px`,
              }}
            >
              {showSquareOverlay && (
                <div
                  className="absolute border border-dashed border-slate-400/70 dark:border-slate-600 pointer-events-none"
                  style={{
                    width: `${previewGeometry.ref1024}px`,
                    height: `${previewGeometry.ref1024}px`,
                  }}
                >
                  <span className="absolute -top-4 left-0 text-[10px] font-mono text-slate-500 dark:text-slate-400">
                    1024²
                  </span>
                </div>
              )}

              <div
                className="relative bg-sky-500/10 dark:bg-sky-400/10 border-2 border-sky-600 dark:border-sky-400 flex items-center justify-center transition-all duration-150"
                style={{
                  width: `${previewGeometry.rectW}px`,
                  height: `${previewGeometry.rectH}px`,
                }}
              >
                {showTileGrid && (
                  <>
                    <div className="absolute inset-y-0 left-1/3 w-px bg-sky-600/25 dark:bg-sky-400/25" />
                    <div className="absolute inset-y-0 left-2/3 w-px bg-sky-600/25 dark:bg-sky-400/25" />
                    <div className="absolute inset-x-0 top-1/3 h-px bg-sky-600/25 dark:bg-sky-400/25" />
                    <div className="absolute inset-x-0 top-2/3 h-px bg-sky-600/25 dark:bg-sky-400/25" />
                  </>
                )}
                <div className="text-center px-2">
                  <div className="text-xs font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {width} × {height}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    {nearestRatio.label} · {megapixels.toFixed(2)} MP
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Technical Metrics Readout */}
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 pt-3 mt-3 border-t border-slate-200 dark:border-slate-800 text-xs">
            <div>
              <dt className="text-[11px] text-slate-500 dark:text-slate-400">Total Pixel Count</dt>
              <dd className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                {totalPixels.toLocaleString()} px
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-slate-500 dark:text-slate-400">Exact / Decimal Ratio</dt>
              <dd className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                {exactRatio.w}:{exactRatio.h} ({exactRatio.decimal.toFixed(3)})
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-slate-500 dark:text-slate-400">VAE Latent Grid (÷8)</dt>
              <dd className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                {(width / 8).toFixed(width % 8 === 0 ? 0 : 1)} ×{' '}
                {(height / 8).toFixed(height % 8 === 0 ? 0 : 1)}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-slate-500 dark:text-slate-400">Patch Grid (÷16)</dt>
              <dd className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                {(width / 16).toFixed(width % 16 === 0 ? 0 : 1)} ×{' '}
                {(height / 16).toFixed(height % 16 === 0 ? 0 : 1)}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-slate-500 dark:text-slate-400">Alignment Check</dt>
              <dd
                className={`font-mono font-medium tabular-nums ${
                  maxAlignment >= 64
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : maxAlignment >= 16
                    ? 'text-sky-700 dark:text-sky-400'
                    : 'text-amber-700 dark:text-amber-400'
                }`}
              >
                {maxAlignment >= 8 ? `Divisible by ${maxAlignment}` : `Unaligned (÷${maxAlignment})`}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-slate-500 dark:text-slate-400">RGBA / FP16 Buffer</dt>
              <dd className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                {memory.rgba8Mb.toFixed(1)} MB / {memory.fp16LatentMb.toFixed(2)} MB
              </dd>
            </div>
          </dl>

          {/* Quick Copy & Workflow Actions */}
          <div className="pt-3 mt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => handleCopyText('dims', `${width}x${height}`)}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
              >
                {copiedFlag === 'dims' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedFlag === 'dims' ? 'Copied!' : `${width}x${height}`}</span>
              </button>

              <button
                type="button"
                onClick={() => handleCopyText('cli', `--width ${width} --height ${height}`)}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
              >
                {copiedFlag === 'cli' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedFlag === 'cli' ? 'Copied CLI' : '--width --height'}</span>
              </button>
            </div>

            {onSavePreset && (
              <form onSubmit={handleQuickSave} className="flex items-center gap-2">
                <input
                  type="text"
                  value={presetNameInput}
                  onChange={(e) => setPresetNameInput(e.target.value)}
                  placeholder={`Preset label (e.g. Character ${width}×${height})`}
                  className="flex-1 min-w-0 px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white transition-colors whitespace-nowrap shrink-0"
                >
                  {savedNotice ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                  <span>{savedNotice ? 'Saved' : 'Save'}</span>
                </button>
              </form>
            )}

            <button
              type="button"
              onClick={onJumpToPrep}
              className="w-full py-2 px-4 text-xs font-medium rounded-lg bg-sky-600 hover:bg-sky-700 text-white transition-colors"
            >
              Prepare Reference Image at {width} × {height}
            </button>
          </div>
        </section>
      </div>
    </div>
  );
};

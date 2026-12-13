import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Moon, Sun } from 'lucide-react';
import { ResolutionCalculator } from './components/ResolutionCalculator';
import { ReferenceImageStudio } from './components/ReferenceImageStudio';
import { ScaleMatrixView } from './components/ScaleMatrixView';
import { SavedPresetsView } from './components/SavedPresetsView';
import {
  GridMultiple,
  SavedResolution,
  getMaxAlignmentMultiple,
  getNearestStandardRatio,
} from './utils/resolutionMath';

type ActiveTab = 'calculator' | 'reference' | 'matrix' | 'saved';

const STORAGE_PRESETS_KEY = 'aprc_lite_saved_presets_v1';
const STORAGE_STATE_KEY = 'aprc_lite_workspace_state_v1';
const STORAGE_THEME_KEY = 'aprc_lite_theme_v1';

function loadSavedPresets(): SavedResolution[] {
  try {
    const raw = localStorage.getItem(STORAGE_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadInitialDimensions(): { width: number; height: number; step: GridMultiple } {
  try {
    const raw = localStorage.getItem(STORAGE_STATE_KEY);
    if (!raw) return { width: 1024, height: 1024, step: 64 };
    const parsed = JSON.parse(raw);
    return {
      width: typeof parsed.width === 'number' ? parsed.width : 1024,
      height: typeof parsed.height === 'number' ? parsed.height : 1024,
      step: [1, 8, 16, 32, 64, 128].includes(parsed.step) ? parsed.step : 64,
    };
  } catch {
    return { width: 1024, height: 1024, step: 64 };
  }
}

export function App() {
  const initialDims = useMemo(() => loadInitialDimensions(), []);
  const [activeTab, setActiveTab] = useState<ActiveTab>('calculator');
  const [width, setWidth] = useState<number>(initialDims.width);
  const [height, setHeight] = useState<number>(initialDims.height);
  const [step, setStep] = useState<GridMultiple>(initialDims.step);
  const [lockRatio, setLockRatio] = useState<boolean>(false);
  const [savedPresets, setSavedPresets] = useState<SavedResolution[]>(() => loadSavedPresets());
  const [copiedHeader, setCopiedHeader] = useState(false);

  const [isDark, setIsDark] = useState<boolean>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_THEME_KEY);
      if (stored === 'dark') return true;
      if (stored === 'light') return false;
      return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem(STORAGE_THEME_KEY, isDark ? 'dark' : 'light');
    } catch {
      // Ignore storage error
    }
  }, [isDark]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_STATE_KEY, JSON.stringify({ width, height, step }));
    } catch {
      // Ignore storage error
    }
  }, [width, height, step]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_PRESETS_KEY, JSON.stringify(savedPresets));
    } catch {
      // Ignore storage error
    }
  }, [savedPresets]);

  const handleChangeDimensions = (nextW: number, nextH: number) => {
    setWidth(nextW);
    setHeight(nextH);
  };

  const handleSavePreset = (name: string) => {
    const entry: SavedResolution = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name,
      width,
      height,
      step,
      createdAt: Date.now(),
    };
    setSavedPresets((prev) => [entry, ...prev]);
  };

  const handleDeletePreset = (id: string) => {
    setSavedPresets((prev) => prev.filter((p) => p.id !== id));
  };

  const handleCopyHeaderDims = async () => {
    try {
      await navigator.clipboard.writeText(`${width}x${height}`);
      setCopiedHeader(true);
      window.setTimeout(() => setCopiedHeader(false), 1500);
    } catch {
      // Ignore clipboard failure
    }
  };

  const megapixels = ((width * height) / 1_000_000).toFixed(2);
  const nearestRatio = getNearestStandardRatio(width, height).label;
  const maxAlign = getMaxAlignmentMultiple(width, height);

  const navItems: { id: ActiveTab; label: string }[] = [
    { id: 'calculator', label: 'Calculator' },
    { id: 'reference', label: 'Reference Prep' },
    { id: 'matrix', label: 'Scale Matrix' },
    { id: 'saved', label: `Saved (${savedPresets.length})` },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 transition-colors">
      {/* Strict 3-Zone Top Bar */}
      <header className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-[1320px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Brand Title */}
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('calculator');
            }}
            className="text-sm sm:text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0"
          >
            Advanced-Pixel-Resolution-Calculator (lite)
          </a>

          {/* Zone 2: Single-line Nav Links */}
          <nav className="hidden md:flex items-center gap-6" aria-label="Primary Workspace">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`py-1 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'border-sky-600 text-slate-900 dark:border-sky-400 dark:text-slate-100'
                      : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 Primary CTA */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={handleCopyHeaderDims}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-mono font-semibold tabular-nums rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white transition-colors whitespace-nowrap shrink-0"
            >
              {copiedHeader ? (
                <Check className="w-3.5 h-3.5 text-emerald-400 dark:text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedHeader ? 'Copied' : `${width}×${height}`}</span>
            </button>
          </div>
        </div>

        {/* Mobile Navigation Strip */}
        <div className="md:hidden border-t border-slate-200 dark:border-slate-800 px-4 py-2 flex items-center gap-2 overflow-x-auto">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </header>

      {/* Main Workspace */}
      <main className="flex-1 w-full max-w-[1320px] mx-auto px-4 sm:px-6 py-6 space-y-6">
        {/* Workspace Toolbar & Unboxed Live Readout */}
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2.5 text-xs sm:text-sm text-slate-600 dark:text-slate-400">
            <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {width} × {height} px
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{megapixels} MP</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{nearestRatio}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              Latents {(width / 8).toFixed(width % 8 === 0 ? 0 : 1)}×
              {(height / 8).toFixed(height % 8 === 0 ? 0 : 1)}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {maxAlign >= 8 ? `÷${maxAlign} aligned` : 'Unaligned'}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setIsDark((d) => !d)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            <span>{isDark ? 'Light Theme' : 'Dark Theme'}</span>
          </button>
        </div>

        {activeTab === 'calculator' && (
          <ResolutionCalculator
            width={width}
            height={height}
            step={step}
            lockRatio={lockRatio}
            onChangeDimensions={handleChangeDimensions}
            onChangeStep={setStep}
            onToggleLockRatio={() => setLockRatio((v) => !v)}
            onSavePreset={handleSavePreset}
            onJumpToPrep={() => setActiveTab('reference')}
          />
        )}

        {activeTab === 'reference' && (
          <ReferenceImageStudio
            targetWidth={width}
            targetHeight={height}
            step={step}
            onApplyDimensions={handleChangeDimensions}
          />
        )}

        {activeTab === 'matrix' && (
          <ScaleMatrixView
            width={width}
            height={height}
            step={step}
            onApplyDimensions={(w, h) => {
              handleChangeDimensions(w, h);
            }}
          />
        )}

        {activeTab === 'saved' && (
          <SavedPresetsView
            presets={savedPresets}
            currentWidth={width}
            currentHeight={height}
            currentStep={step}
            onSaveCurrent={handleSavePreset}
            onApplyPreset={(preset) => {
              setStep(preset.step);
              handleChangeDimensions(preset.width, preset.height);
              setActiveTab('calculator');
            }}
            onDeletePreset={handleDeletePreset}
          />
        )}
      </main>

      <footer className="border-t border-slate-200 dark:border-slate-800 py-4 px-4 sm:px-6 text-xs text-slate-500 dark:text-slate-400">
        <div className="max-w-[1320px] mx-auto flex flex-wrap items-center justify-between gap-2">
          <span>Advanced-Pixel-Resolution-Calculator (lite) · Offline Utility</span>
          <span>All image processing runs locally via HTML5 Canvas</span>
        </div>
      </footer>
    </div>
  );
}

export default App;

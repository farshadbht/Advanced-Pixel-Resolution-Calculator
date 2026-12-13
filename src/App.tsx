import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Minus, Moon, Sun, X } from 'lucide-react';
import { SplashScreen } from './components/SplashScreen';
import { ResolutionCalculator } from './components/ResolutionCalculator';
import { ReferenceImageStudio } from './components/ReferenceImageStudio';
import { CropResizeStudio } from './components/CropResizeStudio';
import { FormatConverterStudio } from './components/FormatConverterStudio';
import {
  GridMultiple,
  getMaxAlignmentMultiple,
  getNearestStandardRatio,
} from './utils/resolutionMath';

type ActiveTab = 'calculator' | 'reference' | 'crop-resize' | 'converter';

const STORAGE_STATE_KEY = 'graphic_toolbox_workspace_state_v1';
const STORAGE_THEME_KEY = 'graphic_toolbox_theme_v1';
const STORAGE_SCALE_KEY = 'graphic_toolbox_scale_v1';

const BASE_WINDOW_WIDTH = 1320;
const BASE_WINDOW_HEIGHT = 800;
const UI_SCALE_LEVELS = [50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300] as const;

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

function loadInitialScale(): number {
  try {
    const raw = Number(localStorage.getItem(STORAGE_SCALE_KEY));
    if (Number.isFinite(raw) && raw >= 50 && raw <= 300) {
      return raw;
    }
    return 100;
  } catch {
    return 100;
  }
}

export function App() {
  const initialDims = useMemo(() => loadInitialDimensions(), []);
  const isElectronDesktop = Boolean(window.graphicToolboxDesktop?.isDesktop);
  const shellRef = useRef<HTMLDivElement | null>(null);

  // In Electron, the standalone frameless splash window already ran for 3s while main was hidden.
  // In browser-only preview, show the matching 3s SplashScreen component on initial load.
  const [showSplash, setShowSplash] = useState<boolean>(() => !isElectronDesktop);
  const [isWebMinimized, setIsWebMinimized] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<ActiveTab>('calculator');
  const [width, setWidth] = useState<number>(initialDims.width);
  const [height, setHeight] = useState<number>(initialDims.height);
  const [step, setStep] = useState<GridMultiple>(initialDims.step);
  const [lockRatio, setLockRatio] = useState<boolean>(false);
  const [copiedHeader, setCopiedHeader] = useState(false);
  const [uiScale, setUiScale] = useState<number>(() => loadInitialScale());
  const [shellHeight, setShellHeight] = useState<number>(BASE_WINDOW_HEIGHT);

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
    window.graphicToolboxDesktop?.setThemePreference(isDark ? 'dark' : 'light');
    try {
      localStorage.setItem(STORAGE_THEME_KEY, isDark ? 'dark' : 'light');
    } catch {
      // Ignore storage error
    }
  }, [isDark]);

  useEffect(() => {
    const clamped = Math.max(50, Math.min(300, uiScale));
    document.documentElement.style.fontSize = '';
    if (isElectronDesktop) {
      document.documentElement.style.overflow = 'hidden';
      document.body.style.overflow = 'hidden';
    }
    if (window.graphicToolboxDesktop?.setWindowScale) {
      window.graphicToolboxDesktop.setWindowScale(clamped);
    } else if (window.graphicToolboxDesktop?.setZoomFactor) {
      window.graphicToolboxDesktop.setZoomFactor(clamped / 100);
    }
    try {
      localStorage.setItem(STORAGE_SCALE_KEY, String(clamped));
    } catch {
      // Ignore storage error
    }
  }, [uiScale, isElectronDesktop]);

  useEffect(() => {
    if (isElectronDesktop || !shellRef.current || typeof ResizeObserver === 'undefined') return;
    const node = shellRef.current;
    const update = () => {
      setShellHeight(Math.max(BASE_WINDOW_HEIGHT, node.offsetHeight));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, [isElectronDesktop, showSplash, activeTab, isWebMinimized]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_STATE_KEY, JSON.stringify({ width, height, step }));
    } catch {
      // Ignore storage error
    }
  }, [width, height, step]);

  const handleChangeDimensions = (nextW: number, nextH: number) => {
    setWidth(nextW);
    setHeight(nextH);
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

  const handleMinimizeWindow = () => {
    if (window.graphicToolboxDesktop?.isDesktop) {
      window.graphicToolboxDesktop.minimize();
    } else {
      setIsWebMinimized((prev) => !prev);
    }
  };

  const handleCloseWindow = () => {
    if (window.graphicToolboxDesktop?.isDesktop) {
      window.graphicToolboxDesktop.close();
    } else {
      setShowSplash(true);
    }
  };

  if (showSplash) {
    return <SplashScreen onComplete={() => setShowSplash(false)} />;
  }

  const megapixels = ((width * height) / 1_000_000).toFixed(2);
  const nearestRatio = getNearestStandardRatio(width, height).label;
  const maxAlign = getMaxAlignmentMultiple(width, height);
  const scaleFactor = Math.max(50, Math.min(300, uiScale)) / 100;

  const navItems: { id: ActiveTab; label: string }[] = [
    { id: 'calculator', label: 'Calculator' },
    { id: 'reference', label: 'Reference Prep' },
    { id: 'crop-resize', label: 'Crop/Resize' },
    { id: 'converter', label: 'Converter' },
  ];

  const appShell = (
    <div
      ref={shellRef}
      style={
        isElectronDesktop
          ? undefined
          : {
              width: `${BASE_WINDOW_WIDTH}px`,
              height: `${BASE_WINDOW_HEIGHT}px`,
              transform: `scale(${scaleFactor})`,
              transformOrigin: 'top left',
            }
      }
      className={
        isElectronDesktop
          ? 'w-screen h-screen overflow-hidden flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 transition-colors border border-slate-200 dark:border-slate-800'
          : 'overflow-hidden flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 transition-colors border border-slate-200 dark:border-slate-800 shadow-lg'
      }
    >
      {/* Custom Frameless Draggable Header Bar (Locked single-row layout) */}
      <header className="app-drag-region shrink-0 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 select-none">
        <div className="w-full px-5 h-12 flex items-center justify-between gap-4">
          {/* Left: App Icon + Brand Title */}
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('calculator');
            }}
            className="app-no-drag inline-flex items-center gap-2.5 min-w-0 shrink-0"
          >
            <img
              src="./icon.png"
              alt=""
              className="w-6 h-6 rounded-md border border-slate-200 dark:border-slate-700 shrink-0"
            />
            <span className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
              Graphic Toolbox
            </span>
          </a>

          {/* Center: Single-line Navigation Tabs (Always locked in header) */}
          <nav className="app-no-drag flex items-center gap-6 shrink-0" aria-label="Primary Workspace">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setIsWebMinimized(false);
                    setActiveTab(item.id);
                  }}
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

          {/* Right: Copy Readout, UI Scale (50%-300%), Theme Toggle, Minimize & Close */}
          <div className="app-no-drag flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleCopyHeaderDims}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono font-semibold tabular-nums rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white transition-colors whitespace-nowrap shrink-0"
              title="Copy active dimensions"
            >
              {copiedHeader ? (
                <Check className="w-3.5 h-3.5 text-emerald-400 dark:text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedHeader ? 'Copied' : `${width}×${height}`}</span>
            </button>

            {/* UI Scale Control (50% to 300%, 100% base) */}
            <label className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 shrink-0">
              <span className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                Scale
              </span>
              <select
                aria-label="UI Scale"
                value={uiScale}
                onChange={(e) => setUiScale(Number(e.target.value))}
                className="bg-transparent text-xs font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none cursor-pointer"
              >
                {UI_SCALE_LEVELS.map((pct) => (
                  <option key={pct} value={pct} className="bg-white dark:bg-slate-900">
                    {pct}%
                  </option>
                ))}
              </select>
            </label>

            {/* Dark / Light Theme Toggle right next to UI Scale */}
            <button
              type="button"
              onClick={() => setIsDark((d) => !d)}
              aria-label={isDark ? 'Switch to Light Theme' : 'Switch to Dark Theme'}
              title={isDark ? 'Switch to Light Theme' : 'Switch to Dark Theme'}
              className="inline-flex items-center justify-center p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
            >
              {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>

            <div className="w-px h-4 bg-slate-200 dark:bg-slate-700 mx-0.5 shrink-0" />

            {/* Top-Right Window Controls: Minimize & Close */}
            <button
              type="button"
              onClick={handleMinimizeWindow}
              aria-label="Minimize window"
              title="Minimize"
              className="inline-flex items-center justify-center p-1.5 rounded-lg text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 transition-colors shrink-0"
            >
              <Minus className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleCloseWindow}
              aria-label="Close window"
              title="Close"
              className="inline-flex items-center justify-center p-1.5 rounded-lg text-slate-600 dark:text-slate-400 hover:bg-rose-600 hover:text-white transition-colors shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Workspace */}
      {!isWebMinimized ? (
        <main className="flex-1 min-h-0 w-full px-5 py-3.5 space-y-3.5 overflow-hidden">
          {/* Unboxed Active Dimension Status Line */}
          <div className="flex items-center justify-between gap-3 pb-2.5 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2.5 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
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

          {activeTab === 'crop-resize' && (
            <CropResizeStudio
              calculatorWidth={width}
              calculatorHeight={height}
              calculatorStep={step}
            />
          )}

          {activeTab === 'converter' && (
            <FormatConverterStudio defaultGridStep={step} />
          )}
        </main>
      ) : (
        <main className="flex-1 flex items-center justify-center p-6">
          <button
            type="button"
            onClick={() => setIsWebMinimized(false)}
            className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            Restore Graphic Toolbox Workspace
          </button>
        </main>
      )}

      <footer className="shrink-0 border-t border-slate-200 dark:border-slate-800 py-2 px-5 text-xs text-slate-500 dark:text-slate-400">
        <div className="w-full flex items-center justify-between gap-2">
          <span>Graphic Toolbox · Offline Utility</span>
          <span>designed by : Kasra Eskandari</span>
        </div>
      </footer>
    </div>
  );

  if (isElectronDesktop) {
    return appShell;
  }

  return (
    <div className="min-h-screen w-full overflow-auto bg-slate-100 dark:bg-slate-950">
      <div
        className="mx-auto"
        style={{
          width: `${Math.round(BASE_WINDOW_WIDTH * scaleFactor)}px`,
          height: `${Math.ceil(shellHeight * scaleFactor)}px`,
        }}
      >
        {appShell}
      </div>
    </div>
  );
}

export default App;

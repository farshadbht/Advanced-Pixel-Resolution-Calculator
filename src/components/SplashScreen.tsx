import React, { useEffect, useState } from 'react';

interface SplashScreenProps {
  onComplete: () => void;
}

const SPLASH_DURATION_MS = 3000;

export const SplashScreen: React.FC<SplashScreenProps> = ({ onComplete }) => {
  const [progress, setProgress] = useState<number>(1);
  const [isFadingOut, setIsFadingOut] = useState<boolean>(false);

  useEffect(() => {
    let rafId = 0;
    let finishTimer = 0;
    const startTime = performance.now();

    const step = (now: number) => {
      const elapsed = now - startTime;
      const ratio = Math.min(1, elapsed / SPLASH_DURATION_MS);
      const nextValue = Math.max(1, Math.min(100, Math.round(1 + ratio * 99)));
      setProgress(nextValue);

      if (ratio < 1) {
        rafId = window.requestAnimationFrame(step);
      } else {
        setProgress(100);
        setIsFadingOut(true);
        finishTimer = window.setTimeout(onComplete, 180);
      }
    };

    rafId = window.requestAnimationFrame(step);

    return () => {
      window.cancelAnimationFrame(rafId);
      if (finishTimer) window.clearTimeout(finishTimer);
    };
  }, [onComplete]);

  return (
    <div
      className={`min-h-screen w-full flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 px-4 transition-opacity duration-200 ${
        isFadingOut ? 'opacity-0' : 'opacity-100'
      }`}
    >
      <div
        role="dialog"
        aria-label="Graphic Toolbox Startup"
        className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6"
      >
        <div className="flex items-center gap-4">
          <img
            src="./icon.png"
            alt="Graphic Toolbox"
            className="w-12 h-12 rounded-xl border border-slate-200 dark:border-slate-800 shrink-0"
          />
          <div className="min-w-0">
            <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Graphic Toolbox
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              designed by : Kasra Eskandari
            </p>
          </div>
        </div>

        <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-500 dark:text-slate-400">
              Initializing local workspace
            </span>
            <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {progress}%
            </span>
          </div>

          <div
            role="progressbar"
            aria-valuenow={progress}
            aria-valuemin={1}
            aria-valuemax={100}
            className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden"
          >
            <div
              className="h-full bg-sky-600 dark:bg-sky-500 rounded-full transition-none"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
      </div>
    </div>
  );
};

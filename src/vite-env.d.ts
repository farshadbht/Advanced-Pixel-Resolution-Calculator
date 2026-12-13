/// <reference types="vite/client" />

interface GraphicToolboxDesktopBridge {
  isDesktop: boolean;
  minimize: () => void;
  close: () => void;
  setThemePreference: (theme: 'dark' | 'light') => void;
  getZoomFactor: () => number;
  setZoomFactor: (factor: number) => void;
  setWindowScale: (percent: number) => void;
}

interface Window {
  graphicToolboxDesktop?: GraphicToolboxDesktopBridge;
}

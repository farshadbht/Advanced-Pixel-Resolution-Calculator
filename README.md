# Graphic Toolbox

An offline desktop and web utility for planning image dimensions, preparing reference images, batch cropping/resizing, and converting image formats (including WebP and AVIF) locally.

## Local Development

```bash
npm install
npm run dev
```

## Build Windows Installer (`.exe`)

GitHub Actions automatically builds both the NSIS setup installer and a portable `.exe` on every push to `main`/`master` or `v*` tag. To build locally on Windows:

```bash
npm run build:win
```

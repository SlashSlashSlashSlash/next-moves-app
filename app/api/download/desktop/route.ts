import { promises as fs } from 'node:fs';
import path from 'node:path';
import { NextRequest, NextResponse } from 'next/server';
import { buildZipArchive } from '@/lib/zip-builder';

const FALLBACK_ORIGIN = 'https://ais-dev-gtxjxicjcqbwmgsfnu525m-881949910563.europe-west2.run.app';

function resolveSafeOrigin(req: NextRequest): string {
  const queryOrigin = req.nextUrl.searchParams.get('origin');
  if (queryOrigin && /^https?:\/\/[a-zA-Z0-9.-]+(:\d+)?$/.test(queryOrigin.trim())) {
    return queryOrigin.trim();
  }
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
  const proto = req.headers.get('x-forwarded-proto') || 'https';
  if (host && !host.includes('0.0.0.0')) {
    return `${proto}://${host}`;
  }
  return FALLBACK_ORIGIN;
}

export async function GET(req: NextRequest) {
  const target = req.nextUrl.searchParams.get('target') || 'electron-pc';
  const appOrigin = resolveSafeOrigin(req);

  if (target === 'mobile-offline') {
    const mobileHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-status-bar-style" content="default" />
  <meta name="apple-mobile-web-app-title" content="Next Moves" />
  <meta name="theme-color" content="#1D3557" />
  <title>Next Moves — Mobile App Companion</title>
  <style>
    body {
      margin: 0;
      font-family: Georgia, "Times New Roman", serif;
      background: #EFECE4;
      color: #141517;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
      box-sizing: border-box;
    }
    .card {
      max-width: 440px;
      width: 100%;
      background: #FAF8F3;
      border: 1px solid #DED8CA;
      padding: 28px 24px;
      text-align: center;
    }
    .eyebrow {
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.18em;
      color: #1D3557;
      margin: 0 0 8px;
    }
    h1 {
      font-size: 28px;
      margin: 0 0 10px;
      font-weight: 500;
    }
    p {
      font-size: 14px;
      line-height: 1.6;
      color: #4A4945;
      margin: 0 0 18px;
    }
    .btn {
      display: block;
      width: 100%;
      box-sizing: border-box;
      padding: 12px 16px;
      background: #1D3557;
      color: #FAF8F3;
      text-decoration: none;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 13px;
      letter-spacing: 0.04em;
      border: 1px solid #1D3557;
      margin-bottom: 12px;
    }
    .steps {
      text-align: left;
      background: #F4F0E6;
      border: 1px solid #DED8CA;
      padding: 14px;
      font-size: 12px;
      line-height: 1.55;
      color: #2C2D30;
    }
    .steps strong { color: #141517; }
    .lock {
      margin-top: 14px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      color: #6B6860;
    }
  </style>
</head>
<body>
  <main class="card">
    <p class="eyebrow">World Dispatch · Mobile Edition</p>
    <h1>Next Moves</h1>
    <p>Launch the live anticipatory world dispatch &amp; real-time graph desk in mobile standalone mode, or pin directly to your phone home screen.</p>
    <a class="btn" href="${appOrigin}">Open Live Next Moves Desk &rarr;</a>
    <div class="steps">
      <strong>iPhone / iPad (Safari):</strong> Open the live link above, tap <em>Share</em>, then tap <strong>Add to Home Screen</strong> for a full-screen standalone mobile app.<br /><br />
      <strong>Android (Chrome):</strong> Open the live link above and tap <strong>Install app</strong> inside Chrome menu or Desk Settings.
    </div>
    <p class="lock">TRADE_EXECUTION_ENABLED = false · Read-Only Intelligence</p>
  </main>
</body>
</html>
`;

    return new NextResponse(mobileHtml, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Disposition': 'attachment; filename="next-moves-mobile-app.html"',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      },
    });
  }

  // Default: Electron PC Desktop App Bundle (.zip)
  const [iconSvg, launchExe] = await Promise.all([
    fs
      .readFile(path.join(process.cwd(), 'public', 'icon.svg'), 'utf8')
      .catch(
        () =>
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="#1D3557"/><text x="256" y="295" text-anchor="middle" font-family="Georgia,serif" font-size="180" fill="#FAF8F3">NM</text></svg>'
      ),
    fs.readFile(path.join(process.cwd(), 'native', 'bin', 'launch.exe')).catch(() => null),
  ]);

  const packageJson = JSON.stringify(
    {
      name: 'next-moves-desktop',
      productName: 'Next Moves',
      version: '1.0.0',
      description:
        'Next Moves Desktop — Standalone Electron wrapper for live anticipatory geopolitics, TradingView desk telemetry, and non-trading ML ranking.',
      main: 'main.js',
      scripts: {
        start: 'electron .',
        'pack:win': 'electron-builder --win nsis portable',
        'pack:mac': 'electron-builder --mac dmg zip',
        'pack:linux': 'electron-builder --linux AppImage',
      },
      devDependencies: {
        electron: '^33.2.0',
        'electron-builder': '^25.1.8',
      },
      build: {
        appId: 'com.nextmoves.dispatch',
        productName: 'Next Moves',
        directories: {
          output: 'dist',
        },
        win: {
          target: ['nsis', 'portable'],
        },
        mac: {
          category: 'public.app-category.news',
          target: ['dmg', 'zip'],
        },
        linux: {
          target: ['AppImage'],
          category: 'Office',
        },
      },
    },
    null,
    2
  );

  const mainJs = `// Next Moves — Standalone Electron Desktop Shell
// Strictly non-trading observational telemetry client (TRADE_EXECUTION_ENABLED = false).

const { app, BrowserWindow, shell, Menu } = require('electron');
const path = require('node:path');

const DESK_URL = process.env.NEXT_MOVES_URL || ${JSON.stringify(appOrigin)};
const TRADE_EXECUTION_ENABLED = false;

if (TRADE_EXECUTION_ENABLED) {
  throw new Error('Safety lock violated: trading must remain disabled.');
}

function createDesktopWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 700,
    title: 'Next Moves — World Dispatch',
    backgroundColor: '#EFECE4',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Load live Next Moves desk
  win.loadURL(DESK_URL);

  // Open external wire headlines safely in system browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  const menu = Menu.buildFromTemplate([
    {
      label: 'Next Moves',
      submenu: [
        { role: 'reload', label: 'Reload Desk' },
        { role: 'forceReload', label: 'Hard Refresh' },
        { type: 'separator' },
        { role: 'quit', label: 'Quit Next Moves' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
  ]);
  Menu.setApplicationMenu(menu);
}

app.whenReady().then(() => {
  createDesktopWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createDesktopWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
`;

  const preloadJs = `const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('nextMovesDesktop', {
  runtime: 'electron',
  platform: process.platform,
  tradeExecutionEnabled: false,
});
`;

  const launchWinBat = `@echo off
setlocal
echo Starting Next Moves Desktop (Electron)...
if not exist node_modules (
  echo Installing Electron runtime on first launch...
  call npm install
)
call npm start
`;

  const launchUnixSh = `#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
echo "Starting Next Moves Desktop (Electron)..."
if [ ! -d "node_modules" ]; then
  echo "Installing Electron runtime on first launch..."
  npm install
fi
npm start
`;

  const readmeMd = `# Next Moves — Desktop App (Electron)

Standalone Electron desktop wrapper for **Next Moves** pointing live to:
\`${appOrigin}\`

## Quick Launch (Windows / macOS / Linux)
Prerequisites: Node.js 18+ installed once on your machine.

### Windows
Double-click **\`launch-windows.bat\`** (or run in PowerShell/CMD):
\`\`\`cmd
npm install
npm start
\`\`\`

### macOS / Linux
Run:
\`\`\`bash
chmod +x launch-mac-linux.sh
./launch-mac-linux.sh
\`\`\`

## Build Native Standalone Installer (.exe / .dmg / .AppImage)
If you want a standalone native executable installer with zero terminal needed afterward:
- **Windows (.exe NSIS + Portable):** \`npm run pack:win\`
- **macOS (.dmg Universal/Intel/ARM):** \`npm run pack:mac\`
- **Linux (.AppImage):** \`npm run pack:linux\`

## Safety Lock
\`TRADE_EXECUTION_ENABLED = false\` is hard-enforced inside \`main.js\` and \`preload.js\`.
`;

  const deskConfigJson = JSON.stringify(
    {
      name: 'Next Moves',
      url: appOrigin,
      mode: 'native-app-window',
      tradeExecutionEnabled: false,
    },
    null,
    2
  );

  const entries = [
    { name: 'next-moves-desktop/desk-config.json', content: deskConfigJson },
    { name: 'next-moves-desktop/package.json', content: packageJson },
    { name: 'next-moves-desktop/main.js', content: mainJs },
    { name: 'next-moves-desktop/preload.js', content: preloadJs },
    { name: 'next-moves-desktop/icon.svg', content: iconSvg },
    ...(launchExe
      ? [{ name: 'next-moves-desktop/launch.exe', content: launchExe, executable: true }]
      : []),
    { name: 'next-moves-desktop/launch-windows.bat', content: launchWinBat },
    {
      name: 'next-moves-desktop/launch-mac-linux.sh',
      content: launchUnixSh,
      executable: true,
    },
    { name: 'next-moves-desktop/README.md', content: readmeMd },
  ];

  const zipBuf = buildZipArchive(entries);

  return new NextResponse(new Uint8Array(zipBuf), {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': 'attachment; filename="next-moves-electron-desktop.zip"',
      'Content-Length': String(zipBuf.length),
      'Content-Encoding': 'identity',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store, no-transform',
    },
  });
}

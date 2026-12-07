import { chromium } from 'playwright-core';
import { accessSync, constants, statSync } from 'node:fs';
import path from 'node:path';

export { chromium };

// Select a local browser only. Never download one or read a user browser profile.
function isExecutable(file) {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch { return false; }
}

function candidates(platform, env) {
  if (platform === 'darwin') return [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ];
  if (platform === 'win32') {
    const roots = [env.ProgramFiles ?? env.PROGRAMFILES ?? 'C:\\Program Files',
      env['ProgramFiles(x86)'] ?? env['PROGRAMFILES(X86)'], env.LOCALAPPDATA];
    return roots.filter(root => root && path.win32.isAbsolute(root))
      .map(root => path.win32.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  }
  return ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
}

export function nativeChromeExecutable({env = process.env, platform = process.platform, exists = isExecutable,
  bundled = () => chromium.executablePath()} = {}) {
  const selected = env.OCS_CHROME_EXECUTABLE;
  const paths = platform === 'win32' ? path.win32 : path.posix;
  if (selected) {
    if (!paths.isAbsolute(selected) || !exists(selected)) throw Error('OCS_CHROME_EXECUTABLE must name an existing absolute browser executable.');
    return selected;
  }
  for (const file of candidates(platform, env)) if (exists(file)) return file;
  const fallback = bundled();
  if (fallback && exists(fallback)) return fallback;
  throw Error('Native browser tests require local Chrome/Chromium. Install it or set OCS_CHROME_EXECUTABLE; no browser is downloaded automatically.');
}

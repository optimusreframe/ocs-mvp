import {chromium} from 'playwright-core';
import {existsSync} from 'node:fs';
import path from 'node:path';
export {chromium};
// Select a local browser only. Never download one or read a user browser profile.
export function nativeChromeExecutable({env=process.env,platform=process.platform,exists=existsSync,bundled=()=>chromium.executablePath()}={}){
 const selected=env.OCS_CHROME_EXECUTABLE;
 if(selected){if(!path.isAbsolute(selected)||!exists(selected))throw Error('OCS_CHROME_EXECUTABLE must name an existing absolute browser executable.');return selected;}
 const candidates=platform==='darwin'?['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/Applications/Chromium.app/Contents/MacOS/Chromium']:platform==='win32'?[path.join(env.PROGRAMFILES??'C:\\Program Files','Google','Chrome','Application','chrome.exe')]:['/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/usr/bin/chromium','/usr/bin/chromium-browser'];
 for(const candidate of candidates)if(exists(candidate))return candidate;
 const fallback=bundled();if(fallback&&exists(fallback))return fallback;
 throw Error('Native browser tests require local Chrome/Chromium. Install it or set OCS_CHROME_EXECUTABLE; no browser is downloaded automatically.');
}

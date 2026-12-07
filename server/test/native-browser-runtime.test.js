import test from 'node:test';import assert from 'node:assert/strict';import {nativeChromeExecutable} from './native-browser-runtime.js';
test('Native browser selection accepts only a verified explicit absolute executable',()=>{assert.equal(nativeChromeExecutable({env:{OCS_CHROME_EXECUTABLE:'/synthetic/chrome'},exists:p=>p==='/synthetic/chrome'}),'/synthetic/chrome');assert.throws(()=>nativeChromeExecutable({env:{OCS_CHROME_EXECUTABLE:'relative/chrome'},exists:()=>true}));assert.throws(()=>nativeChromeExecutable({env:{OCS_CHROME_EXECUTABLE:'/missing/chrome'},exists:()=>false}));});
test('Native browser selection supports Linux and Mac without personal cache paths',()=>{for(const [platform,expected]of[['linux','/usr/bin/chromium'],['darwin','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']])assert.equal(nativeChromeExecutable({platform,env:{},exists:p=>p===expected}),expected);});
test('Native browser selection falls back to an installed bundled binary and never silently downloads',()=>{assert.equal(nativeChromeExecutable({env:{},platform:'linux',exists:p=>p==='/synthetic/bundled',bundled:()=>'/synthetic/bundled'}),'/synthetic/bundled');assert.throws(()=>nativeChromeExecutable({env:{},platform:'linux',exists:()=>false,bundled:()=>'/missing/bundled'}),/no browser is downloaded/);});

test('Windows machine and per-user installations use Windows paths on every test host', () => {
  const executable = String.raw`C:\Users\Synthetic\AppData\Local\Google\Chrome\Application\chrome.exe`;
  const env = { LOCALAPPDATA: String.raw`C:\Users\Synthetic\AppData\Local` };
  assert.equal(nativeChromeExecutable({platform:'win32', env, exists: file => file === executable}), executable);
  assert.equal(nativeChromeExecutable({platform:'win32', env:{OCS_CHROME_EXECUTABLE:executable}, exists:()=>true}), executable);
});
test('explicit browser selection rejects a directory before launching a worker', () => {
  assert.throws(() => nativeChromeExecutable({env:{OCS_CHROME_EXECUTABLE:process.cwd()}}), /executable/);
});

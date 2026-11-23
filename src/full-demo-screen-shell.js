import fullDemoScreens from './full-demo-screens.html?raw';
import { mountDeferredDemoScreens } from './deferred-demo-screen-mount.js';

export function mountFullDemoScreens() {
  return mountDeferredDemoScreens(document, fullDemoScreens);
}

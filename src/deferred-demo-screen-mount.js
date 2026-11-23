export function mountDeferredDemoScreens(documentObject, markup) {
  if (documentObject.getElementById('dashboard')) return true;
  const mount = documentObject.getElementById('demoScreensMount');
  if (!mount?.isConnected) return false;
  mount.insertAdjacentHTML('beforebegin', markup);
  if (!documentObject.getElementById('dashboard')) return false;
  mount.remove();
  return true;
}

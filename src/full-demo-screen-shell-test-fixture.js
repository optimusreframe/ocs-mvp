import { readFileSync } from 'node:fs';

const initialDocument = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const deferredScreens = readFileSync(new URL('./full-demo-screens.html', import.meta.url), 'utf8');

export const fullDemoShellHtml = `${initialDocument}\n${deferredScreens}`;

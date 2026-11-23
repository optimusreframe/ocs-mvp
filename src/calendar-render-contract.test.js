import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const demo = readFileSync(new URL('./full-demo.js', import.meta.url), 'utf8');
const styles = readFileSync(new URL('./full-demo.css', import.meta.url), 'utf8');

test('calendar month states use static classes instead of inline style writes', () => {
  const renderer = demo.match(/function renderCalendarMonth\(\)\s*\{[\s\S]*?(?=\nfunction applyDashboardQueue)/)?.[0] ?? '';
  assert.match(renderer, /cell\.classList\.add\('calendar-day-outside-month'\)/);
  assert.match(renderer, /cell\.classList\.add\('calendar-day-featured'\)/);
  assert.doesNotMatch(renderer, /\.style\./);
  assert.match(styles, /#calendar \.tablewrap td\.calendar-day-outside-month\{color:#a1a1a6\}/);
  assert.match(styles, /#calendar \.tablewrap td\.calendar-day-featured\{background:#f7f5ff;border-radius:7px\}/);
});

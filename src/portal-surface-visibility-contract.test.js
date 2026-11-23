import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');

function bodyOf(start, end) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.notEqual(from, -1, `missing ${start}`);
  assert.notEqual(to, -1, `missing ${end}`);
  return source.slice(from, to);
}

test('requests visibility hides request controls without hiding claims, documents, or appointments', () => {
  const visibility = bodyOf('function applyPortalVisibilityPreferences()', 'function renderPortalVisibilitySettings(');
  assert.match(visibility, /node\.hidden=hidden/);
  assert.match(visibility, /card\.hidden=false/);
  assert.doesNotMatch(visibility, /card\.hidden=preferences\.requests/);
  assert.match(source, /form\.className='local-portal-request-form';form\.dataset\.portalVisibility='requests'/);
  for (const marker of [
    'message.dataset.portalVisibility=\'requests\'',
    'error.dataset.portalVisibility=\'requests\'',
    'retry.dataset.portalVisibility=\'requests\'',
    'listTitle.dataset.portalVisibility=\'requests\'',
    'list.dataset.portalVisibility=\'requests\'',
    'more.dataset.portalVisibility=\'requests\'',
  ]) assert.ok(source.includes(marker), `${marker} must be limited to the requests visibility option`);
  assert.match(source, /appointmentsSection\.dataset\.portalVisibility='appointments'/);
  assert.match(source, /documentsTitle\.dataset\.portalVisibility='documents'/);
  assert.match(source, /documentsList\.dataset\.portalVisibility='documents'/);
});

test('document and request category visibility remain independently enforced', () => {
  const visibility = bodyOf('function applyPortalVisibilityPreferences()', 'function renderPortalVisibilitySettings(');
  assert.match(visibility, /resolvePortalRequestCategoryState\(preferences,previousCategory\)/);
  assert.match(source, /import \{ resolvePortalRequestCategoryState \} from '\.\/portal-request-category-policy\.js'/);
  assert.match(source, /if\(localPortalRequests\.visibility\?\.progress===false\)/);
});

test('portal request category changes synchronize conditional appointment fields and disable dead submission', () => {
  assert.match(source, /category\.value=categoryState\.selectedCategory;category\.disabled=!categoryState\.hasEnabledCategory/);
  assert.match(source, /previousCategory!==category\.value\)category\.dispatchEvent\(new Event\(\x27change\x27,\{bubbles:true\}\)\)/);
  assert.match(source, /unavailable\.hidden=categoryState\.hasEnabledCategory\|\|preferences\.requests===false/);
  assert.match(source, /appointmentAction\.hidden=preferences\.requests===false\|\|preferences\.appointments===false/);
  assert.match(source, /appointmentAction\.disabled=preferences\.requests===false\|\|preferences\.appointments===false/);
  assert.match(source, /submit\.disabled=localPortalRequests\.loading\|\|localPortalRequests\.saving\|\|!localPortalRequests\.claimId\|\|!categoryState\.hasEnabledCategory/);
  assert.match(source, /category\.disabled\|\|category\.selectedOptions\[0\]\?\.disabled\|\|!category\.value/);
});

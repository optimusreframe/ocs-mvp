import test from 'node:test';
import assert from 'node:assert/strict';
import { bindSingleOpenNavigationGroups } from './sidebar-navigation.js';

class FakeClassList {
  values = new Set();
  contains(value) { return this.values.has(value); }
  add(value) { this.values.add(value); }
  remove(value) { this.values.delete(value); }
}

class FakeHeading {
  attributes = new Map();
  listeners = new Map();
  setAttribute(name, value) { this.attributes.set(name, value); }
  addEventListener(name, listener) { this.listeners.set(name, listener); }
  click() { this.listeners.get('click')?.(); }
}

class FakeGroup {
  classList = new FakeClassList();
  heading = new FakeHeading();
  querySelector(selector) { return selector === '.navgrouphead' ? this.heading : null; }
}

function sidebar() {
  const groups = Array.from({ length: 7 }, () => new FakeGroup());
  groups[0].classList.add('open');
  groups[0].heading.setAttribute('aria-expanded', 'true');
  const root = { querySelectorAll: (selector) => selector === '.navgroup' ? groups : [] };
  bindSingleOpenNavigationGroups(root);
  return groups;
}

function openIndexes(groups) {
  return groups.flatMap((group, index) => group.classList.contains('open') ? [index] : []);
}

test('opening another navigation area closes the previous one and updates aria-expanded', () => {
  const groups = sidebar();

  groups[4].heading.click();

  assert.deepEqual(openIndexes(groups), [4]);
  assert.equal(groups[0].heading.attributes.get('aria-expanded'), 'false');
  assert.equal(groups[4].heading.attributes.get('aria-expanded'), 'true');
  assert.equal(groups[6].heading.attributes.get('aria-expanded'), 'false');
});

test('clicking the active navigation area closes all areas', () => {
  const groups = sidebar();

  groups[0].heading.click();

  assert.deepEqual(openIndexes(groups), []);
  assert.ok(groups.every((group) => group.heading.attributes.get('aria-expanded') === 'false'));
});

test('repeated area changes never leave more than one group open', () => {
  const groups = sidebar();

  for (const index of [1, 6, 3, 2, 2, 5]) {
    groups[index].heading.click();
    assert.ok(openIndexes(groups).length <= 1);
    assert.equal(groups.filter((group) => group.heading.attributes.get('aria-expanded') === 'true').length, openIndexes(groups).length);
  }
});

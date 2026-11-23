import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { hideLegacyWorkflowScreenContent } from './workflow-studio-view.js';

const workflowViewSource = readFileSync(new URL('./workflow-studio-view.js', import.meta.url), 'utf8');
const fullDemoSource = readFileSync(new URL('./full-demo.js', import.meta.url), 'utf8');
const legacyHtml = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');

function element(hidden = false) {
  const dataset = {};
  return {
    dataset,
    hidden,
    hasAttribute(name) {
      const key = name.replace(/^data-/, '').replace(/-([a-z])/g, (_match, letter) => letter.toUpperCase());
      return Object.hasOwn(dataset, key);
    },
  };
}

test('workflow API view hides every legacy module sibling across async rerenders', () => {
  const heading = element();
  const workspace = element();
  const legacyBoard = element();
  const previouslyHiddenLegacyPanel = element(true);
  const screen = { children: [heading, legacyBoard, previouslyHiddenLegacyPanel, workspace] };

  hideLegacyWorkflowScreenContent(screen, heading, workspace);

  assert.equal(heading.hidden, false);
  assert.equal(workspace.hidden, false);
  assert.equal(legacyBoard.hidden, true);
  assert.equal(legacyBoard.dataset.workflowApiHidden, 'false');
  assert.equal(previouslyHiddenLegacyPanel.hidden, true);
  assert.equal(previouslyHiddenLegacyPanel.dataset.workflowApiHidden, 'true');

  hideLegacyWorkflowScreenContent(screen, heading, workspace);
  assert.equal(legacyBoard.dataset.workflowApiHidden, 'false', 'rerender must preserve the original hidden state');
});

test('workflow studio draft controls bypass the legacy generic click fallback', () => {
  assert.match(workflowViewSource, /const \{[^}]*localWorkflowContext[^}]*\}=context/);
  assert.match(workflowViewSource, /data-workflow-browser-action':'new-draft/);
  assert.match(fullDemoSource, /dataset:\{workflowBrowserAction:'new-draft'\}/);
  assert.match(workflowViewSource, /screen\.dataset\.localWorkflowControls=''/);
  assert.match(fullDemoSource, /if\(tag==='button'\)node\.dataset\.localAutomationControl='true'/);
  assert.match(legacyHtml, /btn\.hasAttribute\('data-workflow-browser-action'\)\|\|e\.composedPath\(\)\.some\(node=>node instanceof Element&&\(node\.matches\('\[data-local-workflow-controls\]'\)\|\|node\.matches\('\[data-local-automation-control\]'\)\)\)/);
});

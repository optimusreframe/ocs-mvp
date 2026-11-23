import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const fullDemo = readFileSync(new URL('./full-demo.js', import.meta.url), 'utf8');
const view = readFileSync(new URL('./automation-browser-demo-view.js', import.meta.url), 'utf8');

test('automation demo stores a validated complete candidate before publishing it to UI state', () => {
  assert.match(fullDemo, /import \{ commitAutomationBrowserDemoSnapshot,/);
  assert.match(fullDemo, /function saveBrowserDemoAutomations\(snapshot=\{items:localAutomationWorkspace\.browserItems,versions:localAutomationWorkspace\.browserVersions,runs:localAutomationWorkspace\.browserRuns,proposals:localAutomationWorkspace\.browserProposals\}\)/);
  assert.match(fullDemo, /function commitBrowserDemoAutomations\(next\)\{const current=\{items:localAutomationWorkspace\.browserItems,versions:localAutomationWorkspace\.browserVersions,runs:localAutomationWorkspace\.browserRuns,proposals:localAutomationWorkspace\.browserProposals\};const commit=commitAutomationBrowserDemoSnapshot\(current,next,snapshot=>saveBrowserDemoAutomations\(snapshot\)\)/);
  assert.match(fullDemo, /browserStorageError='El cambio no se guardó\. Conservamos las reglas, versiones y propuestas anteriores; corrige el almacenamiento e inténtalo de nuevo o restablece la demo\.'/);
  assert.doesNotMatch(fullDemo.match(/function saveBrowserDemoAutomations\([\s\S]*?\nfunction commitBrowserDemoAutomations/)?.[0] || '', /browserStorageBlocked=true/);
});

test('automation rule CRUD, versions, transitions, simulation, review, and restore use snapshot commits', () => {
  for (const action of [
    'transitionBrowserDemoAutomation(rule,nextStatus)',
    'commitBrowserDemoAutomations(next))localAutomationWorkspace.preview={ruleId:rule.id,...result}',
    'if(commitBrowserDemoAutomations(next))localAutomationWorkspace.browserDetailId=\'\'',
    'if(commitBrowserDemoAutomations(next)){localAutomationWorkspace.browserReviewEditing=\'\'',
    'if(!commitBrowserDemoAutomations(next))localAutomationWorkspace.browserStorageError=',
    'if(!commitBrowserDemoAutomations(next)){renderBrowserDemoAutomations(screen,heading);return}',
    'if(!commitBrowserDemoAutomations(next)){renderBrowserDemoAutomations(screen,heading);return}localAutomationWorkspace.editing=null',
  ]) assert.ok(view.includes(action), `expected snapshot-based action: ${action}`);
  assert.doesNotMatch(view, /localAutomationWorkspace\.browser(?:Items|Versions|Runs|Proposals)\s*=|\.browser(?:Items|Versions|Runs|Proposals)\.(?:unshift|push|splice)|Object\.assign\(item|item\.status\s*=(?!=)/);
});

test('rule and proposal forms retain edited values after a failed snapshot commit and clear on success', () => {
  const ruleForm = view.match(/if\(localAutomationWorkspace\.editing\)\{[\s\S]*?\n  \}\n  if\(localAutomationWorkspace\.browserStorageBlocked/)?.[0] || '';
  assert.match(ruleForm, /browserDraft\?\.key===\(item\.id\|\|'new'\)/);
  for (const field of ['name','trigger','conditionsText','actionsText']) assert.match(ruleForm, new RegExp(`draft\\?\\.${field}\\?\\?`));
  assert.match(ruleForm, /localAutomationWorkspace\.browserDraft=raw;if\(!commitBrowserDemoAutomations\(next\)\)\{renderBrowserDemoAutomations\(screen,heading\);return\}/);
  assert.match(ruleForm, /localAutomationWorkspace\.editing=null;localAutomationWorkspace\.browserDraft=null;localAutomationWorkspace\.preview=null/);
  assert.match(view, /browserReviewDraft\?\.proposalId===proposal\.id\?localAutomationWorkspace\.browserReviewDraft\.fields:null/);
  assert.match(view, /browserReviewDraft=\{proposalId:proposal\.id,fields:raw\};if\(commitBrowserDemoAutomations\(next\)\)\{localAutomationWorkspace\.browserReviewEditing='';localAutomationWorkspace\.browserReviewDraft=null\}/);
});

test('task proposal cross-store recovery is idempotent and visible', () => {
  assert.match(fullDemo, /applyAutomationTaskProposal\(proposal,items,/);
  assert.match(readFileSync(new URL('./automation-task-proposal.js', import.meta.url), 'utf8'), /const existing = items\.find\(item => item\?\.automationProposalId === proposal\.id\)/);
  assert.match(view, /La tarea demo ya se guardó sin duplicados, pero la propuesta aún figura aprobada\.[\s\S]*?la misma tarea existente se reutilizará/);
});

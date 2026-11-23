import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('publication guard rejects ignored Markdown in the generated static artifact', async () => {
  const outputDirectory = await mkdtemp(path.join(os.tmpdir(), 'ocs-static-output-'));
  const nestedDirectory = path.join(outputDirectory, 'nested');
  await mkdir(nestedDirectory);
  await writeFile(path.join(nestedDirectory, 'development-plan.MD'), 'synthetic local-only note');

  try {
    const result = spawnSync(process.execPath, ['scripts/check-no-markdown-in-git.js', '--verify-output'], {
      cwd: root,
      env: { ...process.env, OCS_STATIC_OUTPUT_DIR: outputDirectory },
      encoding: 'utf8',
    });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /development-plan\.MD/);
    assert.match(result.stderr, /static artifact/);
  } finally {
    await rm(outputDirectory, { recursive: true, force: true });
  }
});

test('publication guard accepts a Markdown-free static artifact', async () => {
  const outputDirectory = await mkdtemp(path.join(os.tmpdir(), 'ocs-static-output-'));
  try {
    const result = spawnSync(process.execPath, ['scripts/check-no-markdown-in-git.js', '--verify-output'], {
      cwd: root,
      env: { ...process.env, OCS_STATIC_OUTPUT_DIR: outputDirectory },
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /reviewed repository docs allowed; no Markdown in the static artifact/);
  } finally {
    await rm(outputDirectory, { recursive: true, force: true });
  }
});

test('repository documentation allowlist permits README but rejects an unreviewed audit',async()=>{
 const directory=await mkdtemp(path.join(os.tmpdir(),'ocs-doc-policy-'));
 try{
  const run=args=>spawnSync('git',args,{cwd:directory,encoding:'utf8'});
  assert.equal(run(['init','--quiet']).status,0);
  await writeFile(path.join(directory,'README.md'),'Synthetic project handoff');
  assert.equal(run(['add','README.md']).status,0);
  const check=()=>spawnSync(process.execPath,[path.join(root,'scripts/check-no-markdown-in-git.js')],{cwd:directory,encoding:'utf8'});
  assert.equal(check().status,0);
  await writeFile(path.join(directory,'old-audit.md'),'Synthetic private audit');
  assert.equal(run(['add','old-audit.md']).status,0);
  const denied=check();assert.equal(denied.status,1);assert.match(denied.stderr,/old-audit\.md/);
 }finally{await rm(directory,{recursive:true,force:true});}
});

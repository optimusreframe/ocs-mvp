import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ADMINISTRATIVE_MODULE_PATHS } from '../../scripts/package-administrative-schema.mjs';

export async function administrativeWorkspace(t) {
  const source = fileURLToPath(new URL('../../', import.meta.url));
  const root = await mkdtemp(path.join(tmpdir(), 'ocs-admin-schema-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const name of [...ADMINISTRATIVE_MODULE_PATHS, 'server/db/migrations', 'server/control-plane/migrations']) {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await cp(path.join(source, name), path.join(root, name), { recursive: true });
  }
  const { version } = JSON.parse(await readFile(path.join(source, 'package.json'), 'utf8'));
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ version }));
  return root;
}

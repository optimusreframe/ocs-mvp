import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';

const seedSql = await readFile(new URL('./seed.sql', import.meta.url), 'utf8');

test('synthetic demo seed never updates, deletes, or truncates existing rows', () => {
  assert.doesNotMatch(seedSql, /^\s*(?:UPDATE|DELETE|TRUNCATE)\b/im);
  assert.doesNotMatch(seedSql, /ON\s+CONFLICT[\s\S]*?DO\s+UPDATE\b/i);
  assert.match(seedSql, /ON\s+CONFLICT(?:\s*\([^)]*\))?\s+DO\s+NOTHING\s*;/i);
});

test('editable demo fixture fields are set on first insert only', () => {
  const clientSeedSql = seedSql.match(/INSERT INTO clients\s*\([\s\S]*?ON CONFLICT DO NOTHING;/i)?.[0] ?? '';
  assert.match(clientSeedSql, /'client-a@example\.invalid',[\s\S]*?'\+1 \(555\) 555-0136'/i);
  assert.doesNotMatch(clientSeedSql, /email_verification_status|phone_verification_status|'verified'/i, 'shared synthetic contacts are never asserted as verified login channels');
  assert.match(seedSql, /INSERT INTO claims\s*\([^)]*\bclaim_number\b[^)]*\)[\s\S]*?'OCS-26-01482'/i);
  assert.match(seedSql, /INSERT INTO memberships\s*\([^)]*\bdisplay_label\b[^)]*\)[\s\S]*?ON CONFLICT \(agency_id,id\) DO NOTHING;/i);
});

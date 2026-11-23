import { createHash } from 'node:crypto';

export function migrationChecksum(sql) {
  if (typeof sql !== 'string' || !sql.length) throw new TypeError('Migration SQL must be a non-empty string.');
  return createHash('sha256').update(sql, 'utf8').digest('hex');
}

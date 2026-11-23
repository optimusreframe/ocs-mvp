import { toggleEmailThreadFlag } from './email-folder-state.js';

const flagMapKey = Object.freeze({ read: 'emailRead', starred: 'emailStarred', archived: 'emailArchived' });

export function emailThreadFlagsForAgency({ scopedFlags = {}, legacyState = {}, agencyId, demoAgencyId }) {
  const bucket = agencyId ? scopedFlags?.[agencyId] : null;
  const legacyAllowed = Boolean(agencyId && agencyId === demoAgencyId);
  return Object.fromEntries(Object.entries(flagMapKey).map(([flag, key]) => [key, bucket?.[key] || (legacyAllowed ? legacyState?.[key] : undefined) || {}]));
}

export function toggleEmailThreadFlagForAgency(scopedFlags = {}, agencyId, flag, threadId) {
  const mapKey = flagMapKey[flag];
  if (!agencyId || !mapKey || typeof threadId !== 'string' || !threadId.trim()) return scopedFlags;
  const bucket = scopedFlags[agencyId] || {};
  return { ...scopedFlags, [agencyId]: { ...bucket, [mapKey]: toggleEmailThreadFlag(bucket[mapKey], threadId) } };
}

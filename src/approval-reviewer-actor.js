export const LOCAL_APPROVAL_REVIEWER_ACTOR = 'admin-reviewer-demo';
export const LOCAL_APPROVAL_REVIEWER_ID = '81111111-1111-4111-8111-111111111114';

export function approvalActorForDemo({ isDev, role, reviewerMode, defaultActor }) {
  return isDev && role === 'Admin' && reviewerMode
    ? LOCAL_APPROVAL_REVIEWER_ACTOR
    : defaultActor;
}

export function approvalActorIdForDemo({ role, reviewerMode }) {
  return role === 'Admin' && reviewerMode
    ? LOCAL_APPROVAL_REVIEWER_ID
    : ({
      Admin: '81111111-1111-4111-8111-111111111111',
      Adjuster: '81111111-1111-4111-8111-aaaaaaaaaaaa',
      Assistant: '81111111-1111-4111-8111-111111111112',
      Accounting: '81111111-1111-4111-8111-111111111113',
    }[role] || '');
}
